import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  Handle,
  Position,
  MarkerType,
  useNodesState,
  useReactFlow,
  type Node,
  type Edge,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  LayoutGrid,
  Download,
  X,
  ArrowRight,
  Server,
  Monitor,
  Globe,
  Crosshair,
  EyeOff,
} from 'lucide-react';
import { NetEnvironment, NodePosition } from '../types';
import {
  buildMapGraph,
  computeAutoLayout,
  EdgeStatus,
  MapEdge,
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
  theme: 'dark' | 'light';
  onLayoutChange: (nextLayout: Record<string, NodePosition>) => void;
}

type Selection =
  | { type: 'node'; id: string }
  | { type: 'edge'; id: string }
  | null;

interface PoolFlowNodeData extends Record<string, unknown> {
  mapNode: MapNode;
  connCount: number;
  isSelected: boolean;
  isDimmed: boolean;
}

type PoolFlowNode = Node<PoolFlowNodeData, 'poolNode'>;

const EDGE_COLOR_MAP: Record<EdgeStatus, { stroke: string; label: string }> = {
  verified: { stroke: '#10b981', label: 'Проверено' },
  done: { stroke: '#f59e0b', label: 'К исполнению / частично' },
  open: { stroke: '#64748b', label: 'К открытию' },
  ignored: { stroke: '#f43f5e', label: 'Игнор' },
};

const NODE_ACCENT: Record<
  MapNodeKind,
  { border: string; bar: string; badgeText: string; minimap: string; label: string }
> = {
  internal: {
    border: 'border-indigo-400/90 dark:border-indigo-500/80',
    bar: 'bg-indigo-500',
    badgeText: 'text-indigo-700 dark:text-indigo-300',
    minimap: '#6366f1',
    label: 'Серверы',
  },
  client: {
    border: 'border-amber-400/90 dark:border-amber-500/80',
    bar: 'bg-amber-500',
    badgeText: 'text-amber-700 dark:text-amber-300',
    minimap: '#f59e0b',
    label: 'Клиенты',
  },
  external: {
    border: 'border-emerald-400/90 dark:border-emerald-500/80',
    bar: 'bg-emerald-500',
    badgeText: 'text-emerald-700 dark:text-emerald-300',
    minimap: '#10b981',
    label: 'Внешний',
  },
  custom: {
    border: 'border-slate-400/90 dark:border-slate-500/80',
    bar: 'bg-slate-500',
    badgeText: 'text-slate-600 dark:text-slate-300',
    minimap: '#64748b',
    label: 'Адрес',
  },
};

function PoolNodeComponent({ data }: NodeProps<PoolFlowNode>) {
  const { mapNode, connCount, isSelected, isDimmed } = data;
  const accent = NODE_ACCENT[mapNode.kind] || NODE_ACCENT.internal;

  const hiddenHandleClass = '!w-2 !h-2 !opacity-0 !border-0 !bg-transparent pointer-events-none';

  return (
    <div
      style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}
      className={`relative rounded-xl border bg-white dark:bg-slate-900 shadow-xs transition-opacity duration-150 select-none ${
        isSelected
          ? 'border-sky-500 dark:border-sky-400 ring-2 ring-sky-400/35'
          : accent.border
      } ${mapNode.isCustom || mapNode.hidden ? 'border-dashed' : ''} ${
        isDimmed ? 'opacity-20' : 'opacity-100'
      }`}
    >
      {/* Left accent bar */}
      <div className={`absolute left-0 top-3 bottom-3 w-1 rounded-r ${accent.bar}`} />

      {/* Subtle connection handles on all 4 sides (including offset handles for bidirectional edges) */}
      <Handle id="right-src" type="source" position={Position.Right} className={hiddenHandleClass} />
      <Handle id="right-tgt" type="target" position={Position.Right} className={hiddenHandleClass} />
      <Handle id="left-src" type="source" position={Position.Left} className={hiddenHandleClass} />
      <Handle id="left-tgt" type="target" position={Position.Left} className={hiddenHandleClass} />
      <Handle id="top-src" type="source" position={Position.Top} className={hiddenHandleClass} />
      <Handle id="top-tgt" type="target" position={Position.Top} className={hiddenHandleClass} />
      <Handle id="bottom-src" type="source" position={Position.Bottom} className={hiddenHandleClass} />
      <Handle id="bottom-tgt" type="target" position={Position.Bottom} className={hiddenHandleClass} />

      <Handle
        id="right-src-hi"
        type="source"
        position={Position.Right}
        style={{ top: '30%' }}
        className={hiddenHandleClass}
      />
      <Handle
        id="right-tgt-lo"
        type="target"
        position={Position.Right}
        style={{ top: '70%' }}
        className={hiddenHandleClass}
      />
      <Handle
        id="left-tgt-hi"
        type="target"
        position={Position.Left}
        style={{ top: '30%' }}
        className={hiddenHandleClass}
      />
      <Handle
        id="left-src-lo"
        type="source"
        position={Position.Left}
        style={{ top: '70%' }}
        className={hiddenHandleClass}
      />

      <div className="h-full pl-3 pr-2.5 py-2 flex flex-col justify-between overflow-hidden">
        <div className="flex items-start justify-between gap-1.5">
          <div className="font-semibold text-xs leading-tight text-slate-900 dark:text-slate-100 line-clamp-2">
            {mapNode.name}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {mapNode.hidden && <EyeOff className="w-3 h-3 text-slate-400 dark:text-slate-500" />}
            <span className={`shrink-0 ${accent.badgeText}`}>
              {mapNode.kind === 'client' ? (
                <Monitor className="w-3.5 h-3.5" />
              ) : mapNode.kind === 'external' ? (
                <Globe className="w-3.5 h-3.5" />
              ) : mapNode.kind === 'custom' ? (
                <Crosshair className="w-3.5 h-3.5" />
              ) : (
                <Server className="w-3.5 h-3.5" />
              )}
            </span>
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-600 dark:text-slate-300 truncate">
            {mapNode.vlan && (
              <span className="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.2 shrink-0">
                {mapNode.vlan}
              </span>
            )}
            {mapNode.subnet && <span className="truncate">{mapNode.subnet}</span>}
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
            <span className="truncate">
              {mapNode.group || accent.label}
              {mapNode.hostCount > 0 ? ` · ${mapNode.hostCount} хост.` : ''}
            </span>
            <span className="shrink-0 font-mono text-slate-500 dark:text-slate-400">
              {connCount} св.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

const NODE_TYPES = { poolNode: PoolNodeComponent };

function pickEdgeHandles(
  srcPos: NodePosition,
  dstPos: NodePosition,
  isBidirectionalPair: boolean,
  isSelfLoop: boolean
): { sourceHandle: string; targetHandle: string } {
  if (isSelfLoop) {
    return { sourceHandle: 'top-src', targetHandle: 'right-tgt' };
  }
  const dx = dstPos.x - srcPos.x;
  const dy = dstPos.y - srcPos.y;

  if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
    if (isBidirectionalPair) {
      return dx >= 0
        ? { sourceHandle: 'right-src-hi', targetHandle: 'left-tgt-hi' }
        : { sourceHandle: 'left-src-lo', targetHandle: 'right-tgt-lo' };
    }
    return dx >= 0
      ? { sourceHandle: 'right-src', targetHandle: 'left-tgt' }
      : { sourceHandle: 'left-src', targetHandle: 'right-tgt' };
  }

  return dy >= 0
    ? { sourceHandle: 'bottom-src', targetHandle: 'top-tgt' }
    : { sourceHandle: 'top-src', targetHandle: 'bottom-tgt' };
}

function MapFlowCanvas({ env, savedLayout, groups, theme, onLayoutChange }: MapViewProps) {
  const [groupFilter, setGroupFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<MapStatusFilter>('active');
  const [showCustomEndpoints, setShowCustomEndpoints] = useState(true);
  const [hideIsolated, setHideIsolated] = useState(false);
  const [includeHostsInDrawio, setIncludeHostsInDrawio] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);

  const { fitView, getNodes } = useReactFlow();

  const effectiveGroupFilter =
    groupFilter !== 'all' && !groups.includes(groupFilter) ? 'all' : groupFilter;

  const graph = useMemo(
    () =>
      buildMapGraph(env, {
        groupFilter: effectiveGroupFilter,
        statusFilter,
        showCustomEndpoints,
        hideIsolated,
      }),
    [env, effectiveGroupFilter, statusFilter, showCustomEndpoints, hideIsolated]
  );

  const resolvedPositions = useMemo(
    () => resolveNodePositions(graph.nodes, savedLayout),
    [graph.nodes, savedLayout]
  );

  const nodeConnectionCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of graph.edges) {
      counts.set(edge.sourceId, (counts.get(edge.sourceId) || 0) + edge.rules.length);
      if (edge.targetId !== edge.sourceId) {
        counts.set(edge.targetId, (counts.get(edge.targetId) || 0) + edge.rules.length);
      }
    }
    return counts;
  }, [graph.edges]);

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

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<PoolFlowNode>([]);

  // Sync graph nodes & layout positions into React Flow nodes
  useEffect(() => {
    setRfNodes((prevNodes) => {
      const prevMap = new Map(prevNodes.map((n) => [n.id, n]));
      return graph.nodes.map((mapNode) => {
        const prev = prevMap.get(mapNode.id);
        const pos = resolvedPositions[mapNode.id] || { x: 60, y: 60 };
        const isSelected = selection?.type === 'node' && selection.id === mapNode.id;
        const isDimmed = Boolean(selection) && !highlightedNodeIds.has(mapNode.id);
        return {
          id: mapNode.id,
          type: 'poolNode',
          position: pos,
          selected: prev?.selected ?? false,
          data: {
            mapNode,
            connCount: nodeConnectionCount.get(mapNode.id) || 0,
            isSelected,
            isDimmed,
          },
        };
      });
    });
  }, [graph.nodes, resolvedPositions, nodeConnectionCount, selection, highlightedNodeIds, setRfNodes]);

  // Live position map (reflects dragging in real time for edge handles and draw.io export)
  const livePositions = useMemo(() => {
    const map: Record<string, NodePosition> = { ...resolvedPositions };
    for (const n of rfNodes) {
      map[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
    }
    return map;
  }, [resolvedPositions, rfNodes]);

  const rfEdges = useMemo<Edge[]>(() => {
    const isDark = theme === 'dark';
    return graph.edges.map((edge) => {
      const srcPos = livePositions[edge.sourceId] || { x: 0, y: 0 };
      const dstPos = livePositions[edge.targetId] || { x: 0, y: 0 };
      const handles = pickEdgeHandles(srcPos, dstPos, edge.isBidirectionalPair, edge.isSelfLoop);
      const color = EDGE_COLOR_MAP[edge.status].stroke;
      const isSelected = selection?.type === 'edge' && selection.id === edge.id;
      const isHighlighted = !selection || highlightedEdgeIds.has(edge.id);

      return {
        id: edge.id,
        source: edge.sourceId,
        target: edge.targetId,
        sourceHandle: handles.sourceHandle,
        targetHandle: handles.targetHandle,
        type: edge.isBidirectionalPair ? 'default' : 'smoothstep',
        animated: edge.status === 'done' && isHighlighted,
        label: edge.shortLabel,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color,
          width: 18,
          height: 18,
        },
        style: {
          stroke: color,
          strokeWidth: isSelected ? 3 : 1.8,
          strokeDasharray: edge.status === 'done' || edge.status === 'ignored' ? '6 4' : undefined,
          opacity: isHighlighted ? 1 : 0.16,
          transition: 'opacity 150ms ease',
        },
        labelStyle: {
          fill: isDark ? '#e2e8f0' : '#334155',
          fontSize: 10,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontWeight: 500,
          opacity: isHighlighted ? 1 : 0.16,
        },
        labelBgStyle: {
          fill: isSelected
            ? isDark
              ? '#1e1b4b'
              : '#eef2ff'
            : isDark
            ? '#0f172a'
            : '#ffffff',
          stroke: isSelected ? '#6366f1' : isDark ? '#334155' : '#e2e8f0',
          strokeWidth: isSelected ? 1.5 : 1,
          fillOpacity: isHighlighted ? 0.96 : 0.2,
        },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 6,
      };
    });
  }, [graph.edges, livePositions, selection, highlightedEdgeIds, theme]);

  // Fit view on environment switch
  const lastFittedEnvRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastFittedEnvRef.current !== env.id) {
      lastFittedEnvRef.current = env.id;
      setSelection(null);
      const timer = window.setTimeout(() => {
        void fitView({ padding: 0.14, duration: 240 });
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [env.id, fitView]);

  const commitPositionsToLayout = useCallback(() => {
    const currentNodes = getNodes();
    const nextLayout: Record<string, NodePosition> = { ...(savedLayout || {}) };
    for (const n of currentNodes) {
      nextLayout[n.id] = {
        x: Math.round(n.position.x / 10) * 10,
        y: Math.round(n.position.y / 10) * 10,
      };
    }
    onLayoutChange(nextLayout);
  }, [getNodes, savedLayout, onLayoutChange]);

  const handleAutoLayout = () => {
    const fresh = computeAutoLayout(graph.nodes);
    const merged: Record<string, NodePosition> = {
      ...(savedLayout || {}),
      ...fresh,
    };
    onLayoutChange(merged);
    window.setTimeout(() => {
      void fitView({ padding: 0.14, duration: 260 });
    }, 50);
  };

  const handleExportDrawio = () => {
    const xml = generateDrawioXml(env, graph, livePositions, {
      includeHosts: includeHostsInDrawio,
    });
    const safeBase = env.name.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-') || 'netmatrix';
    downloadTextFile(`${safeBase}.drawio`, xml, 'application/xml;charset=utf-8');
  };

  const nodeMap = useMemo(() => new Map<string, MapNode>(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  const selectedNode = selection?.type === 'node' ? nodeMap.get(selection.id) || null : null;
  const selectedEdge =
    selection?.type === 'edge' ? graph.edges.find((e) => e.id === selection.id) || null : null;

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode) return { outgoing: [] as MapEdge[], incoming: [] as MapEdge[] };
    return {
      outgoing: graph.edges.filter((e) => e.sourceId === selectedNode.id),
      incoming: graph.edges.filter((e) => e.targetId === selectedNode.id && e.sourceId !== selectedNode.id),
    };
  }, [selectedNode, graph.edges]);

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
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
          <button
            type="button"
            onClick={handleAutoLayout}
            title="Пересчитать аккуратную раскладку и сохранить координаты"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
          >
            <LayoutGrid className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            Автораскладка
          </button>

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

      {/* React Flow Canvas + Side Inspector */}
      <div className="relative flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 shadow-xs h-[68vh] min-h-[480px]">
          {graph.nodes.length === 0 ? (
            <div className="flex h-full items-center justify-center p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Нет пулов или связей для отображения по текущему фильтру.
            </div>
          ) : (
            <ReactFlow
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={NODE_TYPES}
              className={theme === 'dark' ? 'dark' : undefined}
              onNodesChange={onNodesChange}
              onNodeClick={(_e, node) =>
                setSelection((prev) =>
                  prev?.type === 'node' && prev.id === node.id ? null : { type: 'node', id: node.id }
                )
              }
              onEdgeClick={(_e, edge) =>
                setSelection((prev) =>
                  prev?.type === 'edge' && prev.id === edge.id ? null : { type: 'edge', id: edge.id }
                )
              }
              onPaneClick={() => setSelection(null)}
              onNodeDragStop={commitPositionsToLayout}
              onSelectionDragStop={commitPositionsToLayout}
              snapToGrid
              snapGrid={[10, 10]}
              fitView
              fitViewOptions={{ padding: 0.14 }}
              minZoom={0.2}
              maxZoom={2.2}
              nodesConnectable={false}
              elementsSelectable
              proOptions={{ hideAttribution: true }}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={20}
                size={1.2}
                color={theme === 'dark' ? '#334155' : '#cbd5e1'}
              />
              <Controls showInteractive />
              <MiniMap
                pannable
                zoomable
                nodeColor={(node) => {
                  const mapNode = (node.data as PoolFlowNodeData | undefined)?.mapNode;
                  if (!mapNode) return '#6366f1';
                  return NODE_ACCENT[mapNode.kind]?.minimap || '#6366f1';
                }}
                className="!rounded-lg !border !border-slate-200 dark:!border-slate-800"
              />

              <Panel position="top-left">
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 px-2.5 py-1 text-[11px] text-slate-500 dark:text-slate-400 backdrop-blur">
                  Узлов:{' '}
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {graph.nodes.length}
                  </span>{' '}
                  · Связей:{' '}
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {graph.edges.length}
                  </span>
                </div>
              </Panel>

              <Panel position="bottom-center">
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 px-3 py-1.5 text-[11px] text-slate-600 dark:text-slate-300 backdrop-blur">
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
                  <span className="hidden md:inline text-slate-400 dark:text-slate-500">
                    · Shift+рамка — мультивыделение, клик — фокус
                  </span>
                </div>
              </Panel>
            </ReactFlow>
          )}
        </div>

        {/* Side Inspector */}
        {(selectedNode || selectedEdge) && (
          <aside className="w-full lg:w-96 shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs flex flex-col max-h-[68vh] overflow-y-auto space-y-3">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="min-w-0">
                {selectedNode ? (
                  <>
                    <div className="text-xs font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wide">
                      Пул устройств
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      {selectedNode.name}
                    </h3>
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
                {selectedNode.hosts.length > 0 && (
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
                    Исходящие ({selectedNodeEdges.outgoing.length})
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
                    Входящие ({selectedNodeEdges.incoming.length})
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

export function MapView(props: MapViewProps) {
  return (
    <ReactFlowProvider>
      <MapFlowCanvas {...props} />
    </ReactFlowProvider>
  );
}
