import { useEffect, useState } from 'react';
import { AlertTriangle, CopyPlus, RefreshCw, X } from 'lucide-react';
import { NetEnvironment } from '../types';
import { FileSystemFileHandleLike } from '../utils/fileAccess';

export type ImportConflict =
  | {
      kind: 'same-id';
      imported: NetEnvironment;
      existing: NetEnvironment;
      fileName: string;
      handle?: FileSystemFileHandleLike;
    }
  | {
      kind: 'same-name';
      imported: NetEnvironment;
      existing: NetEnvironment;
      fileName: string;
      handle?: FileSystemFileHandleLike;
    };

interface ImportConflictModalProps {
  conflict: ImportConflict;
  existingNames: string[];
  remainingCount?: number;
  onReplace: () => void;
  onCreateNew: (name: string) => void;
  onCancel: () => void;
}

export function ImportConflictModal({
  conflict,
  existingNames,
  remainingCount = 1,
  onReplace,
  onCreateNew,
  onCancel,
}: ImportConflictModalProps) {
  const initialName =
    conflict.kind === 'same-id' &&
    conflict.imported.name.trim().toLowerCase() === conflict.existing.name.trim().toLowerCase()
      ? `${conflict.imported.name.trim()} (копия)`
      : conflict.imported.name;

  const [newName, setNewName] = useState(initialName);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const normalizedExisting = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const trimmedName = newName.trim();
  const isDuplicateName = trimmedName.length > 0 && normalizedExisting.has(trimmedName.toLowerCase());

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {conflict.kind === 'same-id'
                    ? 'Окружение с таким ID уже существует'
                    : 'Окружение с таким названием уже существует'}
                </h3>
                {remainingCount > 1 && (
                  <span className="rounded-full bg-amber-100 dark:bg-amber-950/90 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    Осталось: {remainingCount}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {conflict.kind === 'same-id' ? (
                  <>
                    Файл <span className="font-mono text-xs">{conflict.fileName}</span> имеет тот же
                    уникальный ID, что и текущее окружение{' '}
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      «{conflict.existing.name}»
                    </span>
                    . Заменить существующее окружение или создать новое с новым ID?
                  </>
                ) : (
                  <>
                    Файл <span className="font-mono text-xs">{conflict.fileName}</span> имеет другой
                    ID, поэтому будет добавлен как новое окружение, но название{' '}
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      «{conflict.existing.name}»
                    </span>{' '}
                    уже используется.
                  </>
                )}
              </p>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/70 rounded-md px-2.5 py-1 break-all">
                ID: {conflict.imported.id} · Пулов: {conflict.imported.pools.length} · Правил:{' '}
                {conflict.imported.rules.length}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Название для нового окружения
          </label>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Введите название окружения"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          {isDuplicateName && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Внимание: окружение с таким названием уже есть в списке.
            </p>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {remainingCount > 1 ? 'Пропустить' : 'Отмена'}
          </button>

          {conflict.kind === 'same-id' && (
            <button
              type="button"
              onClick={onReplace}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-amber-500 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Заменить существующее
            </button>
          )}

          <button
            type="button"
            disabled={!trimmedName}
            onClick={() => onCreateNew(trimmedName)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40 cursor-pointer"
          >
            <CopyPlus className="w-4 h-4" />
            {conflict.kind === 'same-id' ? 'Создать новое (новый ID)' : 'Создать новое окружение'}
          </button>
        </div>
      </div>
    </div>
  );
}
