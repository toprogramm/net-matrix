import {
  ConnectivityRule,
  DevicePool,
  EndpointRef,
  NetEnvironment,
  NodePosition,
  PoolKind,
} from '../types';

export const NODE_WIDTH = 240;
export const NODE_HEIGHT = 90;
const COL_GAP = 150;
const ROW_GAP = 44;
const ORIGIN_X = 60;
const ORIGIN_Y = 60;

export type MapNodeKind = PoolKind | 'custom';
export type EdgeStatus = 'verified' | 'done' | 'open' | 'ignored';
export type MapStatusFilter = 'active' | 'all' | 'required' | 'verified';

export interface MapNode {
  id: string;
  name: string;
  vlan: string;
  subnet: string;
  group?: string;
  kind: MapNodeKind;
  hostCount: number;
  hosts: DevicePool['hosts'];
  isCustom: boolean;
  hidden: boolean;
}

export interface MapEdge {
  id: string;
  sourceId: string;
  targetId: string;
  rules: ConnectivityRule[];
  status: EdgeStatus;
  shortLabel: string;
  fullLabel: string;
  isBidirectionalPair: boolean;
  isSelfLoop: boolean;
}

export interface MapGraph {
  nodes: MapNode[];
  edges: MapEdge[];
}

export interface BuildGraphOptions {
  groupFilter: string;
  statusFilter: MapStatusFilter;
  showCustomEndpoints: boolean;
  hideIsolated: boolean;
}

function getCustomNodeId(ref: EndpointRef): string {
  const key = (ref.customLabel?.trim() || ref.customAddress?.trim() || 'custom').toLowerCase();
  return `custom:${key}`;
}

function formatProtocolPorts(rules: ConnectivityRule[]): { shortLabel: string; fullLabel: string } {
  const byProto = new Map<string, Set<string>>();

  for (const r of rules) {
    const proto = r.protocol || 'ANY';
    if (!byProto.has(proto)) byProto.set(proto, new Set());
    const bucket = byProto.get(proto)!;
    const rawPorts = (r.ports || '').trim();
    if (!rawPorts) {
      if (proto === 'ICMP' || proto === 'ANY') {
        bucket.add('');
      }
    } else {
      rawPorts
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
        .forEach((p) => bucket.add(p));
    }
  }

  const parts: string[] = [];
  for (const [proto, portsSet] of byProto.entries()) {
    const ports = Array.from(portsSet).filter(Boolean);
    if (ports.length === 0) {
      parts.push(proto);
    } else {
      parts.push(`${proto} ${ports.join(', ')}`);
    }
  }

  const fullLabel = parts.join(' · ') || `${rules.length} прав.`;
  if (fullLabel.length <= 28) {
    return { shortLabel: fullLabel, fullLabel };
  }

  // Compact summary for SVG label pill
  const firstPart = parts[0] || '';
  if (parts.length === 1) {
    const [proto, ...rest] = firstPart.split(' ');
    const portList = rest.join(' ').split(', ').filter(Boolean);
    if (portList.length > 2) {
      return {
        shortLabel: `${proto} ${portList.slice(0, 2).join(', ')} +${portList.length - 2}`,
        fullLabel,
      };
    }
    return {
      shortLabel: `${firstPart.slice(0, 25)}…`,
      fullLabel,
    };
  }

  const compactFirst = firstPart.length > 18 ? `${firstPart.slice(0, 17)}…` : firstPart;
  return {
    shortLabel: `${compactFirst} (+${rules.length})`,
    fullLabel,
  };
}

function computeEdgeStatus(rules: ConnectivityRule[]): EdgeStatus {
  const active = rules.filter((r) => !r.ignored);
  if (active.length === 0) return 'ignored';
  if (active.every((r) => r.verified)) return 'verified';
  if (active.some((r) => r.done || r.verified)) return 'done';
  return 'open';
}

export function buildMapGraph(env: NetEnvironment, options: BuildGraphOptions): MapGraph {
  const poolMap = new Map<string, DevicePool>(env.pools.map((p) => [p.id, p]));
  const nodesMap = new Map<string, MapNode>();

  for (const pool of env.pools) {
    nodesMap.set(pool.id, {
      id: pool.id,
      name: pool.name,
      vlan: pool.vlan || '',
      subnet: pool.subnet || '',
      group: pool.group,
      kind: pool.kind,
      hostCount: pool.hosts.length,
      hosts: pool.hosts,
      isCustom: false,
      hidden: Boolean(pool.hidden),
    });
  }

  const filteredRules = env.rules.filter((rule) => {
    if (options.groupFilter !== 'all' && rule.group !== options.groupFilter) return false;
    if (options.statusFilter === 'active' && rule.ignored) return false;
    if (options.statusFilter === 'required' && (rule.ignored || rule.verified)) return false;
    if (options.statusFilter === 'verified' && (rule.ignored || !rule.verified)) return false;
    return true;
  });

  const edgeBuckets = new Map<string, { sourceId: string; targetId: string; rules: ConnectivityRule[] }>();

  const resolveEndpointNodeId = (ref: EndpointRef): string | null => {
    if (ref.poolId) {
      return poolMap.has(ref.poolId) ? ref.poolId : null;
    }
    if (!options.showCustomEndpoints) return null;
    const customId = getCustomNodeId(ref);
    if (!nodesMap.has(customId)) {
      nodesMap.set(customId, {
        id: customId,
        name: ref.customLabel?.trim() || ref.customAddress?.trim() || 'Произвольный адрес',
        vlan: '',
        subnet: ref.customAddress?.trim() || '',
        kind: 'custom',
        hostCount: 0,
        hosts: [],
        isCustom: true,
        hidden: false,
      });
    }
    return customId;
  };

  for (const rule of filteredRules) {
    const sourceId = resolveEndpointNodeId(rule.source);
    const targetId = resolveEndpointNodeId(rule.destination);
    if (!sourceId || !targetId) continue;

    const key = `${sourceId}-->${targetId}`;
    const existing = edgeBuckets.get(key);
    if (existing) {
      existing.rules.push(rule);
    } else {
      edgeBuckets.set(key, { sourceId, targetId, rules: [rule] });
    }
  }

  const edges: MapEdge[] = [];
  for (const [key, bucket] of edgeBuckets.entries()) {
    const reverseKey = `${bucket.targetId}-->${bucket.sourceId}`;
    const isSelfLoop = bucket.sourceId === bucket.targetId;
    const isBidirectionalPair = !isSelfLoop && edgeBuckets.has(reverseKey);
    const { shortLabel, fullLabel } = formatProtocolPorts(bucket.rules);

    edges.push({
      id: key,
      sourceId: bucket.sourceId,
      targetId: bucket.targetId,
      rules: bucket.rules,
      status: computeEdgeStatus(bucket.rules),
      shortLabel,
      fullLabel,
      isBidirectionalPair,
      isSelfLoop,
    });
  }

  const connectedIds = new Set<string>();
  edges.forEach((e) => {
    connectedIds.add(e.sourceId);
    connectedIds.add(e.targetId);
  });

  let nodes = Array.from(nodesMap.values());
  if (options.groupFilter !== 'all') {
    nodes = nodes.filter((n) => n.group === options.groupFilter || connectedIds.has(n.id));
  }
  if (options.hideIsolated) {
    nodes = nodes.filter((n) => connectedIds.has(n.id));
  }

  return { nodes, edges };
}

/**
 * Computes a clean layered left-to-right layout:
 * - Left: client pools
 * - Middle: internal pools (grouped by pool.group, split into balanced columns if many)
 * - Right: external pools & custom endpoints
 */
export function computeAutoLayout(nodes: MapNode[]): Record<string, NodePosition> {
  const clients = nodes.filter((n) => n.kind === 'client');
  const internals = nodes
    .filter((n) => n.kind === 'internal')
    .sort((a, b) => (a.group || 'я').localeCompare(b.group || 'я', 'ru') || a.name.localeCompare(b.name, 'ru'));
  const externals = nodes.filter((n) => n.kind === 'external' || n.kind === 'custom');

  const columns: MapNode[][] = [];
  if (clients.length > 0) columns.push(clients);

  if (internals.length > 0) {
    // Split internal nodes into tidy columns of at most 5 items
    const maxPerCol = internals.length <= 6 ? internals.length : Math.ceil(internals.length / Math.ceil(internals.length / 5));
    for (let i = 0; i < internals.length; i += maxPerCol) {
      columns.push(internals.slice(i, i + maxPerCol));
    }
  }

  if (externals.length > 0) columns.push(externals);

  const maxRows = Math.max(1, ...columns.map((c) => c.length));
  const totalHeight = maxRows * NODE_HEIGHT + (maxRows - 1) * ROW_GAP;

  const positions: Record<string, NodePosition> = {};
  columns.forEach((col, colIdx) => {
    const colHeight = col.length * NODE_HEIGHT + (col.length - 1) * ROW_GAP;
    const startY = ORIGIN_Y + Math.round((totalHeight - colHeight) / 2);
    const x = ORIGIN_X + colIdx * (NODE_WIDTH + COL_GAP);

    col.forEach((node, rowIdx) => {
      positions[node.id] = {
        x,
        y: startY + rowIdx * (NODE_HEIGHT + ROW_GAP),
      };
    });
  });

  return positions;
}

/**
 * Merges saved layout positions with auto-layout positions for any nodes that don't have saved coordinates yet.
 */
export function resolveNodePositions(
  nodes: MapNode[],
  savedLayout?: Record<string, NodePosition>
): Record<string, NodePosition> {
  const auto = computeAutoLayout(nodes);
  if (!savedLayout) return auto;

  const result: Record<string, NodePosition> = {};
  const missing: MapNode[] = [];

  let maxY = ORIGIN_Y;
  for (const node of nodes) {
    const saved = savedLayout[node.id];
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      result[node.id] = { x: Math.round(saved.x), y: Math.round(saved.y) };
      if (saved.y + NODE_HEIGHT > maxY) maxY = saved.y + NODE_HEIGHT;
    } else {
      missing.push(node);
    }
  }

  if (missing.length === nodes.length) {
    return auto;
  }

  // Place newly added nodes cleanly below existing ones without overlapping
  missing.forEach((node, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    result[node.id] = {
      x: ORIGIN_X + col * (NODE_WIDTH + 60),
      y: Math.round(maxY + ROW_GAP + row * (NODE_HEIGHT + ROW_GAP)),
    };
  });

  return result;
}
