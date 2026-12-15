import {
  ConnectivityRule,
  DevicePool,
  EndpointRef,
  NetEnvironment,
  NodePosition,
  PoolKind,
} from '../types';
import { getEffectiveScope } from './export';

export const NODE_WIDTH = 240;
export const NODE_HEIGHT = 90;
const COL_GAP = 180;
const ROW_GAP = 44;
const POOL_GROUP_GAP = 48;
const ORIGIN_X = 60;
const ORIGIN_Y = 60;

export type MapNodeKind = PoolKind | 'custom';
export type EdgeStatus = 'verified' | 'done' | 'open' | 'ignored';
export type MapStatusFilter = 'active' | 'all' | 'required' | 'verified';
export type MapGranularity = 'pools' | 'hosts';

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
  isHost?: boolean;
  parentPoolId?: string;
  parentPoolName?: string;
  hostIp?: string;
  hostNote?: string;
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
  granularity: MapGranularity;
  groupFilter: string;
  statusFilter: MapStatusFilter;
  showCustomEndpoints: boolean;
  hideIsolated: boolean;
}

function getHostNodeId(poolId: string, hostId: string): string {
  return `host:${poolId}:${hostId}`;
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
    if (options.granularity === 'hosts' && pool.hosts.length > 0) {
      for (const host of pool.hosts) {
        const hostNodeId = getHostNodeId(pool.id, host.id);
        nodesMap.set(hostNodeId, {
          id: hostNodeId,
          name: host.hostname?.trim() || host.ip,
          vlan: pool.vlan || '',
          subnet: host.ip,
          group: pool.group,
          kind: pool.kind,
          hostCount: 0,
          hosts: [host],
          isCustom: false,
          isHost: true,
          parentPoolId: pool.id,
          parentPoolName: pool.name,
          hostIp: host.ip,
          hostNote: host.note,
          hidden: Boolean(pool.hidden),
        });
      }
    } else {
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
  }

  const filteredRules = env.rules.filter((rule) => {
    if (options.groupFilter !== 'all' && rule.group !== options.groupFilter) return false;
    if (options.statusFilter === 'active' && rule.ignored) return false;
    if (options.statusFilter === 'required' && (rule.ignored || rule.verified)) return false;
    if (options.statusFilter === 'verified' && (rule.ignored || !rule.verified)) return false;
    return true;
  });

  const edgeBuckets = new Map<string, { sourceId: string; targetId: string; rules: ConnectivityRule[] }>();

  const resolveEndpointNodeIds = (ref: EndpointRef): string[] => {
    if (ref.poolId) {
      const pool = poolMap.get(ref.poolId);
      if (!pool) return [];

      if (options.granularity === 'pools' || pool.hosts.length === 0) {
        return [pool.id];
      }

      // Host granularity for a pool with hosts
      const scope = getEffectiveScope(ref);
      if (scope === 'custom' && ref.customAddress?.trim()) {
        const tokens = ref.customAddress
          .split(',')
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean);
        const matchedHostIds: string[] = [];
        for (const host of pool.hosts) {
          const ipLower = host.ip.trim().toLowerCase();
          const hnLower = (host.hostname || '').trim().toLowerCase();
          if (tokens.some((t) => t === ipLower || (hnLower && t === hnLower))) {
            matchedHostIds.push(getHostNodeId(pool.id, host.id));
          }
        }
        if (matchedHostIds.length > 0) {
          return matchedHostIds;
        }
        // Custom IP/FQDN inside a pool that doesn't match a listed host
        if (options.showCustomEndpoints) {
          const customId = `custom:${pool.id}:${ref.customAddress.trim().toLowerCase()}`;
          if (!nodesMap.has(customId)) {
            nodesMap.set(customId, {
              id: customId,
              name: ref.customAddress.trim(),
              vlan: pool.vlan || '',
              subnet: ref.customAddress.trim(),
              group: pool.group,
              kind: pool.kind,
              hostCount: 0,
              hosts: [],
              isCustom: true,
              isHost: true,
              parentPoolId: pool.id,
              parentPoolName: pool.name,
              hidden: Boolean(pool.hidden),
            });
          }
          return [customId];
        }
      }

      return pool.hosts.map((h) => getHostNodeId(pool.id, h.id));
    }

    if (!options.showCustomEndpoints) return [];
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
    return [customId];
  };

  for (const rule of filteredRules) {
    const sourceIds = resolveEndpointNodeIds(rule.source);
    const targetIds = resolveEndpointNodeIds(rule.destination);
    if (sourceIds.length === 0 || targetIds.length === 0) continue;

    const isIntraPoolMultiHost =
      options.granularity === 'hosts' &&
      sourceIds.length > 1 &&
      targetIds.length > 1 &&
      rule.source.poolId &&
      rule.source.poolId === rule.destination.poolId;

    for (const sourceId of sourceIds) {
      for (const targetId of targetIds) {
        if (isIntraPoolMultiHost && sourceId === targetId) continue;
        const key = `${sourceId}-->${targetId}`;
        const existing = edgeBuckets.get(key);
        if (existing) {
          if (!existing.rules.includes(rule)) {
            existing.rules.push(rule);
          }
        } else {
          edgeBuckets.set(key, { sourceId, targetId, rules: [rule] });
        }
      }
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
  const sortNodes = (list: MapNode[]) =>
    [...list].sort(
      (a, b) =>
        (a.group || 'я').localeCompare(b.group || 'я', 'ru') ||
        (a.parentPoolName || a.name).localeCompare(b.parentPoolName || b.name, 'ru') ||
        a.name.localeCompare(b.name, 'ru')
    );

  const clients = sortNodes(nodes.filter((n) => n.kind === 'client'));
  const internals = sortNodes(nodes.filter((n) => n.kind === 'internal'));
  const externals = sortNodes(nodes.filter((n) => n.kind === 'external' || n.kind === 'custom'));

  const columns: MapNode[][] = [];
  if (clients.length > 0) columns.push(clients);

  if (internals.length > 0) {
    // Group by parentPoolId (or node.id) so hosts of the same pool stay in the same column
    const poolClusters: MapNode[][] = [];
    const clusterMap = new Map<string, MapNode[]>();
    for (const node of internals) {
      const key = node.parentPoolId || node.id;
      let cluster = clusterMap.get(key);
      if (!cluster) {
        cluster = [];
        clusterMap.set(key, cluster);
        poolClusters.push(cluster);
      }
      cluster.push(node);
    }

    const targetPerCol = internals.length <= 6 ? internals.length : Math.max(5, Math.ceil(internals.length / Math.ceil(internals.length / 6)));
    let currentCol: MapNode[] = [];
    for (const cluster of poolClusters) {
      if (currentCol.length > 0 && currentCol.length + cluster.length > targetPerCol) {
        columns.push(currentCol);
        currentCol = [];
      }
      currentCol.push(...cluster);
    }
    if (currentCol.length > 0) columns.push(currentCol);
  }

  if (externals.length > 0) columns.push(externals);

  const calcColHeight = (col: MapNode[]) => {
    let h = 0;
    col.forEach((node, idx) => {
      if (idx > 0) {
        const prev = col[idx - 1];
        const samePool = Boolean(node.parentPoolId && node.parentPoolId === prev.parentPoolId);
        h += samePool ? ROW_GAP - 12 : ROW_GAP + (node.isHost || prev.isHost ? POOL_GROUP_GAP : 0);
      }
      h += NODE_HEIGHT;
    });
    return h;
  };

  const totalHeight = Math.max(NODE_HEIGHT, ...columns.map(calcColHeight));

  const positions: Record<string, NodePosition> = {};
  columns.forEach((col, colIdx) => {
    const colHeight = calcColHeight(col);
    let y = ORIGIN_Y + Math.round((totalHeight - colHeight) / 2);
    const x = ORIGIN_X + colIdx * (NODE_WIDTH + COL_GAP);

    col.forEach((node, idx) => {
      if (idx > 0) {
        const prev = col[idx - 1];
        const samePool = Boolean(node.parentPoolId && node.parentPoolId === prev.parentPoolId);
        y += NODE_HEIGHT + (samePool ? ROW_GAP - 12 : ROW_GAP + (node.isHost || prev.isHost ? POOL_GROUP_GAP : 0));
      }
      positions[node.id] = { x, y };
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
