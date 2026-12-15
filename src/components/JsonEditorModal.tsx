import { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  FileJson,
  Sparkles,
  X,
} from 'lucide-react';
import { NetEnvironment } from '../types';
import { copyToClipboard } from '../utils/export';
import {
  normalizeEnvironmentForSave,
  parseEnvironmentJsonText,
} from '../utils/envSchema';

interface JsonEditorModalProps {
  env: NetEnvironment;
  onApply: (nextEnv: NetEnvironment) => void;
  onClose: () => void;
}

export function JsonEditorModal({ env, onApply, onClose }: JsonEditorModalProps) {
  const [text, setText] = useState<string>(() =>
    JSON.stringify(normalizeEnvironmentForSave(env), null, 2)
  );
  const [error, setError] = useState<string | null>(null);
  const [validNotice, setValidNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleValidate = () => {
    const res = parseEnvironmentJsonText(text, env.name);
    if (!res.ok) {
      setError(res.error);
      setValidNotice(null);
      return null;
    }
    setError(null);
    setValidNotice(
      `Схема валидна: пулов — ${res.env.pools.length}, правил — ${res.env.rules.length}.`
    );
    return res.env;
  };

  const handleFormat = () => {
    const validated = handleValidate();
    if (!validated) return;
    setText(JSON.stringify(validated, null, 2));
  };

  const handleCopy = async () => {
    await copyToClipboard(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleApply = () => {
    const validated = handleValidate();
    if (!validated) return;
    onApply({
      ...validated,
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-[85vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <FileJson className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Редактор JSON в RAM
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Редактирование топологии без сохранения открытого .json на диск
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copied ? 'Скопировано!' : 'Копировать JSON'}
            </button>
            <button
              type="button"
              onClick={handleFormat}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
              Проверить и форматировать
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Validation banner */}
        {error && (
          <div className="flex items-start gap-2 border-b border-rose-200 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/50 px-5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="font-mono break-words">{error}</span>
          </div>
        )}
        {!error && validNotice && (
          <div className="flex items-center gap-2 border-b border-emerald-200 dark:border-emerald-800/80 bg-emerald-50 dark:bg-emerald-950/50 px-5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{validNotice}</span>
          </div>
        )}

        {/* Editor Area */}
        <div className="flex-1 p-4 overflow-hidden">
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
              if (validNotice) setValidNotice(null);
            }}
            spellCheck={false}
            className="w-full h-full resize-none rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 px-5 py-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Правки применяются только в RAM. Чтобы записать на диск, нажмите «Сохранить» (.enc).
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              Применить в RAM
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
