import React, { useEffect, useRef, useState } from 'react';
import {
  Network,
  Lock,
  Unlock,
  Upload,
  Eye,
  EyeOff,
  Sun,
  Moon,
  FileKey2,
  FileJson,
  AlertCircle,
  Loader2,
  Plus,
  ShieldCheck,
  FolderOpen,
  X,
} from 'lucide-react';
import { NetEnvironment } from '../types';
import {
  decryptEnvelope,
  EncryptedEnvelope,
  isEncryptedEnvelope,
  SessionCryptoKey,
} from '../utils/crypto';
import { generateEnvId, parseEnvironmentJsonText } from '../utils/envSchema';
import {
  extractDroppedFileAndHandle,
  FileSystemFileHandleLike,
  isFileProtocol,
  pickEnvFileWithHandle,
  readSessionFolderEntryFile,
  SessionFolder,
  SessionFolderEntry,
} from '../utils/fileAccess';
import { SessionFolderTree } from './SessionFolderTree';

interface PendingEncFile {
  fileName: string;
  relativePath?: string;
  envelope: EncryptedEnvelope;
  handle?: FileSystemFileHandleLike;
}

interface UnlockScreenProps {
  theme: 'dark' | 'light';
  sessionFolder: SessionFolder | null;
  preselectedEntry?: SessionFolderEntry | null;
  onConsumePreselectedEntry?: () => void;
  onPickFolder: () => void;
  onRefreshFolder: () => void;
  onClearFolder: () => void;
  onToggleTheme: () => void;
  onUnlockEncrypted: (params: {
    env: NetEnvironment;
    sessionKey: SessionCryptoKey;
    fileName: string;
    relativePath?: string;
    handle?: FileSystemFileHandleLike;
  }) => void;
  onUnlockPlainJson: (params: {
    env: NetEnvironment;
    fileName: string;
    relativePath?: string;
    sourceOrigin: 'created' | 'json-import';
  }) => void;
}

export function UnlockScreen({
  theme,
  sessionFolder,
  preselectedEntry,
  onConsumePreselectedEntry,
  onPickFolder,
  onRefreshFolder,
  onClearFolder,
  onToggleTheme,
  onUnlockEncrypted,
  onUnlockPlainJson,
}: UnlockScreenProps) {
  const [pendingEnc, setPendingEnc] = useState<PendingEncFile | null>(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSelectedFile = async (
    file: File,
    handle?: FileSystemFileHandleLike,
    relativePath?: string
  ) => {
    setError(null);
    const lowerName = file.name.toLowerCase();

    let text: string;
    try {
      text = await file.text();
    } catch {
      setError('Не удалось прочитать выбранный файл.');
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setError(
        lowerName.endsWith('.enc')
          ? 'Файл .enc повреждён или имеет неверный формат (ожидается JSON-конверт).'
          : 'Не удалось разобрать файл: некорректный синтаксис JSON.'
      );
      return;
    }

    // 1. Encrypted .enc envelope
    if (isEncryptedEnvelope(parsed)) {
      setPendingEnc({
        fileName: handle?.name || file.name,
        relativePath,
        envelope: parsed,
        handle: lowerName.endsWith('.enc') ? handle : undefined,
      });
      setPassword('');
      setShowPassword(false);
      return;
    }

    if (lowerName.endsWith('.enc')) {
      setError(
        'Неверный формат .enc: ожидается конверт версии 1 (PBKDF2-SHA256 / AES-GCM).'
      );
      return;
    }

    // 2. Plaintext .json environment (backward compatibility)
    const validation = parseEnvironmentJsonText(text, file.name);
    if (!validation.ok) {
      setError(`Неверный формат JSON окружения: ${validation.error}`);
      return;
    }

    onUnlockPlainJson({
      env: validation.env,
      fileName: file.name,
      relativePath,
      sourceOrigin: 'json-import',
    });
  };

  const handleSelectFolderEntry = async (entry: SessionFolderEntry) => {
    setError(null);
    try {
      const { file, handle } = await readSessionFolderEntryFile(entry);
      await handleSelectedFile(file, handle, entry.relativePath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось открыть файл из папки.');
    }
  };

  useEffect(() => {
    if (!preselectedEntry) return;
    void handleSelectFolderEntry(preselectedEntry);
    onConsumePreselectedEntry?.();
  }, [preselectedEntry]);

  const handlePickFileClick = async () => {
    setError(null);
    const res = await pickEnvFileWithHandle();
    if (res === null) return;
    if (res !== 'unsupported') {
      await handleSelectedFile(res.file, res.handle);
      return;
    }
    fileInputRef.current?.click();
  };

  const handleDecryptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEnc || !password || isDecrypting) return;

    setError(null);
    setIsDecrypting(true);

    try {
      const { rawJson, sessionKey } = await decryptEnvelope(pendingEnc.envelope, password);
      const validation = parseEnvironmentJsonText(rawJson, pendingEnc.fileName);
      if (!validation.ok) {
        setError(`Файл расшифрован, но структура JSON повреждена: ${validation.error}`);
        setIsDecrypting(false);
        return;
      }

      setPassword('');
      setShowPassword(false);
      setIsDecrypting(false);

      onUnlockEncrypted({
        env: validation.env,
        sessionKey,
        fileName: pendingEnc.fileName,
        relativePath: pendingEnc.relativePath,
        handle: pendingEnc.handle,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Неверный пароль или повреждённый файл .enc.');
      setIsDecrypting(false);
    }
  };

  const handleCreateNewSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newName.trim();
    if (!trimmedName) return;
    const env: NetEnvironment = {
      id: generateEnvId(),
      name: trimmedName,
      description: newDesc.trim() || undefined,
      updatedAt: new Date().toISOString(),
      pools: [],
      rules: [],
    };
    const safeSlug = trimmedName.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-') || 'environment';
    onUnlockPlainJson({
      env,
      fileName: `${safeSlug}.enc`,
      sourceOrigin: 'created',
    });
  };

  return (
    <div
      className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const droppedPromise = extractDroppedFileAndHandle(e.dataTransfer);
        void droppedPromise.then((res) => {
          if (res) {
            void handleSelectedFile(res.file, res.handle);
          }
        });
      }}
    >
      {/* Top Bar */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
              <Network className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight">NetMatrix</h1>
                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800/70 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="w-3 h-3" />
                  RAM · AES-256-GCM
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Матрица сетевой связности и проверки доступов
              </p>
            </div>
          </div>

          <button
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-600 dark:text-amber-300 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div
          className={`w-full ${
            sessionFolder ? 'max-w-4xl grid grid-cols-1 md:grid-cols-[310px_1fr] gap-5 items-start' : 'max-w-md'
          }`}
        >
          {/* Optional Session Folder Tree */}
          {sessionFolder && (
            <SessionFolderTree
              folder={sessionFolder}
              activeRelativePath={pendingEnc?.relativePath}
              onSelectEntry={(entry) => void handleSelectFolderEntry(entry)}
              onRefresh={onRefreshFolder}
              onChangeFolder={onPickFolder}
              onClearFolder={() => {
                if (pendingEnc?.relativePath) setPendingEnc(null);
                onClearFolder();
              }}
            />
          )}

          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm space-y-5">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border border-indigo-100 dark:border-indigo-900">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {pendingEnc ? 'Разблокировка окружения' : 'Открыть окружение'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {pendingEnc
                      ? 'Введите пароль для расшифровки файла в RAM'
                      : sessionFolder
                      ? 'Выберите файл в дереве слева, откройте отдельный файл или перетащите сюда'
                      : 'Выберите зашифрованный .enc, открытый .json или папку на сессию'}
                  </p>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/50 p-3 text-xs text-rose-700 dark:text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-words">{error}</span>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept=".enc,.json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleSelectedFile(file);
                  e.target.value = '';
                }}
              />

              {pendingEnc ? (
                <form onSubmit={(e) => void handleDecryptSubmit(e)} className="space-y-4">
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileKey2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium font-mono truncate text-slate-900 dark:text-slate-100">
                          {pendingEnc.relativePath || pendingEnc.fileName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {pendingEnc.envelope.kdf} · {pendingEnc.envelope.iterations.toLocaleString('ru-RU')} итераций
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingEnc(null);
                        setPassword('');
                        setError(null);
                      }}
                      title="Выбрать другой файл"
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Пароль
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoFocus
                        autoComplete="off"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Введите пароль от .enc-файла"
                        disabled={isDecrypting}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 pl-3 pr-10 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        title={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handlePickFileClick()}
                      disabled={isDecrypting}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                    >
                      Другой файл
                    </button>
                    <button
                      type="submit"
                      disabled={!password || isDecrypting}
                      className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-indigo-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {isDecrypting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Расшифровка...
                        </>
                      ) : (
                        <>
                          <Unlock className="w-4 h-4" />
                          Разблокировать
                        </>
                      )}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => void handlePickFileClick()}
                    className={`w-full rounded-xl border-2 border-dashed p-6 text-center transition-colors cursor-pointer ${
                      isDragging
                        ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                        : 'border-slate-300 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <Upload className="w-8 h-8 mx-auto mb-2.5 text-indigo-600 dark:text-indigo-400" />
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Выбрать файл .enc или .json
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      или перетащите файл прямо в это окно
                    </div>
                    <div className="mt-3 flex items-center justify-center gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300 font-medium">
                        <FileKey2 className="w-3 h-3" />
                        .enc (зашифрованный)
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/60 px-2.5 py-0.5 text-amber-700 dark:text-amber-300 font-medium">
                        <FileJson className="w-3 h-3" />
                        .json (импорт / миграция)
                      </span>
                    </div>
                  </button>

                  {!sessionFolder && (
                    <button
                      type="button"
                      onClick={onPickFolder}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
                    >
                      <FolderOpen className="w-4 h-4 text-amber-500" />
                      Открыть папку (дерево на сессию)
                    </button>
                  )}

                  {creatingNew ? (
                    <form
                      onSubmit={handleCreateNewSubmit}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Новое пустое окружение
                        </span>
                        <button
                          type="button"
                          onClick={() => setCreatingNew(false)}
                          className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <input
                        type="text"
                        required
                        autoFocus
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="Название сервиса / площадки *"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={newDesc}
                        onChange={(e) => setNewDesc(e.target.value)}
                        placeholder="Описание (опционально)"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-500 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        Создать в RAM
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCreatingNew(true)}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Создать новое окружение
                    </button>
                  )}
                </div>
              )}
            </div>

            <p className="text-center text-xs text-slate-500 dark:text-slate-400 px-2">
              Расшифрованная топология и статусы проверок хранятся исключительно в оперативной памяти (RAM).
            </p>
            {isFileProtocol() && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
                Открыто по протоколу <span className="font-mono font-semibold">file://</span> — браузер блокирует прямую перезапись файлов на диске (кнопка «Сохранить» будет скачивать файл). Для прямой перезаписи открытого <span className="font-mono">.enc</span> на Windows запускайте через локальный сервер (<span className="font-mono">http://127.0.0.1</span>, см. <span className="font-mono">WINDOWS_FILES_GUIDE.md</span>).
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
