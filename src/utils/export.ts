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

const activeBlobUrls = new Set<string>();
let unloadCleanupRegistered = false;

function registerBlobCleanup() {
  if (unloadCleanupRegistered || typeof window === 'undefined') return;
  unloadCleanupRegistered = true;
  window.addEventListener('pagehide', () => {
    for (const url of activeBlobUrls) {
      URL.revokeObjectURL(url);
    }
    activeBlobUrls.clear();
  });
}

export function downloadTextFile(filename: string, content: string, mimeType: string): number {
  const bytes = new TextEncoder().encode(content);
  if (bytes.byteLength === 0) {
    throw new Error('Попытка скачать пустой файл (0 байт) заблокирована.');
  }
  registerBlobCleanup();
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  activeBlobUrls.add(url);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();

  // Удаляем ссылку асинхронно и держим Blob URL 10 минут:
  // на Windows при открытом системном диалоге «Сохранить как» (перезапись существующего файла)
  // ранний revokeObjectURL приводит к сохранению пустого файла 0 КБ.
  window.setTimeout(() => {
    a.remove();
  }, 1_000);
  window.setTimeout(() => {
    if (activeBlobUrls.delete(url)) {
      URL.revokeObjectURL(url);
    }
  }, 10 * 60_000);

  return bytes.byteLength;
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
