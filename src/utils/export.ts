import { ConnectivityRule, DevicePool, EndpointRef, NetEnvironment } from '../types';

export function getEffectiveScope(ref: EndpointRef): 'subnet' | 'hosts' | 'custom' {
  if (!ref.poolId) return 'custom';
  if (ref.scope) return ref.scope;
  if (ref.customAddress?.trim()) return 'custom';
  return 'subnet';
}

export function resolveEndpoint(
  ref: EndpointRef,
  pools: DevicePool[]
): {
  title: string;
  vlan: string;
  address: string;
  hostsSummary: string;
  scope: 'subnet' | 'hosts' | 'custom';
  pool?: DevicePool;
} {
  const pool = ref.poolId ? pools.find((p) => p.id === ref.poolId) : undefined;
  const title = pool ? pool.name : ref.customLabel || ref.customAddress || 'Не указано';
  const vlan = pool?.vlan || '—';
  const scope = getEffectiveScope(ref);

  let address = '';
  if (scope === 'custom') {
    address = ref.customAddress?.trim() || '';
  } else if (scope === 'hosts' && pool) {
    address =
      pool.hosts.length > 0
        ? pool.hosts.map((h) => h.ip).join(', ')
        : pool.subnet || 'Нет хостов в пуле';
  } else if (pool) {
    // scope === 'subnet'
    address =
      pool.subnet ||
      (pool.hosts.length > 0 ? pool.hosts.map((h) => h.ip).join(', ') : '');
  }

  const hostsSummary = pool && pool.hosts.length > 0
    ? pool.hosts.map((h) => (h.hostname ? `${h.ip} (${h.hostname})` : h.ip)).join(', ')
    : '';

  return {
    title,
    vlan,
    address: address || '—',
    hostsSummary,
    scope,
    pool,
  };
}

export function generateMarkdownReport(env: NetEnvironment): string {
  const lines: string[] = [];
  lines.push(`# Матрица сетевой связности: ${env.name}`);
  if (env.description) {
    lines.push('', env.description);
  }
  lines.push('', `Обновлено: ${new Date(env.updatedAt).toLocaleString('ru-RU')}`);

  lines.push('', '## 1. Пулы устройств и адресное пространство', '');
  lines.push('| Пул | VLAN | Подсеть | Хосты (IP / Hostname) |');
  lines.push('| --- | --- | --- | --- |');
  for (const pool of env.pools) {
    const hosts =
      pool.hosts.length > 0
        ? pool.hosts
            .map((h) => (h.hostname ? `\`${h.ip}\` (${h.hostname})` : `\`${h.ip}\``))
            .join('<br>')
        : '—';
    lines.push(
      `| ${escapeMd(pool.name)} | ${escapeMd(pool.vlan || '—')} | ${escapeMd(pool.subnet || '—')} | ${hosts} |`
    );
  }

  lines.push('', '## 2. Матрица сетевых доступов', '');
  lines.push('| # | Группа | Откуда (Пул / VLAN / Адрес) | Куда (Пул / VLAN / Адрес) | Протокол | Порты | Назначение | К исполнению | Проверено |');
  lines.push('| :---: | --- | --- | --- | --- | --- | --- | :---: | :---: |');
  env.rules.forEach((rule, idx) => {
    const src = resolveEndpoint(rule.source, env.pools);
    const dst = resolveEndpoint(rule.destination, env.pools);
    const srcText = `${src.title}${src.vlan !== '—' ? ` [${src.vlan}]` : ''} (${src.address})`;
    const dstText = `${dst.title}${dst.vlan !== '—' ? ` [${dst.vlan}]` : ''} (${dst.address})`;
    lines.push(
      `| ${idx + 1} | ${escapeMd(rule.group || '—')} | ${escapeMd(srcText)} | ${escapeMd(dstText)} | ${rule.protocol} | ${escapeMd(rule.ports)} | ${escapeMd(rule.purpose)} | ${rule.ignored ? '⏭️ Игнор' : rule.done ? '✅' : '⬜'} | ${rule.ignored ? '—' : rule.verified ? '✅' : '⬜'} |`
    );
  });

  return lines.join('\n');
}

function escapeMd(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function escapeCsv(value: string): string {
  if (/[",;\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function generateCsvReport(env: NetEnvironment): string {
  const headers = [
    '№',
    'Группа',
    'Источник (Пул)',
    'Источник VLAN',
    'Источник Адрес/Подсеть',
    'Назначение (Пул)',
    'Назначение VLAN',
    'Назначение Адрес/Подсеть',
    'Протокол',
    'Порты',
    'Назначение доступа',
    'К исполнению',
    'Доступ проверен',
    'Комментарий',
  ];

  const rows = env.rules.map((rule: ConnectivityRule, idx: number) => {
    const src = resolveEndpoint(rule.source, env.pools);
    const dst = resolveEndpoint(rule.destination, env.pools);
    return [
      String(idx + 1),
      rule.group || '',
      src.title,
      src.vlan,
      src.address,
      dst.title,
      dst.vlan,
      dst.address,
      rule.protocol,
      rule.ports,
      rule.purpose,
      rule.ignored ? 'Игнор' : rule.done ? 'Да' : 'Нет',
      rule.ignored ? 'Игнор' : rule.verified ? 'Да' : 'Нет',
      rule.comment || '',
    ]
      .map(escapeCsv)
      .join(';');
  });

  // BOM for Excel UTF-8 compatibility
  return '\uFEFF' + [headers.map(escapeCsv).join(';'), ...rows].join('\n');
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Не отзываем Blob URL синхронно: если браузер открывает диалог «Сохранить как»
  // (например, при перезаписи существующего JSON), ранний revoke даёт файл 0 КБ.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // fall through to textarea fallback
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}
