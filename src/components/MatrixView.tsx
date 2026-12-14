import React, { useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  Copy,
  ArrowRight,
  Check,
  X,
  CheckCircle2,
  Circle,
  Terminal,
  Ban,
  Crosshair,
  EyeOff,
} from 'lucide-react';
import { ConnectivityRule, DevicePool, EndpointRef, Protocol } from '../types';
import { getEffectiveScope, resolveEndpoint } from '../utils/export';
import { CheckModal } from './CheckModal';
import { ConfirmModal } from './ConfirmModal';
import { GroupSelect } from './GroupSelect';
import { TokenList } from './TokenList';

interface MatrixViewProps {
  envId: string;
  pools: DevicePool[];
  rules: ConnectivityRule[];
  groups: string[];
  hideHidden: boolean;
  onChange: (rules: ConnectivityRule[]) => void;
  onAddGroup: (groupName: string) => void;
}

type StatusFilter = 'all' | 'active' | 'todo' | 'unverified' | 'ready' | 'ignored';

const PROTOCOLS: Protocol[] = ['TCP', 'UDP', 'TCP+UDP', 'ICMP', 'ANY'];
const ACTIVE_RULE_STORAGE_KEY = 'netmatrix_active_rule_v1';

function loadActiveRuleMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(ACTIVE_RULE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

export function MatrixView({ envId, pools, rules, groups, hideHidden, onChange, onAddGroup }: MatrixViewProps) {
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('all');
  const [poolFilter, setPoolFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [editingRule, setEditingRule] = useState<ConnectivityRule | null>(null);
  const [isNewRule, setIsNewRule] = useState(false);
  const [groupTouchedManually, setGroupTouchedManually] = useState(false);
  const [checkingRule, setCheckingRule] = useState<ConnectivityRule | null>(null);
  const [deletingRule, setDeletingRule] = useState<ConnectivityRule | null>(null);
  const [activeRuleMap, setActiveRuleMap] = useState<Record<string, string>>(loadActiveRuleMap);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  const activeRuleId = activeRuleMap[envId] || null;

  const setActiveRuleId = (ruleId: string | null) => {
    setActiveRuleMap((prev) => {
      const next = { ...prev };
      if (ruleId) {
        next[envId] = ruleId;
      } else {
        delete next[envId];
      }
      try {
        localStorage.setItem(ACTIVE_RULE_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleRowClick = (e: React.MouseEvent<HTMLTableRowElement>, ruleId: string) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea')) return;
    if (window.getSelection()?.toString().trim()) return;
    setActiveRuleId(activeRuleId === ruleId ? null : ruleId);
  };

  const scrollToActiveRule = () => {
    if (!activeRuleId) return;
    const row = rowRefs.current[activeRuleId];
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const hiddenPoolIds = useMemo(
    () => new Set(pools.filter((p) => Boolean(p.hidden)).map((p) => p.id)),
    [pools]
  );

  const visiblePools = useMemo(
    () => (hideHidden ? pools.filter((p) => !p.hidden) : pools),
    [pools, hideHidden]
  );

  const visibleRules = useMemo(() => {
    if (!hideHidden) return rules;
    return rules.filter(
      (rule) =>
        !(rule.source.poolId && hiddenPoolIds.has(rule.source.poolId)) &&
        !(rule.destination.poolId && hiddenPoolIds.has(rule.destination.poolId))
    );
  }, [rules, hiddenPoolIds, hideHidden]);

  const effectivePoolFilter =
    hideHidden && poolFilter !== 'all' && hiddenPoolIds.has(poolFilter)
      ? 'all'
      : poolFilter;

  const effectiveGroupFilter =
    groupFilter !== 'all' && !groups.includes(groupFilter) ? 'all' : groupFilter;

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleRules.filter((rule) => {
      if (effectiveGroupFilter !== 'all' && rule.group !== effectiveGroupFilter) return false;
      if (
        effectivePoolFilter !== 'all' &&
        rule.source.poolId !== effectivePoolFilter &&
        rule.destination.poolId !== effectivePoolFilter
      ) {
        return false;
      }
      if (statusFilter === 'active' && rule.ignored) return false;
      if (statusFilter === 'todo' && (!rule.done || rule.verified || rule.ignored)) return false;
      if (statusFilter === 'unverified' && (rule.verified || rule.ignored)) return false;
      if (statusFilter === 'ready' && (!rule.verified || rule.ignored)) return false;
      if (statusFilter === 'ignored' && !rule.ignored) return false;

      if (q) {
        const src = resolveEndpoint(rule.source, pools);
        const dst = resolveEndpoint(rule.destination, pools);
        const haystack = [
          rule.group,
          src.title,
          src.vlan,
          src.address,
          dst.title,
          dst.vlan,
          dst.address,
          rule.protocol,
          rule.ports,
          rule.purpose,
          rule.comment || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [visibleRules, pools, search, effectiveGroupFilter, effectivePoolFilter, statusFilter]);

  const toggleField = (id: string, field: 'done' | 'verified' | 'ignored') => {
    const target = rules.find((r) => r.id === id);
    if (target && activeRuleId === id) {
      if ((field === 'verified' && !target.verified) || (field === 'ignored' && !target.ignored)) {
        setActiveRuleId(null);
      }
    }
    onChange(
      rules.map((r) => {
        if (r.id !== id) return r;
        const nextVal = !r[field];
        if (field === 'ignored') {
          return { ...r, ignored: nextVal };
        }
        return { ...r, [field]: nextVal, ignored: nextVal ? false : r.ignored };
      })
    );
  };

  const openNewRule = () => {
    setIsNewRule(true);
    setGroupTouchedManually(false);
    const poolChoices = visiblePools.length > 0 ? visiblePools : pools;
    const defaultSrcPool = poolChoices[0];
    const defaultDstPool = poolChoices[1] || poolChoices[0];
    const autoGroup = defaultSrcPool?.group || defaultDstPool?.group || '';
    setEditingRule({
      id: `r-${Date.now()}`,
      group: autoGroup,
      source: { poolId: defaultSrcPool?.id },
      destination: { poolId: defaultDstPool?.id },
      protocol: 'TCP',
      ports: '443',
      purpose: '',
      done: false,
      verified: false,
      comment: '',
    });
  };

  const updateEndpointInRule = (
    side: 'source' | 'destination',
    nextEndpoint: EndpointRef
  ) => {
    if (!editingRule) return;
    const prevPoolId = editingRule[side].poolId;
    const nextPoolId = nextEndpoint.poolId;
    let nextGroup = editingRule.group;

    if (nextPoolId && nextPoolId !== prevPoolId && (!groupTouchedManually || !editingRule.group.trim())) {
      const pickedPool = pools.find((p) => p.id === nextPoolId);
      if (pickedPool?.group) {
        nextGroup = pickedPool.group;
      }
    }

    setEditingRule({
      ...editingRule,
      [side]: nextEndpoint,
      group: nextGroup,
    });
  };

  const saveRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRule) return;
    if (isNewRule) {
      onChange([...rules, editingRule]);
    } else {
      onChange(rules.map((r) => (r.id === editingRule.id ? editingRule : r)));
    }
    setEditingRule(null);
    setIsNewRule(false);
  };

  const duplicateRule = (rule: ConnectivityRule) => {
    const copy: ConnectivityRule = {
      ...rule,
      id: `r-${Date.now()}`,
      source: { ...rule.source },
      destination: { ...rule.destination },
      done: false,
      verified: false,
    };
    const idx = rules.findIndex((r) => r.id === rule.id);
    const next = [...rules];
    next.splice(idx + 1, 0, copy);
    onChange(next);
  };

  const confirmDeleteRule = () => {
    if (!deletingRule) return;
    if (deletingRule.id === activeRuleId) {
      setActiveRuleId(null);
    }
    onChange(rules.filter((r) => r.id !== deletingRule.id));
    setDeletingRule(null);
  };

  const activeRule = useMemo(
    () => (activeRuleId ? visibleRules.find((r) => r.id === activeRuleId) || null : null),
    [visibleRules, activeRuleId]
  );
  const activeRuleFilteredIdx = activeRule
    ? filteredRules.findIndex((r) => r.id === activeRule.id)
    : -1;
  const activeRuleFullIdx = activeRule ? visibleRules.indexOf(activeRule) : -1;

  return (
    <div className="space-y-4">
      {/* Filters & actions */}
      <div className="flex flex-wrap items-center gap-2.5 bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по пулам, VLAN, IP, портам, описанию..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 pl-9 pr-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <select
          value={effectiveGroupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm text-slate-700 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
        >
          <option value="all">Все группы</option>
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>

        <select
          value={effectivePoolFilter}
          onChange={(e) => setPoolFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm text-slate-700 dark:text-slate-200 max-w-[200px] focus:border-indigo-500 focus:outline-none"
        >
          <option value="all">Все пулы</option>
          {visiblePools.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm text-slate-700 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
        >
          <option value="all">Любой статус</option>
          <option value="active">Только актуальные (без игнора)</option>
          <option value="todo">К исполнению</option>
          <option value="unverified">Не проверено</option>
          <option value="ready">Доступ есть (проверено)</option>
          <option value="ignored">Игнор (не требуется)</option>
        </select>

        <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap px-1">
          {filteredRules.length === visibleRules.length
            ? `Всего: ${visibleRules.length}`
            : `Показано: ${filteredRules.length} из ${visibleRules.length}`}
        </span>

        <button
          onClick={openNewRule}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-sm font-medium text-white shadow-xs hover:bg-indigo-500 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Новое правило
        </button>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <th className="py-2.5 px-2.5 text-center w-10 whitespace-nowrap">#</th>
              <th className="py-2.5 px-3 min-w-[230px]">Источник (Откуда)</th>
              <th className="py-2.5 px-1 w-6"></th>
              <th className="py-2.5 px-3 min-w-[230px]">Назначение (Куда)</th>
              <th className="py-2.5 px-3 min-w-[190px]">Протокол / Порты</th>
              <th className="py-2.5 px-3 min-w-[260px]">Назначение / Комментарий</th>
              <th className="py-2.5 px-2 text-center w-28 whitespace-nowrap">К исполнению</th>
              <th className="py-2.5 px-2 text-center w-24 whitespace-nowrap">Доступ есть</th>
              <th className="py-2.5 px-2 text-center w-20 whitespace-nowrap">Игнор</th>
              <th className="py-2.5 px-2 w-36 whitespace-nowrap"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
            {filteredRules.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-10 text-center text-slate-400 dark:text-slate-500">
                  Правил по текущему фильтру не найдено.
                </td>
              </tr>
            ) : (
              filteredRules.map((rule, idx) => {
                const fullIndex = visibleRules.indexOf(rule) + 1;
                const src = resolveEndpoint(rule.source, pools);
                const dst = resolveEndpoint(rule.destination, pools);
                const isSrcHidden = Boolean(rule.source.poolId && hiddenPoolIds.has(rule.source.poolId));
                const isDstHidden = Boolean(rule.destination.poolId && hiddenPoolIds.has(rule.destination.poolId));
                const isActive = activeRuleId === rule.id;
                const rowBg = isActive
                  ? 'bg-sky-100/90 dark:bg-sky-500/20 hover:bg-sky-200/80 dark:hover:bg-sky-500/30 border-l-4 border-l-sky-500 dark:border-l-sky-400 shadow-[inset_0_1px_0_0_rgba(14,165,233,0.45),inset_0_-1px_0_0_rgba(14,165,233,0.45)] dark:shadow-[inset_0_1px_0_0_rgba(56,189,248,0.5),inset_0_-1px_0_0_rgba(56,189,248,0.5)]'
                  : rule.ignored
                  ? 'bg-rose-50/50 dark:bg-rose-950/20 hover:bg-rose-200/80 dark:hover:bg-rose-500/30 border-l-4 border-l-rose-500/80'
                  : rule.verified
                  ? 'bg-emerald-50/45 dark:bg-emerald-950/25 hover:bg-emerald-200/80 dark:hover:bg-emerald-500/30'
                  : rule.done
                  ? 'bg-amber-50/40 dark:bg-amber-950/20 hover:bg-amber-200/80 dark:hover:bg-amber-500/30'
                  : 'hover:bg-indigo-100/90 dark:hover:bg-indigo-500/25';
                const cellHover = 'transition-colors duration-100 hover:bg-indigo-200/45 dark:hover:bg-white/10';

                return (
                  <tr
                    key={rule.id}
                    ref={(el) => {
                      rowRefs.current[rule.id] = el;
                    }}
                    onClick={(e) => handleRowClick(e, rule.id)}
                    className={`transition-colors duration-100 cursor-pointer ${rowBg}`}
                  >
                    <td
                      className={`py-2.5 px-2.5 align-top text-center font-mono text-xs select-none whitespace-nowrap ${
                        isActive
                          ? 'font-bold text-sky-700 dark:text-sky-300'
                          : 'text-slate-400 dark:text-slate-500'
                      } ${cellHover}`}
                      title={
                        isActive
                          ? 'Текущее проверяемое правило (кликните по строке, чтобы снять выделение)'
                          : filteredRules.length !== visibleRules.length
                          ? `Позиция в общем списке: #${fullIndex} из ${visibleRules.length} (кликните по строке, чтобы выделить)`
                          : `Правило #${idx + 1} (кликните по строке, чтобы выделить)`
                      }
                    >
                      <div className="inline-flex flex-col items-center gap-1">
                        <span>{idx + 1}</span>
                        {isActive && (
                          <span
                            className="w-2 h-2 rounded-full bg-sky-500 dark:bg-sky-400 shadow-[0_0_8px_rgba(14,165,233,0.9)]"
                            aria-label="Проверяется сейчас"
                          />
                        )}
                      </div>
                    </td>
                    <td className={`py-2.5 px-3 align-top ${cellHover}`}>
                      <div
                        className={`font-medium leading-snug flex items-center gap-1.5 ${
                          rule.ignored
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        <span>{src.title}</span>
                        {isSrcHidden && (
                          <span
                            title="Скрытый пул — правило скроется при нажатии на кнопку с глазом"
                            className="inline-flex shrink-0 text-slate-400 dark:text-slate-500"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                        {src.vlan !== '—' && (
                          <span className="shrink-0 whitespace-nowrap rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-slate-600 dark:text-slate-300">
                            {src.vlan}
                          </span>
                        )}
                        <TokenList
                          inline
                          value={src.address}
                          className={`font-mono ${
                            rule.ignored
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        />
                      </div>
                    </td>

                    <td className="py-3 px-1 align-top text-slate-300 dark:text-slate-600">
                      <ArrowRight className="w-4 h-4" />
                    </td>

                    <td className={`py-2.5 px-3 align-top ${cellHover}`}>
                      <div
                        className={`font-medium leading-snug flex items-center gap-1.5 ${
                          rule.ignored
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        <span>{dst.title}</span>
                        {isDstHidden && (
                          <span
                            title="Скрытый пул — правило скроется при нажатии на кнопку с глазом"
                            className="inline-flex shrink-0 text-slate-400 dark:text-slate-500"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                        {dst.vlan !== '—' && (
                          <span className="shrink-0 whitespace-nowrap rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-slate-600 dark:text-slate-300">
                            {dst.vlan}
                          </span>
                        )}
                        <TokenList
                          inline
                          value={dst.address}
                          className={`font-mono ${
                            rule.ignored
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        />
                      </div>
                    </td>

                    <td className={`py-2.5 px-3 align-top ${cellHover}`}>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        <span
                          className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold ${
                            rule.ignored
                              ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 line-through'
                              : 'bg-indigo-50 dark:bg-indigo-950/70 border border-transparent dark:border-indigo-800/60 text-indigo-700 dark:text-indigo-300'
                          }`}
                        >
                          {rule.protocol}
                        </span>
                        <TokenList
                          inline
                          value={rule.ports || '—'}
                          className={`font-mono text-xs ${
                            rule.ignored
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        />
                      </div>
                      {rule.group && (
                        <div className="mt-1">
                          <span className="inline-block whitespace-nowrap rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                            {rule.group}
                          </span>
                        </div>
                      )}
                    </td>

                    <td className={`py-2.5 px-3 align-top max-w-md ${cellHover}`}>
                      {rule.ignored && (
                        <div className="mb-1">
                          <span className="inline-flex items-center gap-1 rounded-md border border-rose-300 dark:border-rose-700/80 bg-rose-100 dark:bg-rose-950/90 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                            <Ban className="w-3 h-3" />
                            Игнор — не требуется
                          </span>
                        </div>
                      )}
                      <div
                        className={`text-xs leading-relaxed ${
                          rule.ignored
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {rule.purpose}
                      </div>
                      {rule.comment && (
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 italic">
                          {rule.comment}
                        </div>
                      )}
                    </td>

                    <td className={`py-2.5 px-2 align-top text-center ${cellHover}`}>
                      <button
                        type="button"
                        onClick={() => toggleField(rule.id, 'done')}
                        title="Передано к исполнению"
                        className={`inline-flex items-center justify-center rounded-lg p-1.5 transition-colors cursor-pointer ${
                          rule.done
                            ? 'text-amber-600 dark:text-amber-400 bg-amber-100/70 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                            : 'text-slate-300 dark:text-slate-600 hover:text-slate-500 dark:hover:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {rule.done ? (
                          <CheckCircle2 className="w-5 h-5" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>
                    </td>

                    <td className={`py-2.5 px-2 align-top text-center ${cellHover}`}>
                      <button
                        type="button"
                        onClick={() => toggleField(rule.id, 'verified')}
                        title="Отметить: сетевой доступ проверен и работает"
                        className={`inline-flex items-center justify-center rounded-lg p-1.5 transition-colors cursor-pointer ${
                          rule.verified && !rule.ignored
                            ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-100/80 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                            : 'text-slate-300 dark:text-slate-600 hover:text-slate-500 dark:hover:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {rule.verified && !rule.ignored ? (
                          <CheckCircle2 className="w-5 h-5" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>
                    </td>

                    <td className={`py-2.5 px-2 align-top text-center ${cellHover}`}>
                      <button
                        type="button"
                        onClick={() => toggleField(rule.id, 'ignored')}
                        title={
                          rule.ignored
                            ? 'Вернуть правило в работу'
                            : 'Игнорировать правило (не требуется, не попадает в выгрузку и прогресс)'
                        }
                        className={`inline-flex items-center justify-center rounded-lg p-1.5 transition-colors cursor-pointer ${
                          rule.ignored
                            ? 'text-white bg-rose-600 hover:bg-rose-500 shadow-xs'
                            : 'text-slate-300 dark:text-slate-600 hover:text-rose-500 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50'
                        }`}
                      >
                        <Ban className="w-4 h-4" />
                      </button>
                    </td>

                    <td className={`py-2.5 px-2 align-top text-right whitespace-nowrap ${cellHover}`}>
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => {
                            setActiveRuleId(rule.id);
                            setCheckingRule(rule);
                          }}
                          title="Проверить доступ (tnc / nc / telnet / curl)"
                          className="rounded-md p-1.5 bg-indigo-100 text-indigo-700 ring-1 ring-indigo-300/80 hover:bg-indigo-600 hover:text-white dark:bg-indigo-500/25 dark:text-indigo-200 dark:ring-indigo-400/50 dark:hover:bg-indigo-500 dark:hover:text-white transition-colors cursor-pointer"
                        >
                          <Terminal className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => {
                            setIsNewRule(false);
                            setGroupTouchedManually(Boolean(rule.group?.trim()));
                            setEditingRule({
                              ...rule,
                              source: { ...rule.source },
                              destination: { ...rule.destination },
                            });
                          }}
                          title="Редактировать"
                          className="rounded-md p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-200/80 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-100 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => duplicateRule(rule)}
                          title="Дублировать"
                          className="rounded-md p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-200/80 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-100 transition-colors cursor-pointer"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => setDeletingRule(rule)}
                          title="Удалить"
                          className="rounded-md p-1.5 text-slate-500 dark:text-slate-400 hover:bg-rose-100 dark:hover:bg-rose-950/70 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Check Connectivity Modal */}
      {checkingRule && (
        <CheckModal
          rule={checkingRule}
          pools={pools}
          onClose={() => setCheckingRule(null)}
          onMarkVerified={(ruleId) => {
            if (activeRuleId === ruleId) {
              setActiveRuleId(null);
            }
            onChange(
              rules.map((r) => (r.id === ruleId ? { ...r, verified: true, ignored: false } : r))
            );
          }}
        />
      )}

      {/* Floating active rule indicator */}
      {activeRule && (() => {
        const src = resolveEndpoint(activeRule.source, pools);
        const dst = resolveEndpoint(activeRule.destination, pools);
        const displayNum = activeRuleFilteredIdx >= 0 ? activeRuleFilteredIdx + 1 : activeRuleFullIdx + 1;
        const isHiddenByFilter = activeRuleFilteredIdx < 0;
        return (
          <div className="no-print fixed bottom-4 left-1/2 -translate-x-1/2 z-40 max-w-[95vw]">
            <div className="flex items-center gap-2 rounded-full border border-sky-400/70 dark:border-sky-400/50 bg-white/95 dark:bg-slate-900/95 px-3 py-1.5 shadow-lg backdrop-blur text-xs">
              <button
                type="button"
                onClick={scrollToActiveRule}
                disabled={isHiddenByFilter}
                title={
                  isHiddenByFilter
                    ? 'Выделенное правило скрыто текущим фильтром'
                    : 'Прокрутить к проверяемому правилу'
                }
                className={`inline-flex items-center gap-2 min-w-0 text-left ${
                  isHiddenByFilter
                    ? 'opacity-70 cursor-default'
                    : 'hover:text-sky-600 dark:hover:text-sky-300 cursor-pointer'
                }`}
              >
                <span className="inline-flex items-center gap-1 shrink-0 rounded-full bg-sky-100 dark:bg-sky-500/25 px-2 py-0.5 font-mono font-semibold text-sky-700 dark:text-sky-300">
                  <Crosshair className="w-3.5 h-3.5" />
                  #{displayNum}
                </span>
                <span className="truncate max-w-[260px] sm:max-w-[420px] font-medium text-slate-800 dark:text-slate-100">
                  {src.title} → {dst.title}
                </span>
                {activeRule.ports && (
                  <span className="hidden sm:inline shrink-0 font-mono text-slate-500 dark:text-slate-400">
                    {activeRule.protocol} {activeRule.ports}
                  </span>
                )}
                {isHiddenByFilter && (
                  <span className="shrink-0 text-[11px] text-amber-600 dark:text-amber-400">
                    (скрыто фильтром)
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setCheckingRule(activeRule)}
                title="Открыть команды проверки"
                className="shrink-0 rounded-full p-1 bg-indigo-100 text-indigo-700 hover:bg-indigo-600 hover:text-white dark:bg-indigo-500/25 dark:text-indigo-200 dark:hover:bg-indigo-500 dark:hover:text-white transition-colors cursor-pointer"
              >
                <Terminal className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveRuleId(null)}
                title="Снять выделение"
                className="shrink-0 rounded-full p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Modal for Create / Edit Rule */}
      {editingRule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
          <form
            onSubmit={saveRule}
            className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4 my-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {isNewRule ? 'Новое правило сетевой связности' : 'Редактировать правило'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRule(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <EndpointEditor
                label="Откуда (Источник)"
                value={editingRule.source}
                pools={visiblePools}
                allPools={pools}
                onChange={(source) => updateEndpointInRule('source', source)}
              />
              <EndpointEditor
                label="Куда (Назначение)"
                value={editingRule.destination}
                pools={visiblePools}
                allPools={pools}
                onChange={(destination) => updateEndpointInRule('destination', destination)}
              />
            </div>

            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-4 sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Протокол</label>
                <select
                  value={editingRule.protocol}
                  onChange={(e) =>
                    setEditingRule({ ...editingRule, protocol: e.target.value as Protocol })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  {PROTOCOLS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-8 sm:col-span-5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Порты</label>
                <input
                  type="text"
                  value={editingRule.ports}
                  onChange={(e) => setEditingRule({ ...editingRule, ports: e.target.value })}
                  placeholder="443 или 80, 443 или 16500-16509"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="col-span-12 sm:col-span-4">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Группа</label>
                <GroupSelect
                  value={editingRule.group}
                  groups={groups}
                  onChange={(group) => {
                    setGroupTouchedManually(Boolean(group.trim()));
                    setEditingRule({ ...editingRule, group });
                  }}
                  onAddGroup={onAddGroup}
                  placeholder="XenServer / Citrix / AD"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Назначение доступа
              </label>
              <input
                type="text"
                value={editingRule.purpose}
                onChange={(e) => setEditingRule({ ...editingRule, purpose: e.target.value })}
                placeholder="Например: HDX (ICA), регистрация VDA, управление по HTTPS"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Комментарий / номер заявки (опционально)
              </label>
              <input
                type="text"
                value={editingRule.comment || ''}
                onChange={(e) => setEditingRule({ ...editingRule, comment: e.target.value })}
                placeholder="Например: Заявка NET-1042, проверено Test-NetConnection"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-1">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingRule.done}
                  onChange={(e) => setEditingRule({ ...editingRule, done: e.target.checked })}
                  className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
                />
                К исполнению
              </label>
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingRule.verified}
                  onChange={(e) =>
                    setEditingRule({
                      ...editingRule,
                      verified: e.target.checked,
                      ignored: e.target.checked ? false : editingRule.ignored,
                    })
                  }
                  className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
                />
                Доступ проверен (есть связь)
              </label>
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editingRule.ignored)}
                  onChange={(e) =>
                    setEditingRule({ ...editingRule, ignored: e.target.checked })
                  }
                  className="rounded border-slate-300 dark:border-slate-600 text-slate-600 focus:ring-slate-500"
                />
                Игнорировать (не требуется)
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingRule(null)}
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
      {/* Confirm Delete Rule Modal */}
      {deletingRule && (() => {
        const src = resolveEndpoint(deletingRule.source, pools);
        const dst = resolveEndpoint(deletingRule.destination, pools);
        const detailParts = [
          `${src.title} → ${dst.title}`,
          `${deletingRule.protocol}${deletingRule.ports ? ` ${deletingRule.ports}` : ''}`,
          deletingRule.purpose,
        ].filter(Boolean);
        return (
          <ConfirmModal
            title="Удалить правило связности?"
            message="Вы уверены, что хотите удалить это правило из матрицы?"
            detail={detailParts.join(' · ')}
            onConfirm={confirmDeleteRule}
            onCancel={() => setDeletingRule(null)}
          />
        );
      })()}
    </div>
  );
}

function EndpointEditor({
  label,
  value,
  pools,
  allPools,
  onChange,
}: {
  label: string;
  value: EndpointRef;
  pools: DevicePool[];
  allPools: DevicePool[];
  onChange: (next: EndpointRef) => void;
}) {
  const selectedPool = allPools.find((p) => p.id === value.poolId);
  const selectablePools =
    selectedPool && !pools.some((p) => p.id === selectedPool.id)
      ? [selectedPool, ...pools]
      : pools;
  const scope = getEffectiveScope(value);

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3 space-y-2.5">
      <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">{label}</div>

      <div>
        <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Пул устройств</label>
        <select
          value={value.poolId || ''}
          onChange={(e) => {
            const nextPoolId = e.target.value || undefined;
            onChange({
              ...value,
              poolId: nextPoolId,
              scope: nextPoolId ? 'subnet' : 'custom',
              customAddress: '',
            });
          }}
          className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
        >
          <option value="">— Без пула (произвольный адрес) —</option>
          {selectablePools.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} {p.vlan ? `(${p.vlan})` : ''}
            </option>
          ))}
        </select>
      </div>

      {selectedPool && (
        <div className="space-y-1.5 rounded-md border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/80 p-2">
          <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={scope === 'subnet'}
              onChange={(e) =>
                onChange({
                  ...value,
                  scope: e.target.checked ? 'subnet' : 'custom',
                  customAddress: e.target.checked ? '' : value.customAddress,
                })
              }
              className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="leading-snug">
              <span className="font-medium">Весь пул</span>
              <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Подсеть: {selectedPool.subnet || 'не указана'}
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={scope === 'hosts'}
              onChange={(e) =>
                onChange({
                  ...value,
                  scope: e.target.checked ? 'hosts' : 'subnet',
                  customAddress: '',
                })
              }
              className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="leading-snug">
              <span className="font-medium">Все машины пула (конкретные IP)</span>
              <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {selectedPool.hosts.length > 0 ? (
                  <TokenList value={selectedPool.hosts.map((h) => h.ip).join(', ')} />
                ) : (
                  'В пуле пока нет хостов'
                )}
              </span>
            </span>
          </label>
        </div>
      )}

      {!value.poolId && (
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Название (подпись)</label>
          <input
            type="text"
            value={value.customLabel || ''}
            onChange={(e) => onChange({ ...value, customLabel: e.target.value })}
            placeholder="Например: Внешний NTP / Proxy"
            className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      )}

      <div>
        <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
          {selectedPool
            ? 'Или укажите конкретный IP / адрес вручную'
            : 'IP / подсеть / FQDN'}
        </label>
        <input
          type="text"
          value={scope === 'custom' ? value.customAddress || '' : ''}
          onChange={(e) => {
            const addr = e.target.value;
            onChange({
              ...value,
              scope: addr.trim() ? 'custom' : selectedPool ? 'subnet' : 'custom',
              customAddress: addr,
            });
          }}
          placeholder={selectedPool?.subnet || '10.10.120.10 или domain.com'}
          className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
        />
      </div>

      {selectedPool && selectedPool.hosts.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {selectedPool.hosts.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() =>
                onChange({
                  ...value,
                  scope: 'custom',
                  customAddress: h.ip,
                })
              }
              className={`rounded px-1.5 py-0.5 text-[11px] font-mono cursor-pointer ${
                scope === 'custom' && value.customAddress === h.ip
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title={h.hostname || h.note || h.ip}
            >
              {h.ip}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
