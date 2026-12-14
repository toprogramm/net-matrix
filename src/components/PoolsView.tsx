import React, { useState } from 'react';
import { Plus, Trash2, Pencil, Copy, Server, Monitor, Globe, Check, X, RefreshCw, Eye, EyeOff } from 'lucide-react';
import { DevicePool, HostItem, PoolKind } from '../types';
import { ConfirmModal } from './ConfirmModal';
import { GroupSelect } from './GroupSelect';

function isValidOctet(n: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= 255;
}

function extractIpv4Prefix(subnet: string): string | null {
  const m = subnet.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/\d{1,2})?$/);
  if (!m) return null;
  const [a, b, c, d] = m.slice(1, 5).map(Number);
  if (!isValidOctet(a) || !isValidOctet(b) || !isValidOctet(c) || !isValidOctet(d)) return null;
  if (a === 0 && b === 0 && c === 0) return null;
  return `${a}.${b}.${c}`;
}

function parseIpv4Host(ip: string): { prefix: string; lastOctet: string } | null {
  const m = ip.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const [a, b, c, d] = m.slice(1, 5).map(Number);
  if (!isValidOctet(a) || !isValidOctet(b) || !isValidOctet(c) || !isValidOctet(d)) return null;
  return { prefix: `${a}.${b}.${c}`, lastOctet: String(d) };
}

function normalizeDomain(raw?: string): string {
  return (raw || '').trim().replace(/^\.+|\.+$/g, '');
}

function applyDomainToHostname(hostname: string | undefined, domain: string): string | undefined {
  const trimmed = (hostname || '').trim();
  if (!trimmed) return hostname;
  const dotIdx = trimmed.indexOf('.');
  const shortName = dotIdx === -1 ? trimmed : trimmed.slice(0, dotIdx);
  if (!shortName) return hostname;
  return `${shortName}.${domain}`;
}

interface PoolsViewProps {
  pools: DevicePool[];
  groups: string[];
  hideHidden: boolean;
  onChange: (pools: DevicePool[]) => void;
  onAddGroup: (groupName: string) => void;
}

const KIND_META: Record<PoolKind, { label: string; badge: string; icon: React.ReactNode }> = {
  internal: {
    label: 'Серверы / Инфра',
    badge: 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/70',
    icon: <Server className="w-3.5 h-3.5" />,
  },
  client: {
    label: 'Клиенты / АРМ',
    badge: 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/70',
    icon: <Monitor className="w-3.5 h-3.5" />,
  },
  external: {
    label: 'Внешний / Интернет',
    badge: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70',
    icon: <Globe className="w-3.5 h-3.5" />,
  },
};

export function PoolsView({ pools, groups, hideHidden, onChange, onAddGroup }: PoolsViewProps) {
  const [editingPool, setEditingPool] = useState<DevicePool | null>(null);
  const [isNewPool, setIsNewPool] = useState(false);
  const [duplicateAfterPoolId, setDuplicateAfterPoolId] = useState<string | null>(null);
  const [hostDrafts, setHostDrafts] = useState<Record<string, { ip: string; hostname: string; note: string }>>({});
  const [editingHost, setEditingHost] = useState<{
    poolId: string;
    hostId: string;
    ip: string;
    hostname: string;
    note: string;
  } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    | { type: 'pool'; pool: DevicePool }
    | { type: 'host'; pool: DevicePool; host: HostItem }
    | null
  >(null);
  const [syncedPoolId, setSyncedPoolId] = useState<string | null>(null);
  const [syncedDomainPoolId, setSyncedDomainPoolId] = useState<string | null>(null);

  const openNewPool = () => {
    setIsNewPool(true);
    setDuplicateAfterPoolId(null);
    setEditingPool({
      id: `pool-${Date.now()}`,
      name: '',
      vlan: '',
      subnet: '',
      domain: '',
      group: '',
      kind: 'internal',
      hidden: false,
      description: '',
      hosts: [],
    });
  };

  const duplicatePool = (pool: DevicePool) => {
    const now = Date.now();
    const clonedHosts: HostItem[] = pool.hosts.map((h, idx) => ({
      ...h,
      id: `h-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    }));
    setIsNewPool(true);
    setDuplicateAfterPoolId(pool.id);
    setEditingPool({
      ...pool,
      id: `pool-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${pool.name} (копия)`,
      hosts: clonedHosts,
    });
  };

  const savePool = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPool || !editingPool.name.trim()) return;
    const normalized: DevicePool = {
      ...editingPool,
      domain: normalizeDomain(editingPool.domain) || undefined,
      group: editingPool.group?.trim() || undefined,
      hidden: Boolean(editingPool.hidden),
    };
    if (isNewPool) {
      if (duplicateAfterPoolId) {
        const idx = pools.findIndex((p) => p.id === duplicateAfterPoolId);
        if (idx !== -1) {
          const next = [...pools];
          next.splice(idx + 1, 0, normalized);
          onChange(next);
        } else {
          onChange([...pools, normalized]);
        }
      } else {
        onChange([...pools, normalized]);
      }
    } else {
      onChange(pools.map((p) => (p.id === normalized.id ? normalized : p)));
    }
    setEditingPool(null);
    setIsNewPool(false);
    setDuplicateAfterPoolId(null);
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    if (pendingDelete.type === 'pool') {
      if (editingHost?.poolId === pendingDelete.pool.id) {
        setEditingHost(null);
      }
      onChange(pools.filter((p) => p.id !== pendingDelete.pool.id));
    } else {
      if (editingHost?.hostId === pendingDelete.host.id) {
        setEditingHost(null);
      }
      onChange(
        pools.map((p) =>
          p.id === pendingDelete.pool.id
            ? { ...p, hosts: p.hosts.filter((h) => h.id !== pendingDelete.host.id) }
            : p
        )
      );
    }
    setPendingDelete(null);
  };

  const addHost = (poolId: string) => {
    const draft = hostDrafts[poolId];
    if (!draft || !draft.ip.trim()) return;
    const newHost: HostItem = {
      id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ip: draft.ip.trim(),
      hostname: draft.hostname.trim() || undefined,
      note: draft.note.trim() || undefined,
    };
    onChange(
      pools.map((p) => (p.id === poolId ? { ...p, hosts: [...p.hosts, newHost] } : p))
    );
    setHostDrafts((prev) => ({ ...prev, [poolId]: { ip: '', hostname: '', note: '' } }));
  };

  const startEditHost = (poolId: string, host: HostItem) => {
    setEditingHost({
      poolId,
      hostId: host.id,
      ip: host.ip,
      hostname: host.hostname || '',
      note: host.note || '',
    });
  };

  const saveEditHost = () => {
    if (!editingHost || !editingHost.ip.trim()) return;
    onChange(
      pools.map((p) =>
        p.id === editingHost.poolId
          ? {
              ...p,
              hosts: p.hosts.map((h) =>
                h.id === editingHost.hostId
                  ? {
                      ...h,
                      ip: editingHost.ip.trim(),
                      hostname: editingHost.hostname.trim() || undefined,
                      note: editingHost.note.trim() || undefined,
                    }
                  : h
              ),
            }
          : p
      )
    );
    setEditingHost(null);
  };

  const syncHostsToSubnet = (pool: DevicePool) => {
    const prefix = extractIpv4Prefix(pool.subnet);
    if (!prefix) return;
    if (editingHost?.poolId === pool.id) {
      setEditingHost(null);
    }
    onChange(
      pools.map((p) =>
        p.id === pool.id
          ? {
              ...p,
              hosts: p.hosts.map((h) => {
                const parsed = parseIpv4Host(h.ip);
                if (!parsed) return h;
                return { ...h, ip: `${prefix}.${parsed.lastOctet}` };
              }),
            }
          : p
      )
    );
    setSyncedPoolId(pool.id);
    window.setTimeout(() => {
      setSyncedPoolId((cur) => (cur === pool.id ? null : cur));
    }, 1800);
  };

  const syncHostsToDomain = (pool: DevicePool) => {
    const domain = normalizeDomain(pool.domain);
    if (!domain) return;
    if (editingHost?.poolId === pool.id) {
      setEditingHost(null);
    }
    onChange(
      pools.map((p) =>
        p.id === pool.id
          ? {
              ...p,
              hosts: p.hosts.map((h) => ({
                ...h,
                hostname: applyDomainToHostname(h.hostname, domain),
              })),
            }
          : p
      )
    );
    setSyncedDomainPoolId(pool.id);
    window.setTimeout(() => {
      setSyncedDomainPoolId((cur) => (cur === pool.id ? null : cur));
    }, 1800);
  };

  const togglePoolHidden = (poolId: string) => {
    onChange(
      pools.map((p) => (p.id === poolId ? { ...p, hidden: !p.hidden } : p))
    );
  };

  const displayedPools = hideHidden ? pools.filter((p) => !p.hidden) : pools;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Пулы устройств и адресное пространство</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Укажите VLAN, подсети и конкретные хосты (IP / hostname) — они автоматически подтянутся в матрицу связности.
          </p>
        </div>
        <button
          onClick={openNewPool}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-500 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Добавить пул
        </button>
      </div>

      {displayedPools.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center text-slate-500 dark:text-slate-400">
          Пока нет ни одного пула. Нажмите «Добавить пул», чтобы задать VLAN и подсети.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {displayedPools.map((pool) => {
            const meta = KIND_META[pool.kind] || KIND_META.internal;
            const draft = hostDrafts[pool.id] || { ip: '', hostname: '', note: '' };
            const subnetPrefix = extractIpv4Prefix(pool.subnet);
            const outdatedHostsCount = subnetPrefix
              ? pool.hosts.filter((h) => {
                  const parsed = parseIpv4Host(h.ip);
                  return parsed !== null && parsed.prefix !== subnetPrefix;
                }).length
              : 0;
            const justSynced = syncedPoolId === pool.id;
            const poolDomain = normalizeDomain(pool.domain);
            const hostsWithHostnameCount = pool.hosts.filter((h) => Boolean(h.hostname?.trim())).length;
            const outdatedDomainCount = poolDomain
              ? pool.hosts.filter((h) => {
                  const next = applyDomainToHostname(h.hostname, poolDomain);
                  return Boolean(h.hostname?.trim()) && next !== h.hostname?.trim();
                }).length
              : 0;
            const justSyncedDomain = syncedDomainPoolId === pool.id;

            return (
              <div
                key={pool.id}
                className={`rounded-xl border shadow-xs flex flex-col justify-between ${
                  pool.hidden
                    ? 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                }`}
              >
                <div className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-slate-900 dark:text-slate-100">{pool.name}</h3>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${meta.badge}`}
                        >
                          {meta.icon}
                          {meta.label}
                        </span>
                        {pool.group && (
                          <span className="inline-flex items-center rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                            {pool.group}
                          </span>
                        )}
                        {pool.hidden && (
                          <span
                            title="Скрытый пул — скрывается вместе со своими связями при нажатии на кнопку с глазом"
                            className="inline-flex items-center gap-1 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300"
                          >
                            <EyeOff className="w-3 h-3" />
                            Скрытый
                          </span>
                        )}
                      </div>
                      {pool.description && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">{pool.description}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => togglePoolHidden(pool.id)}
                        title={
                          pool.hidden
                            ? 'Сделать пул обычным (видимым в режиме показа)'
                            : 'Пометить пул как скрытый (будет скрываться вместе со связями по кнопке с глазом)'
                        }
                        className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                          pool.hidden
                            ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-300/80 dark:hover:bg-slate-700'
                            : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'
                        }`}
                      >
                        {pool.hidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => {
                          setIsNewPool(false);
                          setDuplicateAfterPoolId(null);
                          setEditingPool({ ...pool, hidden: Boolean(pool.hidden) });
                        }}
                        title="Редактировать пул"
                        className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => duplicatePool(pool)}
                        title="Скопировать пул вместе с хостами"
                        className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setPendingDelete({ type: 'pool', pool })}
                        title="Удалить пул"
                        className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-300">
                      VLAN: <span className="ml-1 font-mono font-semibold text-slate-900 dark:text-slate-100">{pool.vlan || '—'}</span>
                    </span>
                    <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-300">
                      Подсеть: <span className="ml-1 font-mono font-semibold text-slate-900 dark:text-slate-100">{pool.subnet || '—'}</span>
                    </span>
                    {poolDomain && (
                      <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-300">
                        Домен: <span className="ml-1 font-mono font-semibold text-slate-900 dark:text-slate-100">{poolDomain}</span>
                      </span>
                    )}
                  </div>

                  {/* Hosts list */}
                  <div className="pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Хосты ({pool.hosts.length})
                      </span>
                      {pool.hosts.length > 0 && (subnetPrefix || poolDomain) && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {subnetPrefix && (
                            <button
                              type="button"
                              onClick={() => syncHostsToSubnet(pool)}
                              disabled={outdatedHostsCount === 0 && !justSynced}
                              title={
                                outdatedHostsCount > 0
                                  ? `Перенести IPv4-хосты в подсеть ${subnetPrefix}.x (последний октет сохранится)`
                                  : `Все IPv4-хосты уже в подсети ${subnetPrefix}.x`
                              }
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-default ${
                                justSynced
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
                                  : outdatedHostsCount > 0
                                  ? 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/60'
                                  : 'border border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 opacity-70'
                              }`}
                            >
                              {justSynced ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  Обновлено
                                </>
                              ) : (
                                <>
                                  <RefreshCw className="w-3 h-3" />
                                  Обновить по подсети
                                </>
                              )}
                            </button>
                          )}
                          {poolDomain && (
                            <button
                              type="button"
                              onClick={() => syncHostsToDomain(pool)}
                              disabled={outdatedDomainCount === 0 && !justSyncedDomain}
                              title={
                                hostsWithHostnameCount === 0
                                  ? 'У хостов не указан hostname'
                                  : outdatedDomainCount > 0
                                  ? `Применить домен .${poolDomain} ко всем хостам с hostname (короткое имя сохранится)`
                                  : `Все хосты с hostname уже в домене ${poolDomain}`
                              }
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-default ${
                                justSyncedDomain
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
                                  : outdatedDomainCount > 0
                                  ? 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/60'
                                  : 'border border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 opacity-70'
                              }`}
                            >
                              {justSyncedDomain ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  Домен обновлён
                                </>
                              ) : (
                                <>
                                  <Globe className="w-3 h-3" />
                                  Обновить домен
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {pool.hosts.length > 0 && (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 mb-2">
                        {pool.hosts.map((host) => {
                          const isEditingThisHost =
                            editingHost?.poolId === pool.id && editingHost?.hostId === host.id;

                          if (isEditingThisHost) {
                            return (
                              <div
                                key={host.id}
                                className="grid grid-cols-12 gap-1.5 px-2 py-1.5 bg-indigo-50/40 dark:bg-indigo-950/20"
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  placeholder="IP или FQDN"
                                  value={editingHost.ip}
                                  onChange={(e) =>
                                    setEditingHost({ ...editingHost, ip: e.target.value })
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      saveEditHost();
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setEditingHost(null);
                                    }
                                  }}
                                  className="col-span-4 rounded-md border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                                />
                                <input
                                  type="text"
                                  placeholder="Hostname (опц.)"
                                  value={editingHost.hostname}
                                  onChange={(e) =>
                                    setEditingHost({ ...editingHost, hostname: e.target.value })
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      saveEditHost();
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setEditingHost(null);
                                    }
                                  }}
                                  className="col-span-3 rounded-md border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                                />
                                <input
                                  type="text"
                                  placeholder="Заметка"
                                  value={editingHost.note}
                                  onChange={(e) =>
                                    setEditingHost({ ...editingHost, note: e.target.value })
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      saveEditHost();
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setEditingHost(null);
                                    }
                                  }}
                                  className="col-span-3 rounded-md border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                                />
                                <div className="col-span-2 flex items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    onClick={saveEditHost}
                                    disabled={!editingHost.ip.trim()}
                                    className="inline-flex items-center justify-center rounded-md bg-emerald-600 p-1 text-white hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
                                    title="Сохранить изменения"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingHost(null)}
                                    className="inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                                    title="Отмена"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          }

                          return (
                            <div
                              key={host.id}
                              onDoubleClick={() => startEditHost(pool.id, host)}
                              className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                                <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{host.ip}</span>
                                {host.hostname && (
                                  <span className="text-slate-600 dark:text-slate-300 truncate">{host.hostname}</span>
                                )}
                                {host.note && (
                                  <span className="text-slate-400 dark:text-slate-500 italic truncate">— {host.note}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => startEditHost(pool.id, host)}
                                  className="rounded p-1 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                                  title="Редактировать хост"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDelete({ type: 'host', pool, host })}
                                  className="rounded p-1 text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                                  title="Удалить хост"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Quick add host */}
                    <div className="grid grid-cols-12 gap-1.5">
                      <input
                        type="text"
                        placeholder="IP или FQDN"
                        value={draft.ip}
                        onChange={(e) =>
                          setHostDrafts((prev) => ({
                            ...prev,
                            [pool.id]: { ...draft, ip: e.target.value },
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addHost(pool.id);
                          }
                        }}
                        className="col-span-4 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        placeholder="Hostname (опц.)"
                        value={draft.hostname}
                        onChange={(e) =>
                          setHostDrafts((prev) => ({
                            ...prev,
                            [pool.id]: { ...draft, hostname: e.target.value },
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addHost(pool.id);
                          }
                        }}
                        className="col-span-4 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        placeholder="Заметка"
                        value={draft.note}
                        onChange={(e) =>
                          setHostDrafts((prev) => ({
                            ...prev,
                            [pool.id]: { ...draft, note: e.target.value },
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addHost(pool.id);
                          }
                        }}
                        className="col-span-3 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => addHost(pool.id)}
                        disabled={!draft.ip.trim()}
                        className="col-span-1 inline-flex items-center justify-center rounded-md bg-slate-800 dark:bg-indigo-600 text-white hover:bg-slate-700 dark:hover:bg-indigo-500 disabled:opacity-40 cursor-pointer"
                        title="Добавить хост"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal for Create / Edit Pool */}
      {editingPool && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <form
            onSubmit={savePool}
            className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {duplicateAfterPoolId
                  ? 'Копирование пула устройств'
                  : isNewPool
                  ? 'Новый пул устройств'
                  : 'Редактировать пул'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditingPool(null);
                  setDuplicateAfterPoolId(null);
                }}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {duplicateAfterPoolId && editingPool.hosts.length > 0 && (
              <div className="rounded-lg border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 px-3 py-2 text-xs text-indigo-800 dark:text-indigo-200">
                Будут скопированы хосты: <span className="font-semibold">{editingPool.hosts.length}</span> шт. После создания можно сразу нажать «Обновить по подсети» или «Обновить домен».
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Название пула *
                </label>
                <input
                  type="text"
                  required
                  value={editingPool.name}
                  onChange={(e) => setEditingPool({ ...editingPool, name: e.target.value })}
                  placeholder="Например: Хосты XenServer"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">VLAN</label>
                  <input
                    type="text"
                    value={editingPool.vlan}
                    onChange={(e) => setEditingPool({ ...editingPool, vlan: e.target.value })}
                    placeholder="VLAN 110"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Подсеть (CIDR)
                  </label>
                  <input
                    type="text"
                    value={editingPool.subnet}
                    onChange={(e) => setEditingPool({ ...editingPool, subnet: e.target.value })}
                    placeholder="10.10.110.0/24"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Домен пула (опционально)
                  </label>
                  <input
                    type="text"
                    value={editingPool.domain || ''}
                    onChange={(e) => setEditingPool({ ...editingPool, domain: e.target.value })}
                    placeholder="Например: corp.local"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Группа пула (опционально)
                  </label>
                  <GroupSelect
                    value={editingPool.group || ''}
                    groups={groups}
                    onChange={(group) => setEditingPool({ ...editingPool, group })}
                    onAddGroup={onAddGroup}
                    placeholder="Например: XenServer / Citrix / AD"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 -mt-1">
                Если указать группу пула, она будет автоматически подставляться при выборе этого пула в правилах.
              </p>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Тип пула</label>
                <select
                  value={editingPool.kind}
                  onChange={(e) =>
                    setEditingPool({ ...editingPool, kind: e.target.value as PoolKind })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="internal">Серверы / Инфраструктура</option>
                  <option value="client">Рабочие станции / Клиенты</option>
                  <option value="external">Внешний / Интернет</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Описание (опционально)
                </label>
                <input
                  type="text"
                  value={editingPool.description || ''}
                  onChange={(e) => setEditingPool({ ...editingPool, description: e.target.value })}
                  placeholder="Краткое пояснение назначения пула"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={Boolean(editingPool.hidden)}
                  onChange={(e) => setEditingPool({ ...editingPool, hidden: e.target.checked })}
                  className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Скрытый пул (скрывать пул и его связи по кнопке с глазом)</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditingPool(null);
                  setDuplicateAfterPoolId(null);
                }}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                Сохранить
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Confirm Delete Modal */}
      {pendingDelete && (
        <ConfirmModal
          title={pendingDelete.type === 'pool' ? 'Удалить пул устройств?' : 'Удалить хост?'}
          message={
            pendingDelete.type === 'pool'
              ? `Вы уверены, что хотите удалить пул «${pendingDelete.pool.name}»? Правила, ссылающиеся на него, потеряют привязку.`
              : `Вы уверены, что хотите удалить хост из пула «${pendingDelete.pool.name}»?`
          }
          detail={
            pendingDelete.type === 'host'
              ? [
                  pendingDelete.host.ip,
                  pendingDelete.host.hostname,
                  pendingDelete.host.note,
                ]
                  .filter(Boolean)
                  .join(' — ')
              : pendingDelete.pool.subnet || pendingDelete.pool.vlan || undefined
          }
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}
