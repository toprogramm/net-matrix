import { useState } from 'react';
import { Check, FileSpreadsheet, Printer, FileJson, Filter, List, Lock } from 'lucide-react';
import { NetEnvironment } from '../types';
import {
  copyToClipboard,
  downloadTextFile,
  generateCsvReport,
  resolveEndpoint,
} from '../utils/export';
import { normalizeEnvironmentForSave } from '../utils/envSchema';
import { TokenList } from './TokenList';

interface ExportViewProps {
  env: NetEnvironment;
  fullEnv: NetEnvironment;
  onSaveEnc: () => void;
}

type ExportScope = 'required' | 'all';

export function ExportView({ env, fullEnv, onSaveEnc }: ExportViewProps) {
  const [scope, setScope] = useState<ExportScope>('required');
  const [copiedJson, setCopiedJson] = useState(false);

  const requiredRules = env.rules.filter((r) => !r.ignored && !r.verified);
  const allRules = env.rules;

  const requiredEnv: NetEnvironment = { ...env, rules: requiredRules };
  const activeEnv: NetEnvironment = scope === 'required' ? requiredEnv : env;

  const safeBaseName = env.name.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-');

  const copyJson = async () => {
    const normalized = normalizeEnvironmentForSave(fullEnv);
    await copyToClipboard(JSON.stringify(normalized, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 2000);
  };

  const downloadRequiredCsv = () => {
    const csv = generateCsvReport(requiredEnv);
    downloadTextFile(`${safeBaseName}-to-open.csv`, csv, 'text/csv;charset=utf-8');
  };

  const downloadFullCsv = () => {
    const csv = generateCsvReport(env);
    downloadTextFile(`${safeBaseName}-full-matrix.csv`, csv, 'text/csv;charset=utf-8');
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs">
        {/* View mode toggle */}
        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/70 p-0.5">
          <button
            type="button"
            onClick={() => setScope('required')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              scope === 'required'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            К открытию ({requiredRules.length})
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              scope === 'all'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            Весь список ({allRules.length})
          </button>
        </div>

        {/* Export actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={downloadRequiredCsv}
            title="Скачать CSV только с правилами к открытию (включая «К исполнению», без проверенных и игнорируемых)"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white shadow-xs hover:bg-emerald-500 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Матрица — Заявка ({requiredRules.length})
          </button>
          <button
            onClick={downloadFullCsv}
            title="Скачать CSV со всеми правилами и их текущими статусами"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            Матрица ({allRules.length})
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
          >
            <Printer className="w-4 h-4 text-slate-600 dark:text-slate-300" />
            PDF
          </button>
          <button
            onClick={() => void copyJson()}
            title="Скопировать полный JSON окружения в буфер обмена (без сохранения открытого файла на диск)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
          >
            {copiedJson ? (
              <Check className="w-4 h-4 text-emerald-500" />
            ) : (
              <FileJson className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            )}
            {copiedJson ? 'JSON скопирован!' : 'Копировать JSON'}
          </button>
          <button
            onClick={onSaveEnc}
            title="Сохранить зашифрованный файл окружения (.enc)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
          >
            <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Сохранить .enc
          </button>
        </div>
      </div>

      {/* Printable Report */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs space-y-6 print:border-none print:shadow-none print:bg-white print:text-slate-900">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 print:text-slate-900">
              {scope === 'required'
                ? `Матрица — Заявка: ${env.name}`
                : `Матрица: ${env.name}`}
            </h2>
            <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300">
              {scope === 'required'
                ? 'Только требуемые (без проверенных и игнора)'
                : 'Все правила'}
            </span>
          </div>
          {env.description && (
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 print:text-slate-600">
              {env.description}
            </p>
          )}
        </div>

        {/* Section 1: Pools */}
        <div className="space-y-2">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            1. Адресное пространство и VLAN
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300">
                  <th className="py-2 px-2.5 font-semibold">Пул</th>
                  <th className="py-2 px-2.5 font-semibold">VLAN</th>
                  <th className="py-2 px-2.5 font-semibold">Подсеть</th>
                  <th className="py-2 px-2.5 font-semibold">Хосты (IP / Hostname)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {env.pools.map((pool) => (
                  <tr
                    key={pool.id}
                    className="transition-colors duration-100 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25 print:hover:bg-transparent"
                  >
                    <td className="py-2 px-2.5 font-medium text-slate-900 dark:text-slate-100">{pool.name}</td>
                    <td className="py-2 px-2.5 font-mono whitespace-nowrap text-slate-700 dark:text-slate-300">{pool.vlan || '—'}</td>
                    <td className="py-2 px-2.5 font-mono whitespace-nowrap text-slate-700 dark:text-slate-300">{pool.subnet || '—'}</td>
                    <td className="py-2 px-2.5 text-slate-600 dark:text-slate-400">
                      {pool.hosts.length > 0 ? (
                        <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          {pool.hosts.map((h, i) => (
                            <span key={h.id} className="whitespace-nowrap">
                              <span className="font-mono">{h.ip}</span>
                              {h.hostname ? ` (${h.hostname})` : ''}
                              {i < pool.hosts.length - 1 ? ',' : ''}
                            </span>
                          ))}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 2: Rules */}
        <div className="space-y-2">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            2. {scope === 'required' ? 'Доступы к открытию' : 'Все сетевые доступы'} ({activeEnv.rules.length})
          </h3>
          {activeEnv.rules.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
              Все актуальные правила уже проверены — к исполнению ничего не осталось.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300">
                    <th className="py-2 px-2 font-semibold text-center w-8">#</th>
                    <th className="py-2 px-2 font-semibold">Группа</th>
                    <th className="py-2 px-2 font-semibold">Откуда (VLAN / Адрес)</th>
                    <th className="py-2 px-2 font-semibold">Куда (VLAN / Адрес)</th>
                    <th className="py-2 px-2 font-semibold">Протокол</th>
                    <th className="py-2 px-2 font-semibold">Порты</th>
                    <th className="py-2 px-2 font-semibold">Назначение</th>
                    <th className="py-2 px-2 font-semibold text-center">Статус</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {activeEnv.rules.map((rule, idx) => {
                    const src = resolveEndpoint(rule.source, env.pools);
                    const dst = resolveEndpoint(rule.destination, env.pools);
                    return (
                      <tr
                        key={rule.id}
                        className="transition-colors duration-100 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25 print:hover:bg-transparent"
                      >
                        <td className="py-2 px-2 text-center font-mono whitespace-nowrap text-slate-400 dark:text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap text-slate-600 dark:text-slate-400">{rule.group || '—'}</td>
                        <td className="py-2 px-2">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{src.title}</div>
                          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono text-slate-600 dark:text-slate-400">
                            {src.vlan !== '—' && (
                              <span className="whitespace-nowrap">[{src.vlan}]</span>
                            )}
                            <TokenList inline value={src.address} />
                          </div>
                        </td>
                        <td className="py-2 px-2">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{dst.title}</div>
                          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono text-slate-600 dark:text-slate-400">
                            {dst.vlan !== '—' && (
                              <span className="whitespace-nowrap">[{dst.vlan}]</span>
                            )}
                            <TokenList inline value={dst.address} />
                          </div>
                        </td>
                        <td className="py-2 px-2 font-semibold whitespace-nowrap text-slate-800 dark:text-indigo-300">{rule.protocol}</td>
                        <td className="py-2 px-2 font-mono text-slate-800 dark:text-slate-200">
                          <TokenList value={rule.ports || '—'} />
                        </td>
                        <td className="py-2 px-2 text-slate-700 dark:text-slate-300">{rule.purpose}</td>
                        <td className="py-2 px-2 text-center whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {rule.ignored
                            ? '⏭️ Игнор'
                            : rule.verified
                            ? '✅ Проверено'
                            : rule.done
                            ? '🟡 К исполнению'
                            : '⬜ Открыть'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
