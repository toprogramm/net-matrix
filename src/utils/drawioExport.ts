import { NetEnvironment, NodePosition } from '../types';
import {
  EdgeStatus,
  MapGraph,
  MapNode,
  MapNodeKind,
  NODE_HEIGHT,
  NODE_WIDTH,
} from './mapGraph';

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const NODE_STYLES: Record<MapNodeKind, string> = {
  internal:
    'rounded=1;whiteSpace=wrap;html=1;arcSize=10;fillColor=#eef2ff;strokeColor=#6366f1;strokeWidth=1.5;fontColor=#1e1b4b;verticalAlign=top;spacingTop=8;spacingLeft=10;spacingRight=10;align=left;',
  client:
    'rounded=1;whiteSpace=wrap;html=1;arcSize=10;fillColor=#fffbeb;strokeColor=#f59e0b;strokeWidth=1.5;fontColor=#451a03;verticalAlign=top;spacingTop=8;spacingLeft=10;spacingRight=10;align=left;',
  external:
    'rounded=1;whiteSpace=wrap;html=1;arcSize=10;fillColor=#ecfdf5;strokeColor=#10b981;strokeWidth=1.5;fontColor=#064e3b;verticalAlign=top;spacingTop=8;spacingLeft=10;spacingRight=10;align=left;',
  custom:
    'rounded=1;whiteSpace=wrap;html=1;arcSize=10;dashed=1;fillColor=#f8fafc;strokeColor=#64748b;strokeWidth=1.5;fontColor=#1e293b;verticalAlign=top;spacingTop=8;spacingLeft=10;spacingRight=10;align=left;',
};

const EDGE_COLORS: Record<EdgeStatus, { stroke: string; dashed: boolean; font: string }> = {
  verified: { stroke: '#10b981', dashed: false, font: '#065f46' },
  done: { stroke: '#f59e0b', dashed: true, font: '#92400e' },
  open: { stroke: '#64748b', dashed: false, font: '#334155' },
  ignored: { stroke: '#f43f5e', dashed: true, font: '#9f1239' },
};

function buildNodeLabelHtml(node: MapNode, includeHosts: boolean): { html: string; height: number } {
  const lines: string[] = [];
  lines.push(`<div style="font-size:13px;font-weight:700;margin-bottom:4px;">${escapeHtml(node.name)}</div>`);

  const metaParts: string[] = [];
  if (node.vlan) metaParts.push(`<b>${escapeHtml(node.vlan)}</b>`);
  if (node.subnet) metaParts.push(`<span>${escapeHtml(node.subnet)}</span>`);
  if (metaParts.length > 0) {
    lines.push(
      `<div style="font-size:11px;color:#475569;font-family:monospace;">${metaParts.join(' · ')}</div>`
    );
  }

  if (node.isHost && node.parentPoolName) {
    lines.push(
      `<div style="font-size:10px;color:#64748b;margin-top:3px;">Пул: ${escapeHtml(node.parentPoolName)}${
        node.hostNote ? ` · ${escapeHtml(node.hostNote)}` : ''
      }</div>`
    );
  } else if (node.group) {
    lines.push(
      `<div style="font-size:10px;color:#64748b;margin-top:3px;">Группа: ${escapeHtml(node.group)}</div>`
    );
  }

  let height = NODE_HEIGHT;
  if (!node.isHost && includeHosts && node.hosts.length > 0) {
    const shown = node.hosts.slice(0, 12);
    const hostLines = shown.map((h) =>
      h.hostname
        ? `${escapeHtml(h.ip)} (${escapeHtml(h.hostname)})`
        : escapeHtml(h.ip)
    );
    if (node.hosts.length > shown.length) {
      hostLines.push(`… ещё ${node.hosts.length - shown.length}`);
    }
    lines.push(
      `<div style="font-size:10px;color:#334155;font-family:monospace;margin-top:6px;border-top:1px solid #cbd5e1;padding-top:4px;">${hostLines.join('<br/>')}</div>`
    );
    height = NODE_HEIGHT + 16 + hostLines.length * 14;
  } else if (!node.isHost && node.hostCount > 0) {
    lines.push(
      `<div style="font-size:10px;color:#64748b;margin-top:3px;">Хостов: ${node.hostCount}</div>`
    );
  }

  return { html: lines.join(''), height };
}

export function generateDrawioXml(
  env: NetEnvironment,
  graph: MapGraph,
  positions: Record<string, NodePosition>,
  options: { includeHosts: boolean }
): string {
  // Shift coordinates so the diagram starts cleanly at >= (40, 40)
  let minX = Infinity;
  let minY = Infinity;
  for (const node of graph.nodes) {
    const pos = positions[node.id];
    if (!pos) continue;
    if (pos.x < minX) minX = pos.x;
    if (pos.y < minY) minY = pos.y;
  }
  const offsetX = Number.isFinite(minX) && minX < 40 ? 40 - minX : 0;
  const offsetY = Number.isFinite(minY) && minY < 40 ? 40 - minY : 0;

  const cellIdByNodeId = new Map<string, string>();
  const usedIds = new Set<string>(['0', '1']);
  for (const node of graph.nodes) {
    const base = `nm-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    let candidate = base;
    let suffix = 2;
    while (usedIds.has(candidate)) {
      candidate = `${base}-${suffix++}`;
    }
    usedIds.add(candidate);
    cellIdByNodeId.set(node.id, candidate);
  }

  const cells: string[] = [];
  cells.push('        <mxCell id="0" />');
  cells.push('        <mxCell id="1" parent="0" />');

  for (const node of graph.nodes) {
    const cellId = cellIdByNodeId.get(node.id)!;
    const pos = positions[node.id] || { x: 40, y: 40 };
    const x = Math.round(pos.x + offsetX);
    const y = Math.round(pos.y + offsetY);
    const { html, height } = buildNodeLabelHtml(node, options.includeHosts);
    const style = NODE_STYLES[node.kind] || NODE_STYLES.internal;

    cells.push(
      `        <mxCell id="${escapeXml(cellId)}" value="${escapeXml(html)}" style="${style}" vertex="1" parent="1">`
    );
    cells.push(
      `          <mxGeometry x="${x}" y="${y}" width="${NODE_WIDTH}" height="${height}" as="geometry" />`
    );
    cells.push('        </mxCell>');
  }

  graph.edges.forEach((edge, idx) => {
    const sourceCellId = cellIdByNodeId.get(edge.sourceId);
    const targetCellId = cellIdByNodeId.get(edge.targetId);
    if (!sourceCellId || !targetCellId) return;

    const edgeStyleMeta = EDGE_COLORS[edge.status];
    const styleParts = [
      'edgeStyle=orthogonalEdgeStyle',
      'rounded=1',
      'orthogonalLoop=1',
      'jettySize=auto',
      'html=1',
      'endArrow=classic',
      'endFill=1',
      `strokeColor=${edgeStyleMeta.stroke}`,
      'strokeWidth=1.5',
      `fontColor=${edgeStyleMeta.font}`,
      'fontSize=10',
      'labelBackgroundColor=#ffffff',
      'labelBorderColor=#e2e8f0',
    ];
    if (edgeStyleMeta.dashed) {
      styleParts.push('dashed=1');
    }

    const edgeId = `nm-edge-${idx + 1}`;
    const label = escapeXml(edge.fullLabel);

    cells.push(
      `        <mxCell id="${edgeId}" value="${label}" style="${styleParts.join(';')};" edge="1" parent="1" source="${escapeXml(sourceCellId)}" target="${escapeXml(targetCellId)}">`
    );
    cells.push('          <mxGeometry relative="1" as="geometry" />');
    cells.push('        </mxCell>');
  });

  const diagramName = escapeXml(env.name || 'NetMatrix');
  const modified = new Date().toISOString();

  return [
    `<mxfile host="NetMatrix" modified="${modified}" agent="NetMatrix" version="1.0" type="device">`,
    `  <diagram id="netmatrix-map" name="${diagramName}">`,
    '    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1600" pageHeight="900" math="0" shadow="0">',
    '      <root>',
    ...cells,
    '      </root>',
    '    </mxGraphModel>',
    '  </diagram>',
    '</mxfile>',
    '',
  ].join('\n');
}
