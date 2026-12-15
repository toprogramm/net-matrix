import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  LayoutGrid,
  Download,
  X,
  ArrowRight,
  Server,
  Monitor,
  Globe,
  Crosshair,
  EyeOff,
  Layers,
  Cpu,
  GripHorizontal,
} from 'lucide-react';
import { NetEnvironment, NodePosition } from '../types';
import {
  buildMapGraph,
  computeAutoLayout,
  EdgeStatus,
  MapEdge,
  MapGranularity,
  MapNode,
  MapNodeKind,
  MapStatusFilter,
  NODE_HEIGHT,
  NODE_WIDTH,
  resolveNodePositions,
} from '../utils/mapGraph';
import { generateDrawioXml } from '../utils/drawioExport';
import { downloadTextFile } from '../utils/export';

interface MapViewProps {
  env: NetEnvironment;
  savedLayout?: Record<string, NodePosition>;
  groups: string[];
  onLayoutChange: (nextLayout: Record<string, NodePosition>) => void;
}

type Selection =
  | { type: 'node'; id: string }
  | { type: 'edge'; id: string }
  | null;

const EDGE_COLOR_MAP: Record<EdgeStatus, { stroke: string; text: string; bg: string; label: string }> = {
  verified: {
    stroke: '#10b981',
    text: 'text-emerald-700 dark:text-emerald-300',
    bg: 'bg-emerald-50 dark:bg-emerald-950/80 border-emerald-300 dark:border-emerald-700',
    label: 'Проверено',
  },
  done: {
    stroke: '#f59e0b',
    text: 'text-amber-700 dark:text-amber-300',
    bg: 'bg-amber-50 dark:bg-amber-950/80 border-amber-300 dark:border-amber-700',
    label: 'К исполнению / частично',
  },
  open: {
    stroke: '#64748b',
    text: 'text-slate-700 dark:text-slate-300',
    bg: 'bg-slate-50 dark:bg-slate-800/90 border-slate-300 dark:border-slate-600',
    label: 'К открытию',
  },
  ignored: {
    stroke: '#f43f5e',
    text: 'text-rose-700 dark:text-rose-300',
    bg: 'bg-rose-50 dark:bg-rose-950/80 border-rose-300 dark:border-rose-700',
    label: 'Игнор',
  },
};

const NODE_ACCENT: Record<
  MapNodeKind,
  { border: string; headerBg: string; badgeText: string; label: string }
> = {
  internal: {
    border: 'stroke-indigo-400 dark:stroke-indigo-500',
    headerBg: 'fill-indigo-500',
    badgeText: 'text-indigo-700 dark:text-indigo-300',
    label: 'Серверы',
  },
  client: {
    border: 'stroke-amber-400 dark:stroke-amber-500',
    headerBg: 'fill-amber-500',
    badgeText: 'text-amber-700 dark:text-amber-300',
    label: 'Клиенты',
  },
  external: {
    border: 'stroke-emerald-400 dark:stroke-emerald-500',
    headerBg: 'fill-emerald-500',
    badgeText: 'text-emerald-700 dark:text-emerald-300',
    label: 'Внешний',
  },
  custom: {
    border: 'stroke-slate-400 dark:stroke-slate-500',
    headerBg: 'fill-slate-500',
    badgeText: 'text-slate-600 dark:text-slate-300',
    label: 'Адрес',
  },
};

const FRAME_ACCENT: Record<MapNodeKind, { box: string; header: string; text: string }> = {
  internal: {
    box: 'fill-indigo-50/45 dark:fill-indigo-950/25 stroke-indigo-300/80 dark:stroke-indigo-700/70',
    header: 'fill-indigo-100/80 dark:fill-indigo-900/50',
    text: 'text-indigo-800 dark:text-indigo-200',
  },
  client: {
    box: 'fill-amber-50/45 dark:fill-amber-950/20 stroke-amber-300/80 dark:stroke-amber-700/70',
    header: 'fill-amber-100/80 dark:fill-amber-900/45',
    text: 'text-amber-800 dark:text-amber-200',
  },
  external: {
    box: 'fill-emerald-50/45 dark:fill-emerald-950/20 stroke-emerald-300/80 dark:stroke-emerald-700/70',
    header: 'fill-emerald-100/80 dark:fill-emerald-900/45',
    text: 'text-emerald-800 dark:text-emerald-200',
  },
  custom: {
    box: 'fill-slate-100/55 dark:fill-slate-900/40 stroke-slate-300/80 dark:stroke-slate-700/80',
    header: 'fill-slate-200/70 dark:fill-slate-800/70',
    text: 'text-slate-700 dark:text-slate-200',
  },
};

interface EdgeGeometry {
  path: string;
  labelX: number;
  labelY: number;
}

function computeEdgeGeometry(
  srcPos: NodePosition,
  dstPos: NodePosition,
  isBidirectionalPair: boolean,
  isSelfLoop: boolean
): EdgeGeometry {
  if (isSelfLoop) {
    const x1 = srcPos.x + NODE_WIDTH - 24;
    const y1 = srcPos.y;
    const x2 = srcPos.x + NODE_WIDTH;
    const y2 = srcPos.y + 24;
    const cx1 = srcPos.x + NODE_WIDTH + 30;
    const cy1 = srcPos.y - 46;
    const cx2 = srcPos.x + NODE_WIDTH + 54;
    const cy2 = srcPos.y - 12;
    return {
      path: `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`,
      labelX: srcPos.x + NODE_WIDTH + 34,
      labelY: srcPos.y - 24,
    };
  }

  const scx = srcPos.x + NODE_WIDTH / 2;
  const scy = srcPos.y + NODE_HEIGHT / 2;
  const tcx = dstPos.x + NODE_WIDTH / 2;
  const tcy = dstPos.y + NODE_HEIGHT / 2;
  const dx = tcx - scx;
  const dy = tcy - scy;

  let sx: number;
  let sy: number;
  let tx: number;
  let ty: number;

  if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
    // Horizontal connection
    if (dx >= 0) {
      sx = srcPos.x + NODE_WIDTH;
      sy = scy;
      tx = dstPos.x;
      ty = tcy;
    } else {
      sx = srcPos.x;
      sy = scy;
      tx = dstPos.x + NODE_WIDTH;
      ty = tcy;
    }
  } else {
    // Vertical connection
    if (dy >= 0) {
      sx = scx;
      sy = srcPos.y + NODE_HEIGHT;
      tx = tcx;
      ty = dstPos.y;
    } else {
      sx = scx;
      sy = srcPos.y;
      tx = tcx;
      ty = dstPos.y + NODE_HEIGHT;
    }
  }

  const dist = Math.hypot(tx - sx, ty - sy) || 1;
  const midX = (sx + tx) / 2;
  const midY = (sy + ty) / 2;

  if (isBidirectionalPair) {
    // Perpendicular offset so A->B and B->A curve cleanly apart
    const nx = -(ty - sy) / dist;
    const ny = (tx - sx) / dist;
    const curveOffset = Math.min(48, Math.max(24, dist * 0.14));
    const cx = midX + nx * curveOffset;
    const cy = midY + ny * curveOffset;
    // Quadratic bezier midpoint at t=0.5
    const labelX = 0.25 * sx + 0.5 * cx + 0.25 * tx;
    const labelY = 0.25 * sy + 0.5 * cy + 0.25 * ty;
    return {
      path: `M ${sx} ${sy} Q ${cx} ${cy} ${tx} ${ty}`,
      labelX,
      labelY,
    };
  }

  // Smooth cubic bezier
  if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
    const bend = Math.min(110, Math.max(36, Math.abs(tx - sx) * 0.42));
    const c1x = dx >= 0 ? sx + bend : sx - bend;
    const c2x = dx >= 0 ? tx - bend : tx + bend;
    return {
      path: `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${tx} ${ty}`,
      labelX: midX,
      labelY: midY,
    };
  }

  const bend = Math.min(110, Math.max(36, Math.abs(ty - sy) * 0.42));
  const c1y = dy >= 0 ? sy + bend : sy - bend;
  const c2y = dy >= 0 ? ty - bend : ty + bend;
  return {
    path: `M ${sx} ${sy} C ${sx} ${c1y}, ${tx} ${c2y}, ${tx} ${ty}`,
    labelX: midX,
    labelY: midY,
  };
}

export function MapView({ env, savedLayout, groups, onLayoutChange }: MapViewProps) {
  const [granularity, setGranularity] = useState<MapGranularity>('pools');
  const [groupFilter, setGroupFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<MapStatusFilter>('active');
  const [showCustomEndpoints, setShowCustomEndpoints] = useState(true);
  const [hideIsolated, setHideIsolated] = useState(false);
  const [includeHostsInDrawio, setIncludeHostsInDrawio] = useState(false);

  const [selection, setSelection] = useState<Selection>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragPositions, setDragPositions] = useState<Record<string, NodePosition> | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const interactionRef = useRef<
    | { mode: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number }
    | {
        mode: 'drag';
        nodeId: string;
        startX: number;
        startY: number;
        origPos: NodePosition;
        moved: boolean;
      }
    | {
        mode: 'drag-group';
        poolId: string;
        nodeIds: string[];
        startX: number;
        startY: number;
        origPositions: Record<string, NodePosition>;
        moved: boolean;
      }
    | null
  >(null);

  const effectiveGroupFilter =
    groupFilter !== 'all' && !groups.includes(groupFilter) ? 'all' : groupFilter;

  const graph = useMemo(
    () =>
      buildMapGraph(env, {
        granularity,
        groupFilter: effectiveGroupFilter,
        statusFilter,
        showCustomEndpoints,
        hideIsolated,
      }),
    [env, granularity, effectiveGroupFilter, statusFilter, showCustomEndpoints, hideIsolated]
  );

  const resolvedPositions = useMemo(
    () => resolveNodePositions(graph.nodes, savedLayout),
    [graph.nodes, savedLayout]
  );

  const positions = dragPositions || resolvedPositions;

  const fitToView = useCallback(
    (targetPositions?: Record<string, NodePosition>) => {
      const svg = svgRef.current;
      const posMap = targetPositions || resolvedPositions;
      if (!svg || graph.nodes.length === 0) return;

      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const n of graph.nodes) {
        const p = posMap[n.id];
        if (!p) continue;
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x + NODE_WIDTH > maxX) maxX = p.x + NODE_WIDTH;
        if (p.y + NODE_HEIGHT > maxY) maxY = p.y + NODE_HEIGHT;
      }

      if (!Number.isFinite(minX)) return;

      const pad = 48;
      const contentW = Math.max(1, maxX - minX + pad * 2);
      const contentH = Math.max(1, maxY - minY + pad * 2);
      const nextZoom = Math.min(1.15, Math.max(0.25, Math.min(rect.width / contentW, rect.height / contentH)));
      const nextPanX = (rect.width - (maxX - minX) * nextZoom) / 2 - minX * nextZoom;
      const nextPanY = (rect.height - (maxY - minY) * nextZoom) / 2 - minY * nextZoom;

      setZoom(Number(nextZoom.toFixed(3)));
      setPan({ x: Math.round(nextPanX), y: Math.round(nextPanY) });
    },
    [graph.nodes, resolvedPositions]
  );

  // Fit to view when switching environment or granularity (pools <-> hosts)
  const lastFittedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const fitKey = `${env.id}:${granularity}`;
    if (lastFittedKeyRef.current !== fitKey) {
      lastFittedKeyRef.current = fitKey;
      setSelection(null);
      const frame = requestAnimationFrame(() => fitToView());
      return () => cancelAnimationFrame(frame);
    }
  }, [env.id, granularity, fitToView]);

  const handleAutoLayout = () => {
    const fresh = computeAutoLayout(graph.nodes);
    const merged: Record<string, NodePosition> = {
      ...(savedLayout || {}),
      ...fresh,
    };
    onLayoutChange(merged);
    requestAnimationFrame(() => fitToView(fresh));
  };

  const handleExportDrawio = () => {
    const xml = generateDrawioXml(env, graph, positions, {
      includeHosts: granularity === 'pools' && includeHostsInDrawio,
    });
    const safeBase = env.name.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-') || 'netmatrix';
    const suffix = granularity === 'hosts' ? '-hosts' : '';
    downloadTextFile(`${safeBase}${suffix}.drawio`, xml, 'application/xml;charset=utf-8');
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const cursorX = e.clientX - rect.left;
    const cursorY = e.clientY - rect.top;

    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.min(2.2, Math.max(0.2, zoom * factor));
    const scale = nextZoom / zoom;

    setZoom(nextZoom);
    setPan({
      x: cursorX - (cursorX - pan.x) * scale,
      y: cursorY - (cursorY - pan.y) * scale,
    });
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element | null;
    if (target?.closest('[data-map-node="true"], [data-map-edge="true"], [data-map-frame="true"]')) return;

    interactionRef.current = {
      mode: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePoolFramePointerDown = (
    e: React.PointerEvent<SVGGElement>,
    poolId: string,
    nodeIds: string[]
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const origPositions: Record<string, NodePosition> = {};
    for (const id of nodeIds) {
      origPositions[id] = positions[id] || { x: 60, y: 60 };
    }
    interactionRef.current = {
      mode: 'drag-group',
      poolId,
      nodeIds,
      startX: e.clientX,
      startY: e.clientY,
      origPositions,
      moved: false,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handleNodePointerDown = (e: React.PointerEvent<SVGGElement>, nodeId: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const origPos = positions[nodeId] || { x: 60, y: 60 };
    interactionRef.current = {
      mode: 'drag',
      nodeId,
      startX: e.clientX,
      startY: e.clientY,
      origPos,
      moved: false,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const act = interactionRef.current;
    if (!act) return;

    if (act.mode === 'pan') {
      setPan({
        x: act.origPanX + (e.clientX - act.startX),
        y: act.origPanY + (e.clientY - act.startY),
      });
      return;
    }

    const dx = (e.clientX - act.startX) / zoom;
    const dy = (e.clientY - act.startY) / zoom;
    if (!act.moved && Math.hypot(dx, dy) < 3) return;
    act.moved = true;

    if (act.mode === 'drag-group') {
      const snapDx = Math.round(dx / 10) * 10;
      const snapDy = Math.round(dy / 10) * 10;
      setDragPositions((prev) => {
        const next: Record<string, NodePosition> = { ...(prev || resolvedPositions) };
        for (const id of act.nodeIds) {
          const orig = act.origPositions[id];
          if (orig) {
            next[id] = { x: orig.x + snapDx, y: orig.y + snapDy };
          }
        }
        return next;
      });
      return;
    }

    const nextPos: NodePosition = {
      x: Math.round((act.origPos.x + dx) / 10) * 10,
      y: Math.round((act.origPos.y + dy) / 10) * 10,
    };

    setDragPositions((prev) => ({
      ...(prev || resolvedPositions),
      [act.nodeId]: nextPos,
    }));
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const act = interactionRef.current;
    if (!act) return;
    interactionRef.current = null;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (act.mode === 'pan') {
      const moved = Math.hypot(e.clientX - act.startX, e.clientY - act.startY) > 4;
      if (!moved) {
        setSelection(null);
      }
      return;
    }

    if (act.mode === 'drag-group') {
      if (act.moved && dragPositions) {
        const merged: Record<string, NodePosition> = {
          ...(savedLayout || {}),
          ...dragPositions,
        };
        setDragPositions(null);
        onLayoutChange(merged);
      } else {
        setDragPositions(null);
      }
      return;
    }

    if (act.mode === 'drag') {
      if (act.moved && dragPositions) {
        const merged: Record<string, NodePosition> = {
          ...(savedLayout || {}),
          ...dragPositions,
        };
        setDragPositions(null);
        onLayoutChange(merged);
      } else {
        setDragPositions(null);
        setSelection((prev) =>
          prev?.type === 'node' && prev.id === act.nodeId ? null : { type: 'node', id: act.nodeId }
        );
      }
    }
  };

  // Highlight sets for active selection
  const { highlightedNodeIds, highlightedEdgeIds } = useMemo(() => {
    const nodeSet = new Set<string>();
    const edgeSet = new Set<string>();
    if (!selection) return { highlightedNodeIds: nodeSet, highlightedEdgeIds: edgeSet };

    if (selection.type === 'node') {
      nodeSet.add(selection.id);
      for (const edge of graph.edges) {
        if (edge.sourceId === selection.id || edge.targetId === selection.id) {
          edgeSet.add(edge.id);
          nodeSet.add(edge.sourceId);
          nodeSet.add(edge.targetId);
        }
      }
    } else if (selection.type === 'edge') {
      const edge = graph.edges.find((e) => e.id === selection.id);
      if (edge) {
        edgeSet.add(edge.id);
        nodeSet.add(edge.sourceId);
        nodeSet.add(edge.targetId);
      }
    }
    return { highlightedNodeIds: nodeSet, highlightedEdgeIds: edgeSet };
  }, [selection, graph.edges]);

  const nodeMap = useMemo(() => new Map<string, MapNode>(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  const selectedNode = selection?.type === 'node' ? nodeMap.get(selection.id) || null : null;
  const selectedEdge =
    selection?.type === 'edge' ? graph.edges.find((e) => e.id === selection.id) || null : null;

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode) return { outgoing: [] as MapEdge[], incoming: [] as MapEdge[], outRules: 0, inRules: 0 };
    const outgoing = graph.edges.filter((e) => e.sourceId === selectedNode.id);
    const incoming = graph.edges.filter((e) => e.targetId === selectedNode.id);
    const outRules = outgoing.reduce((sum, e) => sum + e.rules.length, 0);
    const inRules = incoming.reduce((sum, e) => sum + e.rules.length, 0);
    return { outgoing, incoming, outRules, inRules };
  }, [selectedNode, graph.edges]);

  const nodeConnectionStats = useMemo(() => {
    const stats = new Map<string, { outEdges: number; inEdges: number; outRules: number; inRules: number }>();
    const ensure = (id: string) => {
      let item = stats.get(id);
      if (!item) {
        item = { outEdges: 0, inEdges: 0, outRules: 0, inRules: 0 };
        stats.set(id, item);
      }
      return item;
    };
    for (const edge of graph.edges) {
      const src = ensure(edge.sourceId);
      src.outEdges += 1;
      src.outRules += edge.rules.length;

      const dst = ensure(edge.targetId);
      dst.inEdges += 1;
      dst.inRules += edge.rules.length;
    }
    return stats;
  }, [graph.edges]);

  // Dynamic pool bounding frames in host granularity mode
  const poolFrames = useMemo(() => {
    if (granularity !== 'hosts') return [];
    const grouped = new Map<
      string,
      {
        poolId: string;
        name: string;
        vlan: string;
        kind: MapNodeKind;
        minX: number;
        minY: number;
        maxX: number;
        maxY: number;
        nodeIds: string[];
      }
    >();

    for (const node of graph.nodes) {
      if (!node.isHost || !node.parentPoolId) continue;
      const pos = positions[node.id];
      if (!pos) continue;
      const existing = grouped.get(node.parentPoolId);
      if (existing) {
        existing.minX = Math.min(existing.minX, pos.x);
        existing.minY = Math.min(existing.minY, pos.y);
        existing.maxX = Math.max(existing.maxX, pos.x + NODE_WIDTH);
        existing.maxY = Math.max(existing.maxY, pos.y + NODE_HEIGHT);
        existing.nodeIds.push(node.id);
      } else {
        grouped.set(node.parentPoolId, {
          poolId: node.parentPoolId,
          name: node.parentPoolName || node.parentPoolId,
          vlan: node.vlan,
          kind: node.kind,
          minX: pos.x,
          minY: pos.y,
          maxX: pos.x + NODE_WIDTH,
          maxY: pos.y + NODE_HEIGHT,
          nodeIds: [node.id],
        });
      }
    }

    return Array.from(grouped.values());
  }, [granularity, graph.nodes, positions]);

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          {/* Granularity toggle: Pools vs Hosts */}
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 p-0.5">
            <button
              type="button"
              onClick={() => setGranularity('pools')}
              title="Показать связи между пулами"
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                granularity === 'pools'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Пулы
            </button>
            <button
              type="button"
              onClick={() => setGranularity('hosts')}
              title="Раскрыть пулы на отдельные хосты и показать связи между машинами"
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                granularity === 'hosts'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              Хосты
            </button>
          </div>

          <select
            value={effectiveGroupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">Все группы</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as MapStatusFilter)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="active">Актуальные (без игнора)</option>
            <option value="required">К открытию</option>
            <option value="verified">Проверено (доступ есть)</option>
            <option value="all">Все (вкл. игнор)</option>
          </select>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none px-1">
            <input
              type="checkbox"
              checked={hideIsolated}
              onChange={(e) => setHideIsolated(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
            />
            Только со связями
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none px-1">
            <input
              type="checkbox"
              checked={showCustomEndpoints}
              onChange={(e) => setShowCustomEndpoints(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
            />
            Произвольные адреса
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Zoom controls */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.2, Number((z / 1.18).toFixed(2))))}
              title="Уменьшить"
              className="rounded-md p-1 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-mono text-slate-600 dark:text-slate-300 min-w-[44px] text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, Number((z * 1.18).toFixed(2))))}
              title="Увеличить"
              className="rounded-md p-1 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => fitToView()}
              title="Вписать схему в экран"
              className="rounded-md p-1 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleAutoLayout}
            title="Пересчитать аккуратную раскладку и сохранить координаты"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
          >
            <LayoutGrid className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            Автораскладка
          </button>

          {granularity === 'pools' && (
            <label
              title="Включать список IP/hostname хостов внутри блоков при экспорте в draw.io"
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none px-1"
            >
              <input
                type="checkbox"
                checked={includeHostsInDrawio}
                onChange={(e) => setIncludeHostsInDrawio(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
              />
              Хосты в draw.io
            </label>
          )}

          <button
            type="button"
            onClick={handleExportDrawio}
            disabled={graph.nodes.length === 0}
            title="Скачать редактируемую схему в формате .drawio (с текущими координатами узлов)"
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs sm:text-sm font-medium text-white shadow-xs hover:bg-indigo-500 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Экспорт .drawio
          </button>
        </div>
      </div>

      {/* Canvas + Inspector */}
      <div className="relative flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 shadow-xs h-[68vh] min-h-[480px]">
          {graph.nodes.length === 0 ? (
            <div className="flex h-full items-center justify-center p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Нет пулов или связей для отображения по текущему фильтру.
            </div>
          ) : (
            <svg
              ref={svgRef}
              onWheel={handleWheel}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className="w-full h-full select-none touch-none cursor-grab active:cursor-grabbing"
            >
              <defs>
                <pattern
                  id="map-dot-grid"
                  width="24"
                  height="24"
                  patternUnits="userSpaceOnUse"
                  patternTransform={`translate(${pan.x % (24 * zoom)} ${pan.y % (24 * zoom)}) scale(${zoom})`}
                >
                  <circle cx="1" cy="1" r="1" className="fill-slate-300/70 dark:fill-slate-700/60" />
                </pattern>
                {(Object.keys(EDGE_COLOR_MAP) as EdgeStatus[]).map((status) => (
                  <marker
                    key={status}
                    id={`arrow-${status}`}
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill={EDGE_COLOR_MAP[status].stroke} />
                  </marker>
                ))}
              </defs>

              {/* Background grid */}
              <rect width="100%" height="100%" fill="url(#map-dot-grid)" />

              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {/* Pool group frames in Hosts mode (draggable as a whole pool) */}
                {poolFrames.map((frame) => {
                  const padX = 16;
                  const headerH = 32;
                  const padTop = headerH + 10;
                  const padBottom = 16;
                  const fx = frame.minX - padX;
                  const fy = frame.minY - padTop;
                  const fw = frame.maxX - frame.minX + padX * 2;
                  const fh = frame.maxY - frame.minY + padTop + padBottom;
                  const frameAccent = FRAME_ACCENT[frame.kind] || FRAME_ACCENT.internal;
                  const isFrameHighlighted =
                    !selection || frame.nodeIds.some((id) => highlightedNodeIds.has(id));

                  return (
                    <g
                      key={`frame-${frame.poolId}`}
                      data-map-frame="true"
                      onPointerDown={(e) => handlePoolFramePointerDown(e, frame.poolId, frame.nodeIds)}
                      className="cursor-grab active:cursor-grabbing select-none transition-opacity duration-150"
                      style={{ opacity: isFrameHighlighted ? 1 : 0.2 }}
                    >
                      <title>Перетащите рамку или заголовок, чтобы переместить весь пул целиком</title>
                      <rect
                        x={fx}
                        y={fy}
                        width={fw}
                        height={fh}
                        rx={14}
                        className={frameAccent.box}
                        strokeWidth={1.4}
                        strokeDasharray="6 4"
                      />
                      {/* Header strip */}
                      <path
                        d={`M ${fx + 14} ${fy} H ${fx + fw - 14} Q ${fx + fw} ${fy} ${fx + fw} ${fy + 14} V ${fy + headerH} H ${fx} V ${fy + 14} Q ${fx} ${fy} ${fx + 14} ${fy} Z`}
                        className={frameAccent.header}
                      />
                      <foreignObject x={fx + 8} y={fy} width={Math.max(40, fw - 16)} height={headerH}>
                        <div className="h-full flex items-center justify-between gap-2 pointer-events-none select-none overflow-hidden">
                          <div className={`flex items-center gap-1.5 min-w-0 text-[11px] font-semibold ${frameAccent.text}`}>
                            <GripHorizontal className="w-3.5 h-3.5 shrink-0 opacity-70" />
                            <span className="truncate">{frame.name}</span>
                            {frame.vlan && (
                              <span className="shrink-0 rounded bg-white/70 dark:bg-slate-900/60 px-1.5 py-0.2 font-mono text-[10px] font-medium">
                                {frame.vlan}
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {frame.nodeIds.length} хост.
                          </span>
                        </div>
                      </foreignObject>
                    </g>
                  );
                })}

                {/* Edges */}
                {graph.edges.map((edge) => {
                  const srcPos = positions[edge.sourceId];
                  const dstPos = positions[edge.targetId];
                  if (!srcPos || !dstPos) return null;

                  const geom = computeEdgeGeometry(
                    srcPos,
                    dstPos,
                    edge.isBidirectionalPair,
                    edge.isSelfLoop
                  );
                  const color = EDGE_COLOR_MAP[edge.status].stroke;
                  const isHighlighted = !selection || highlightedEdgeIds.has(edge.id);
                  const isSelected = selection?.type === 'edge' && selection.id === edge.id;
                  const labelW = Math.min(210, Math.max(58, edge.shortLabel.length * 6.5 + 18));

                  return (
                    <g
                      key={edge.id}
                      data-map-edge="true"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelection(isSelected ? null : { type: 'edge', id: edge.id });
                      }}
                      className="cursor-pointer transition-opacity duration-150"
                      style={{ opacity: isHighlighted ? 1 : 0.16 }}
                    >
                      {/* Invisible wider hit target */}
                      <path d={geom.path} fill="none" stroke="transparent" strokeWidth={14} />

                      {/* Visible arrow */}
                      <path
                        d={geom.path}
                        fill="none"
                        stroke={color}
                        strokeWidth={isSelected ? 3 : 1.8}
                        strokeDasharray={edge.status === 'done' || edge.status === 'ignored' ? '6 4' : undefined}
                        markerEnd={`url(#arrow-${edge.status})`}
                      />

                      {/* Port label pill */}
                      <g transform={`translate(${geom.labelX - labelW / 2}, ${geom.labelY - 11})`}>
                        <rect
                          width={labelW}
                          height={22}
                          rx={6}
                          className={`${
                            isSelected
                              ? 'fill-indigo-50 dark:fill-indigo-950 stroke-indigo-500'
                              : 'fill-white/95 dark:fill-slate-900/95 stroke-slate-200 dark:stroke-slate-700'
                          }`}
                          strokeWidth={isSelected ? 1.5 : 1}
                        />
                        <text
                          x={labelW / 2}
                          y={14.5}
                          textAnchor="middle"
                          className="fill-slate-700 dark:fill-slate-200 font-mono text-[10px] font-medium pointer-events-none"
                        >
                          {edge.shortLabel}
                        </text>
                      </g>
                    </g>
                  );
                })}

                {/* Nodes */}
                {graph.nodes.map((node) => {
                  const pos = positions[node.id] || { x: 60, y: 60 };
                  const accent = NODE_ACCENT[node.kind] || NODE_ACCENT.internal;
                  const isHighlighted = !selection || highlightedNodeIds.has(node.id);
                  const isSelected = selection?.type === 'node' && selection.id === node.id;
                  const connStats = nodeConnectionStats.get(node.id) || {
                    outEdges: 0,
                    inEdges: 0,
                    outRules: 0,
                    inRules: 0,
                  };

                  return (
                    <g
                      key={node.id}
                      data-map-node="true"
                      transform={`translate(${pos.x}, ${pos.y})`}
                      onPointerDown={(e) => handleNodePointerDown(e, node.id)}
                      className="cursor-move transition-opacity duration-150"
                      style={{ opacity: isHighlighted ? 1 : 0.2 }}
                    >
                      {/* Card shadow & background */}
                      <rect
                        width={NODE_WIDTH}
                        height={NODE_HEIGHT}
                        rx={12}
                        className={`fill-white dark:fill-slate-900 ${
                          isSelected ? 'stroke-sky-500 dark:stroke-sky-400' : accent.border
                        }`}
                        strokeWidth={isSelected ? 2.5 : 1.5}
                        strokeDasharray={node.isCustom || node.hidden ? '5 4' : undefined}
                      />

                      {/* Left color bar */}
                      <rect
                        x={0}
                        y={12}
                        width={4}
                        height={NODE_HEIGHT - 24}
                        rx={2}
                        className={accent.headerBg}
                      />

                      {/* Node content via foreignObject for crisp text wrapping & icons */}
                      <foreignObject x={10} y={8} width={NODE_WIDTH - 18} height={NODE_HEIGHT - 16}>
                        <div className="h-full flex flex-col justify-between overflow-hidden pointer-events-none select-none">
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="font-semibold text-xs leading-tight text-slate-900 dark:text-slate-100 line-clamp-2">
                              {node.name}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {node.hidden && (
                                <EyeOff className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                              )}
                              <span className={`shrink-0 ${accent.badgeText}`}>
                                {node.kind === 'client' ? (
                                  <Monitor className="w-3.5 h-3.5" />
                                ) : node.kind === 'external' ? (
                                  <Globe className="w-3.5 h-3.5" />
                                ) : node.kind === 'custom' ? (
                                  <Crosshair className="w-3.5 h-3.5" />
                                ) : (
                                  <Server className="w-3.5 h-3.5" />
                                )}
                              </span>
                            </div>
                          </div>

                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-600 dark:text-slate-300 truncate">
                              {node.vlan && (
                                <span className="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.2 shrink-0">
                                  {node.vlan}
                                </span>
                              )}
                              {node.subnet && <span className="truncate">{node.subnet}</span>}
                            </div>
                            <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
                              <span className="truncate">
                                {node.isHost
                                  ? node.hostNote || node.parentPoolName || accent.label
                                  : `${node.group || accent.label}${
                                      node.hostCount > 0 ? ` · ${node.hostCount} хост.` : ''
                                    }`}
                              </span>
                              <span className="shrink-0 inline-flex items-center gap-1.5 font-mono text-slate-500 dark:text-slate-400">
                                {connStats.outEdges === 0 && connStats.inEdges === 0 ? (
                                  '—'
                                ) : (
                                  <>
                                    <span>↑{connStats.outEdges}</span>
                                    <span>↓{connStats.inEdges}</span>
                                  </>
                                )}
                              </span>
                            </div>
                          </div>
                        </div>
                      </foreignObject>
                    </g>
                  );
                })}
              </g>
            </svg>
          )}

          {/* Legend & hint */}
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 px-3 py-1.5 text-[11px] text-slate-600 dark:text-slate-300 backdrop-blur">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-emerald-500 inline-block" />
              Проверено
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-amber-500 inline-block" />
              К исполнению / част.
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-slate-500 inline-block" />
              К открытию
            </span>
            <span className="hidden sm:inline text-slate-400 dark:text-slate-500">
              · Перетаскивайте блоки, колесо — зум, клик — фокус
            </span>
          </div>

          {/* Stats pill */}
          <div className="pointer-events-none absolute top-3 left-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 px-2.5 py-1 text-[11px] text-slate-500 dark:text-slate-400 backdrop-blur">
            Узлов: <span className="font-semibold text-slate-800 dark:text-slate-200">{graph.nodes.length}</span> ·
            Связей: <span className="font-semibold text-slate-800 dark:text-slate-200">{graph.edges.length}</span>
          </div>
        </div>

        {/* Side Inspector for Selected Node or Edge */}
        {(selectedNode || selectedEdge) && (
          <aside className="w-full lg:w-96 shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs flex flex-col max-h-[68vh] overflow-y-auto space-y-3">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="min-w-0">
                {selectedNode ? (
                  <>
                    <div className="text-xs font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wide">
                      {selectedNode.isHost
                        ? `Хост · ${selectedNode.parentPoolName || 'Пул'}`
                        : 'Пул устройств'}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      {selectedNode.name}
                    </h3>
                    {selectedNode.hostNote && (
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {selectedNode.hostNote}
                      </div>
                    )}
                    <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      {selectedNode.vlan && (
                        <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5">
                          {selectedNode.vlan}
                        </span>
                      )}
                      {selectedNode.subnet && (
                        <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5">
                          {selectedNode.subnet}
                        </span>
                      )}
                    </div>
                  </>
                ) : selectedEdge ? (
                  <>
                    <div className="text-xs font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wide">
                      Связь ({selectedEdge.rules.length})
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                      <span className="truncate">{nodeMap.get(selectedEdge.sourceId)?.name}</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">{nodeMap.get(selectedEdge.targetId)?.name}</span>
                    </div>
                  </>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setSelection(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedEdge && (
              <div className="space-y-2">
                {selectedEdge.rules.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-300">
                        {r.protocol} {r.ports || ''}
                      </span>
                      <span className="text-[11px] whitespace-nowrap">
                        {r.ignored
                          ? '⏭️ Игнор'
                          : r.verified
                          ? '✅ Проверено'
                          : r.done
                          ? '🟡 К исполнению'
                          : '⬜ Открыть'}
                      </span>
                    </div>
                    {r.purpose && <div className="text-slate-700 dark:text-slate-200">{r.purpose}</div>}
                    {r.comment && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 italic">{r.comment}</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {selectedNode && (
              <div className="space-y-3 text-xs">
                {!selectedNode.isHost && selectedNode.hosts.length > 0 && (
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-600 dark:text-slate-300">
                      Хосты ({selectedNode.hosts.length})
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 divide-y divide-slate-100 dark:divide-slate-800 max-h-36 overflow-y-auto">
                      {selectedNode.hosts.map((h) => (
                        <div key={h.id} className="px-2 py-1 flex items-center justify-between gap-2">
                          <span className="font-mono text-slate-800 dark:text-slate-200">{h.ip}</span>
                          {h.hostname && (
                            <span className="text-slate-500 dark:text-slate-400 truncate">{h.hostname}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-600 dark:text-slate-300">
                    Исходящие ({selectedNodeEdges.outgoing.length}
                    {selectedNodeEdges.outRules > 0 ? ` · ${selectedNodeEdges.outRules} прав.` : ''})
                  </div>
                  {selectedNodeEdges.outgoing.length === 0 ? (
                    <div className="text-slate-400 dark:text-slate-500">Нет исходящих связей</div>
                  ) : (
                    selectedNodeEdges.outgoing.map((edge) => (
                      <button
                        key={edge.id}
                        type="button"
                        onClick={() => setSelection({ type: 'edge', id: edge.id })}
                        className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-indigo-400 dark:hover:border-indigo-600 p-2 space-y-0.5 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1 font-medium text-slate-800 dark:text-slate-100">
                          <span className="truncate">→ {nodeMap.get(edge.targetId)?.name}</span>
                          <span className="shrink-0 text-[10px] text-slate-500">
                            {edge.rules.length} прав.
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {edge.fullLabel}
                        </div>
                      </button>
                    ))
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-600 dark:text-slate-300">
                    Входящие ({selectedNodeEdges.incoming.length}
                    {selectedNodeEdges.inRules > 0 ? ` · ${selectedNodeEdges.inRules} прав.` : ''})
                  </div>
                  {selectedNodeEdges.incoming.length === 0 ? (
                    <div className="text-slate-400 dark:text-slate-500">Нет входящих связей</div>
                  ) : (
                    selectedNodeEdges.incoming.map((edge) => (
                      <button
                        key={edge.id}
                        type="button"
                        onClick={() => setSelection({ type: 'edge', id: edge.id })}
                        className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-indigo-400 dark:hover:border-indigo-600 p-2 space-y-0.5 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1 font-medium text-slate-800 dark:text-slate-100">
                          <span className="truncate">← {nodeMap.get(edge.sourceId)?.name}</span>
                          <span className="shrink-0 text-[10px] text-slate-500">
                            {edge.rules.length} прав.
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {edge.fullLabel}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
