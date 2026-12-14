import { useEffect, useState } from 'react';
import { X, Copy, Check, Terminal, CheckCircle2, AlertTriangle, Radio } from 'lucide-react';
import { ConnectivityRule, DevicePool } from '../types';
import {
  buildCheckCommand,
  buildPsListenerScript,
  CheckOS,
  CheckTool,
  extractTargets,
} from '../utils/checkCommands';
import { copyToClipboard, resolveEndpoint } from '../utils/export';
import { TokenList } from './TokenList';

interface CheckModalProps {
  rule: ConnectivityRule;
  pools: DevicePool[];
  onClose: () => void;
  onMarkVerified: (ruleId: string) => void;
}

type ModalMode = 'client' | 'listener';

const TOOL_KEY = 'netmatrix_check_tool_v1';
const OS_KEY = 'netmatrix_check_os_v1';
const LISTENER_TIMEOUT_KEY = 'netmatrix_listener_timeout_v1';
const TIMEOUT_PRESETS = [5, 15, 30, 60];

const TOOLS: { id: CheckTool; label: string; linuxHint: string; winHint: string }[] = [
  { id: 'tnc', label: 'tnc', linuxHint: 'PowerShell', winHint: 'PowerShell (TCP)' },
  { id: 'ps-udp', label: 'PS UDP', linuxHint: 'PowerShell', winHint: 'UdpClient (UDP)' },
  { id: 'nc', label: 'nc', linuxHint: 'netcat (рек.)', winHint: 'WSL / Git Bash' },
  { id: 'curl', label: 'curl', linuxHint: 'bash + curl', winHint: 'PowerShell curl.exe' },
  { id: 'telnet', label: 'telnet', linuxHint: 'timeout + telnet', winHint: 'по одной строке' },
];

function loadInitialOS(): CheckOS {
  try {
    const saved = localStorage.getItem(OS_KEY);
    if (saved === 'linux' || saved === 'windows') return saved;
  } catch {
    // ignore
  }
  return 'windows';
}

function loadInitialTool(): CheckTool {
  try {
    const saved = localStorage.getItem(TOOL_KEY);
    if (
      saved === 'tnc' ||
      saved === 'ps-udp' ||
      saved === 'nc' ||
      saved === 'telnet' ||
      saved === 'curl'
    ) {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'tnc';
}

function loadInitialListenerTimeout(): number {
  try {
    const saved = Number(localStorage.getItem(LISTENER_TIMEOUT_KEY));
    if (Number.isFinite(saved) && saved >= 1 && saved <= 1440) return Math.round(saved);
  } catch {
    // ignore
  }
  return 15;
}

export function CheckModal({ rule, pools, onClose, onMarkVerified }: CheckModalProps) {
  const [mode, setMode] = useState<ModalMode>('client');
  const [os, setOs] = useState<CheckOS>(loadInitialOS);
  const [tool, setTool] = useState<CheckTool>(loadInitialTool);
  const initialTargets = extractTargets(rule, pools);
  const [targetInput, setTargetInput] = useState(initialTargets.join(', '));
  const [portsInput, setPortsInput] = useState(rule.ports || '443');
  const [listenerTimeout, setListenerTimeout] = useState<number>(loadInitialListenerTimeout);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const src = resolveEndpoint(rule.source, pools);
  const dst = resolveEndpoint(rule.destination, pools);

  useEffect(() => {
    try {
      localStorage.setItem(LISTENER_TIMEOUT_KEY, String(listenerTimeout));
    } catch {
      // ignore
    }
  }, [listenerTimeout]);

  useEffect(() => {
    try {
      localStorage.setItem(OS_KEY, os);
    } catch {
      // ignore
    }
  }, [os]);

  useEffect(() => {
    try {
      localStorage.setItem(TOOL_KEY, tool);
    } catch {
      // ignore
    }
  }, [tool]);

  const parsedTargets = targetInput
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const { batchCommand, individualCommands, note } = buildCheckCommand(
    os,
    tool,
    parsedTargets,
    portsInput,
    rule.protocol
  );

  const listener = buildPsListenerScript(portsInput, listenerTimeout, rule.protocol);

  const copyText = async (text: string, key: string) => {
    await copyToClipboard(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleOsChange = (nextOs: CheckOS) => {
    setOs(nextOs);
    if (nextOs === 'linux' && (tool === 'tnc' || tool === 'ps-udp')) {
      setTool('nc');
    } else if (nextOs === 'windows' && tool === 'nc') {
      setTool('tnc');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4 my-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200 ring-1 ring-indigo-300/70 dark:ring-indigo-400/40">
              <Terminal className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Проверка доступности соединения
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode switcher: Client check vs Receiver PS Listener */}
        <div className="inline-flex w-full sm:w-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/70 p-0.5">
          <button
            type="button"
            onClick={() => setMode('client')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              mode === 'client'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            Проверка (с источника)
          </button>
          <button
            type="button"
            onClick={() => setMode('listener')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              mode === 'listener'
                ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            Листенер портов (PowerShell)
          </button>
        </div>

        {mode === 'client' ? (
          <>
            {/* Source callout */}
            <div className="rounded-lg border border-indigo-200/80 dark:border-indigo-800/60 bg-indigo-50/70 dark:bg-indigo-950/40 px-3.5 py-2.5">
              <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
                Запустите с источника:
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {src.title}
                </span>
                {src.vlan !== '—' && (
                  <span className="shrink-0 whitespace-nowrap rounded bg-white/80 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs font-medium text-slate-700 dark:text-slate-300">
                    {src.vlan}
                  </span>
                )}
                <TokenList
                  inline
                  value={src.address}
                  className="font-mono text-sm sm:text-base font-semibold text-indigo-700 dark:text-indigo-300"
                />
              </div>
            </div>

        {/* OS Switcher */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">ОС источника:</span>
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/70 p-0.5">
            <button
              type="button"
              onClick={() => handleOsChange('windows')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                os === 'windows'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Windows (PowerShell)
            </button>
            <button
              type="button"
              onClick={() => handleOsChange('linux')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                os === 'linux'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Linux / macOS
            </button>
          </div>
        </div>

        {/* Tool selector */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTool(t.id)}
              className={`rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                tool === t.id
                  ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <div className="font-mono text-sm font-semibold">{t.label}</div>
              <div className="text-[11px] opacity-75">
                {os === 'windows' ? t.winHint : t.linuxHint}
              </div>
            </button>
          ))}
        </div>

        {/* Editable target & ports for quick testing */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-7">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Куда проверяем (IP / FQDN через запятую)
            </label>
            <input
              type="text"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
            {dst.pool && dst.pool.hosts.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setTargetInput(dst.pool!.hosts.map((h) => h.ip).join(', '))}
                  className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Все хосты пула
                </button>
                {dst.pool.hosts.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => setTargetInput(h.ip)}
                    className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-xs font-mono text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                    title={h.hostname || h.note || h.ip}
                  >
                    {h.ip}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="sm:col-span-5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Порты ({rule.protocol})
            </label>
            <input
              type="text"
              value={portsInput}
              onChange={(e) => setPortsInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Generated commands */}
        <div className="space-y-3">
          {/* Individual commands (always available, one Copy button per command) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                {individualCommands.length > 1
                  ? `Отдельные команды (${individualCommands.length})`
                  : 'Команда для запуска'}
              </span>
            </div>

            <div className="max-h-52 overflow-y-auto divide-y divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950">
              {individualCommands.map((cmd, idx) => {
                const key = `row-${idx}`;
                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-mono text-emerald-300"
                  >
                    <span className="truncate select-all">{cmd}</span>
                    <button
                      type="button"
                      onClick={() => copyText(cmd, key)}
                      className="inline-flex items-center gap-1 shrink-0 rounded bg-slate-800 px-2.5 py-1 text-[11px] font-sans text-slate-200 hover:bg-indigo-600 hover:text-white cursor-pointer"
                    >
                      {copiedKey === key ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {copiedKey === key ? 'Скопировано' : 'Скопировать'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Batch command (when multiple targets/ports) */}
          {batchCommand && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Пакетная проверка (все сразу одной командой)
                </span>
                <button
                  type="button"
                  onClick={() => copyText(batchCommand, 'batch')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
                >
                  {copiedKey === 'batch' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedKey === 'batch' ? 'Скопировано!' : 'Скопировать всё'}
                </button>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 p-3 text-xs font-mono text-sky-300 leading-relaxed select-all">
                {batchCommand}
              </pre>
            </div>
          )}

          {note && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{note}</span>
            </div>
          )}
        </div>
          </>
        ) : (
          <div className="space-y-4">
            {/* Destination callout */}
            <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/35 px-3.5 py-2.5">
              <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
                Запустите в PowerShell на приёмнике:
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {dst.title}
                </span>
                {dst.vlan !== '—' && (
                  <span className="shrink-0 whitespace-nowrap rounded bg-white/80 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs font-medium text-slate-700 dark:text-slate-300">
                    {dst.vlan}
                  </span>
                )}
                <TokenList
                  inline
                  value={dst.address}
                  className="font-mono text-sm sm:text-base font-semibold text-emerald-700 dark:text-emerald-300"
                />
              </div>
            </div>

            {/* Listener settings: Ports + Timeout */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Порты для прослушивания (TCP, через запятую или диапазон)
                </label>
                <input
                  type="text"
                  value={portsInput}
                  onChange={(e) => setPortsInput(e.target.value)}
                  placeholder="443, 1433, 8080, 1494, 2598"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Время работы (минут)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={listenerTimeout}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setListenerTimeout(Number.isFinite(val) && val > 0 ? val : 1);
                    }}
                    className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1">
                    {TIMEOUT_PRESETS.map((min) => (
                      <button
                        key={min}
                        type="button"
                        onClick={() => setListenerTimeout(min)}
                        className={`rounded border px-2 py-1 text-xs font-mono transition-colors cursor-pointer ${
                          listenerTimeout === min
                            ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {min}м
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Generated PowerShell Listener script */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-600 dark:text-slate-400">
                  Портов: <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{listener.ports.length}</span> · занятые порты пропускаются автоматически (<code className="font-mono">[BUSY]</code>)
                </span>
                <button
                  type="button"
                  onClick={() => copyText(listener.script, 'ps-listener')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 cursor-pointer"
                >
                  {copiedKey === 'ps-listener' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedKey === 'ps-listener' ? 'Скрипт скопирован!' : 'Скопировать скрипт'}
                </button>
              </div>
              <pre className="max-h-72 overflow-auto whitespace-pre rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 p-3 text-xs font-mono text-emerald-300 leading-relaxed select-all">
                {listener.script}
              </pre>
            </div>

            {listener.note && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{listener.note}</span>
              </div>
            )}
          </div>
        )}

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          {!rule.verified ? (
            <button
              type="button"
              onClick={() => {
                onMarkVerified(rule.id);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-500 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              Доступ есть — поставить галочку
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
              Уже отмечено как «Доступ есть»
            </span>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
