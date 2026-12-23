import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Network,
  Save,
  Pencil,
  Table2,
  Layers,
  FileOutput,
  FileJson,
  Check,
  X,
  Sun,
  Moon,
  Eye,
  EyeOff,
  Share2,
  Lock,
  KeyRound,
  ShieldCheck,
  ShieldAlert,
  Loader2,
  FolderOpen,
} from 'lucide-react';
import { ConnectivityRule, NetEnvironment } from './types';
import { MatrixView } from './components/MatrixView';
import { PoolsView } from './components/PoolsView';
import { MapView } from './components/MapView';
import { ExportView } from './components/ExportView';
import { ConfirmModal } from './components/ConfirmModal';
import { UnlockScreen } from './components/UnlockScreen';
import { PasswordModal } from './components/PasswordModal';
import { JsonEditorModal } from './components/JsonEditorModal';
import { SessionFolderTree } from './components/SessionFolderTree';
import { downloadTextFile } from './utils/export';
import {
  encryptEnvironment,
  encryptWithNewPassword,
  isEncryptedEnvelope,
  serializeEnvelope,
  SessionCryptoKey,
} from './utils/crypto';
import { normalizeEnvironmentForSave, parseEnvironmentJsonText } from './utils/envSchema';
import {
  buildSessionFolderFromFileList,
  ensureWritePermission,
  FileSystemFileHandleLike,
  isFileProtocol,
  isFileSystemAccessAvailable,
  pickDirectoryHandle,
  pickSaveEncHandle,
  readSessionFolderEntryFile,
  saveTextToHandle,
  scanDirectoryHandle,
  SessionFolder,
  SessionFolderEntry,
} from './utils/fileAccess';

type Tab = 'matrix' | 'pools' | 'map' | 'export';

interface UnlockedSession {
  env: NetEnvironment;
  sessionKey: SessionCryptoKey | null;
  fileHandle: FileSystemFileHandleLike | null;
  fileName: string;
  relativePath?: string;
  sourceOrigin: 'file' | 'created' | 'json-import';
  isDirty: boolean;
  lastSaved?: {
    target: string;
    at: string;
    mode: 'direct' | 'picker' | 'download';
    sizeBytes?: number;
  };
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} Б`;
  return `${(bytes / 1024).toFixed(1)} КБ`;
}

function validateSerializedEnc(serialized: string): void {
  if (!serialized || serialized.trim().length === 0) {
    throw new Error('Ошибка шифрования: получен пустой буфер .enc (0 байт).');
  }
  const parsed: unknown = JSON.parse(serialized);
  if (!isEncryptedEnvelope(parsed)) {
    throw new Error('Ошибка шифрования: сформирован некорректный конверт .enc.');
  }
}

function isRuleUsingHiddenPool(rule: ConnectivityRule, hiddenPoolIds: Set<string>): boolean {
  return Boolean(
    (rule.source.poolId && hiddenPoolIds.has(rule.source.poolId)) ||
      (rule.destination.poolId && hiddenPoolIds.has(rule.destination.poolId))
  );
}

function toEncFileName(nameOrFile: string): string {
  const base = nameOrFile.replace(/\.(enc|json)$/i, '').trim();
  if (!base) return 'environment.enc';
  return `${base}.enc`;
}

function defaultEncFileNameFromEnv(env: NetEnvironment): string {
  const slug = env.name.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-+|-+$/g, '');
  return `${slug || 'environment'}.enc`;
}

export default function App() {
  const [session, setSession] = useState<UnlockedSession | null>(null);
  const [sessionFolder, setSessionFolder] = useState<SessionFolder | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [preselectedEntry, setPreselectedEntry] = useState<SessionFolderEntry | null>(null);
  const [pendingSwitchEntry, setPendingSwitchEntry] = useState<SessionFolderEntry | null>(null);

  const [activeTab, setActiveTab] = useState<Tab>('matrix');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [hideHidden, setHideHidden] = useState<boolean>(false);

  const [editingEnv, setEditingEnv] = useState<{ name: string; description: string } | null>(null);
  const [jsonEditorOpen, setJsonEditorOpen] = useState(false);
  const [passwordModalMode, setPasswordModalMode] = useState<'set' | 'change' | null>(null);
  const [confirmingLock, setConfirmingLock] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const dirInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const pendingSaveAsRef = useRef<boolean>(false);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  useEffect(() => {
    if (!session?.isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [session?.isDirty]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  const showToast = (msg: string, durationMs: number = 3500) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, durationMs);
  };

  const formatTimeNow = () =>
    new Date().toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

  const handlePickFolder = async () => {
    const picked = await pickDirectoryHandle();
    if (picked === null) return;
    if (picked !== 'unsupported') {
      const scanned = await scanDirectoryHandle(picked);
      setSessionFolder(scanned);
      if (session) setSidebarOpen(true);
      showToast(`Папка «${scanned.rootName}»: найдено файлов — ${scanned.entries.length}`);
      return;
    }
    dirInputRef.current?.click();
  };

  const handleDirInputChange = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const folder = buildSessionFolderFromFileList(files);
    if (!folder) return;
    setSessionFolder(folder);
    if (session) setSidebarOpen(true);
    showToast(`Папка «${folder.rootName}»: найдено файлов — ${folder.entries.length}`);
  };

  const handleRefreshFolder = async () => {
    if (!sessionFolder?.dirHandle) return;
    try {
      const scanned = await scanDirectoryHandle(sessionFolder.dirHandle);
      setSessionFolder(scanned);
      showToast(`Список обновлён: файлов — ${scanned.entries.length}`);
    } catch {
      showToast('Не удалось обновить список файлов в папке');
    }
  };

  const handleClearFolder = () => {
    setSidebarOpen(false);
    setPreselectedEntry(null);
    window.setTimeout(() => {
      setSessionFolder(null);
    }, 300);
  };

  const performSwitchToEntry = async (entry: SessionFolderEntry) => {
    setPendingSwitchEntry(null);
    setEditingEnv(null);
    setJsonEditorOpen(false);
    setPasswordModalMode(null);

    if (entry.ext === 'enc') {
      // Drop current decrypted env & CryptoKey and open password prompt for target .enc
      setSession(null);
      setPreselectedEntry(entry);
      return;
    }

    // Plaintext .json entry: parse & open directly in RAM
    try {
      const { file } = await readSessionFolderEntryFile(entry);
      const text = await file.text();
      const validation = parseEnvironmentJsonText(text, file.name);
      if (!validation.ok) {
        showToast(`Ошибка JSON (${entry.name}): ${validation.error}`);
        return;
      }
      setSession({
        env: validation.env,
        sessionKey: null,
        fileHandle: null,
        fileName: toEncFileName(file.name),
        relativePath: entry.relativePath,
        sourceOrigin: 'json-import',
        isDirty: true,
      });
      setActiveTab('matrix');
      showToast(`Открыто «${validation.env.name}» — при сохранении задайте пароль для .enc`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Не удалось прочитать файл из папки');
    }
  };

  const handleSidebarSelectEntry = (entry: SessionFolderEntry) => {
    if (session?.relativePath && session.relativePath === entry.relativePath) {
      setSidebarOpen(false);
      return;
    }
    setSidebarOpen(false);
    if (session?.isDirty) {
      setPendingSwitchEntry(entry);
      return;
    }
    void performSwitchToEntry(entry);
  };

  const updateActiveEnv = (updater: (env: NetEnvironment) => NetEnvironment) => {
    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        env: { ...updater(prev.env), updatedAt: new Date().toISOString() },
        isDirty: true,
      };
    });
  };

  const refreshOpenFolderIfNeeded = () => {
    if (sessionFolder?.dirHandle) {
      void scanDirectoryHandle(sessionFolder.dirHandle)
        .then(setSessionFolder)
        .catch(() => {});
    }
  };

  const handleSave = async (options?: { forceSaveAs?: boolean }) => {
    if (!session || isSaving) return;

    const forceSaveAs = Boolean(options?.forceSaveAs);

    if (!session.sessionKey) {
      pendingSaveAsRef.current = forceSaveAs;
      setPasswordModalMode('set');
      return;
    }

    setIsSaving(true);
    try {
      const normalizedEnv = normalizeEnvironmentForSave(session.env);
      const targetName =
        session.fileHandle?.name || session.fileName || defaultEncFileNameFromEnv(normalizedEnv);
      const directHandle = !forceSaveAs ? session.fileHandle : null;

      // 1. Файл был открыт из файловой системы (есть handle) — сохраняем напрямую в этот же файл
      if (directHandle) {
        // Запрашиваем/проверяем разрешение на запись ДО асинхронного шифрования,
        // пока активен user gesture клика / Ctrl+S.
        const perm = await ensureWritePermission(directHandle);
        if (perm === 'denied') {
          showToast(
            'Сохранение отменено: нет разрешения на запись в открытый файл. Разрешите запись или используйте «Сохранить как…».',
            5500
          );
          return;
        }

        const envelope = await encryptEnvironment(normalizedEnv, session.sessionKey);
        const serialized = serializeEnvelope(envelope);
        validateSerializedEnc(serialized);

        const writeRes = await saveTextToHandle(directHandle, serialized, {
          skipPermissionCheck: perm === 'granted',
        });

        if (!writeRes.ok) {
          showToast(
            `Не удалось перезаписать ${directHandle.name}: ${
              writeRes.errorMessage || 'ошибка доступа к файлу'
            } Используйте «Сохранить как…».`,
            7000
          );
          return;
        }

        const at = formatTimeNow();
        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            env: normalizedEnv,
            fileHandle: directHandle,
            fileName: directHandle.name,
            sourceOrigin: 'file',
            isDirty: false,
            lastSaved: {
              target: directHandle.name,
              at,
              mode: 'direct',
              sizeBytes: writeRes.bytesWritten,
            },
          };
        });
        refreshOpenFolderIfNeeded();
        const sizeLabel = formatBytes(writeRes.bytesWritten);
        showToast(
          `Сохранено в ${directHandle.name}${sizeLabel ? ` (${sizeLabel})` : ''}`
        );
        return;
      }

      // 2. Новый/созданный файл, импорт .json, явный «Сохранить как…» или режим без handle
      // Шифруем и валидируем данные в RAM ДО вызова showSaveFilePicker,
      // чтобы на Windows диалог сохранения не успел обнулить файл при ошибке.
      const envelope = await encryptEnvironment(normalizedEnv, session.sessionKey);
      const serialized = serializeEnvelope(envelope);
      validateSerializedEnc(serialized);

      const pickRes = await pickSaveEncHandle(targetName, sessionFolder?.dirHandle);
      if (pickRes.status === 'cancelled') {
        return;
      }
      if (pickRes.status === 'gesture-expired') {
        showToast('Нажмите «Сохранить» ещё раз для открытия окна выбора файла.', 5000);
        return;
      }

      if (pickRes.status === 'picked') {
        const writeRes = await saveTextToHandle(pickRes.handle, serialized, {
          skipPermissionCheck: true,
        });
        if (!writeRes.ok) {
          showToast(
            `Не удалось записать ${pickRes.handle.name}: ${
              writeRes.errorMessage || 'ошибка записи на диск'
            }`,
            7000
          );
          return;
        }

        const at = formatTimeNow();
        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            env: normalizedEnv,
            fileHandle: pickRes.handle,
            fileName: pickRes.handle.name,
            sourceOrigin: 'file',
            isDirty: false,
            lastSaved: {
              target: pickRes.handle.name,
              at,
              mode: 'picker',
              sizeBytes: writeRes.bytesWritten,
            },
          };
        });
        refreshOpenFolderIfNeeded();
        const sizeLabel = formatBytes(writeRes.bytesWritten);
        showToast(
          `Зашифровано и сохранено в ${pickRes.handle.name}${sizeLabel ? ` (${sizeLabel})` : ''}`
        );
        return;
      }

      // 3. Фолбэк для file:// и браузеров без File System Access API (скачивание через Blob)
      const bytesWritten = downloadTextFile(targetName, serialized, 'application/octet-stream');
      const at = formatTimeNow();
      setSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          env: normalizedEnv,
          fileHandle: null,
          fileName: targetName,
          isDirty: false,
          lastSaved: {
            target: targetName,
            at,
            mode: 'download',
            sizeBytes: bytesWritten,
          },
        };
      });
      const sizeLabel = formatBytes(bytesWritten);
      showToast(
        isFileProtocol()
          ? `Файл ${targetName} (${sizeLabel}) скачан. Для прямой перезаписи на Windows запускайте через http://127.0.0.1`
          : `Зашифровано и скачано в ${targetName} (${sizeLabel})`,
        5000
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Ошибка при шифровании и сохранении .enc',
        6000
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handlePasswordModalConfirm = async (newPassword: string) => {
    if (!session) return;
    const normalizedEnv = normalizeEnvironmentForSave(session.env);
    const targetName =
      session.fileHandle?.name || session.fileName || defaultEncFileNameFromEnv(normalizedEnv);
    const forceSaveAs = pendingSaveAsRef.current;
    const directHandle = !forceSaveAs ? session.fileHandle : null;

    // 1. Если меняем пароль у уже открытого файла с handle — проверяем права ДО тяжёлого PBKDF2
    if (directHandle) {
      const perm = await ensureWritePermission(directHandle);
      if (perm === 'denied') {
        throw new Error(
          'Нет разрешения на запись в открытый файл. Разрешите запись или отмените операцию.'
        );
      }
    }

    // 2. Генерируем новые salt + IV, выводим CryptoKey (PBKDF2 600k) и шифруем в RAM
    const { envelope, sessionKey } = await encryptWithNewPassword(normalizedEnv, newPassword);
    const serialized = serializeEnvelope(envelope);
    validateSerializedEnc(serialized);

    const wasChange = passwordModalMode === 'change';

    // 3a. Прямая перезапись открытого файла
    if (directHandle) {
      const writeRes = await saveTextToHandle(directHandle, serialized, {
        skipPermissionCheck: true,
      });
      if (!writeRes.ok) {
        throw new Error(
          writeRes.errorMessage || `Не удалось записать файл ${directHandle.name} на диск.`
        );
      }

      const at = formatTimeNow();
      pendingSaveAsRef.current = false;
      setSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          env: normalizedEnv,
          sessionKey,
          fileHandle: directHandle,
          fileName: directHandle.name,
          sourceOrigin: 'file',
          isDirty: false,
          lastSaved: {
            target: directHandle.name,
            at,
            mode: 'direct',
            sizeBytes: writeRes.bytesWritten,
          },
        };
      });
      refreshOpenFolderIfNeeded();
      setPasswordModalMode(null);
      const sizeLabel = formatBytes(writeRes.bytesWritten);
      showToast(
        wasChange
          ? `Пароль обновлён, файл сохранён в ${directHandle.name}${sizeLabel ? ` (${sizeLabel})` : ''}`
          : `Зашифровано и сохранено в ${directHandle.name}${sizeLabel ? ` (${sizeLabel})` : ''}`
      );
      return;
    }

    // 3b. Созданный файл / импорт .json / «Сохранить как…» — показываем выбор места сохранения
    const pickRes = await pickSaveEncHandle(targetName, sessionFolder?.dirHandle);
    if (pickRes.status === 'cancelled') {
      throw new Error('Сохранение файла было отменено.');
    }

    if (pickRes.status === 'gesture-expired') {
      // PBKDF2 600k на медленном ПК мог занять > 5 сек и истёк user gesture для showSaveFilePicker.
      // Сохраняем выведенный sessionKey в RAM, чтобы повторное нажатие «Сохранить» сразу открыло диалог.
      pendingSaveAsRef.current = false;
      setSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          env: normalizedEnv,
          sessionKey,
          isDirty: true,
        };
      });
      setPasswordModalMode(null);
      showToast(
        'Пароль задан в RAM. Нажмите «Сохранить» ещё раз, чтобы выбрать куда сохранить файл .enc.',
        6000
      );
      return;
    }

    if (pickRes.status === 'picked') {
      const writeRes = await saveTextToHandle(pickRes.handle, serialized, {
        skipPermissionCheck: true,
      });
      if (!writeRes.ok) {
        throw new Error(
          writeRes.errorMessage || `Не удалось записать файл ${pickRes.handle.name} на диск.`
        );
      }

      const at = formatTimeNow();
      pendingSaveAsRef.current = false;
      setSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          env: normalizedEnv,
          sessionKey,
          fileHandle: pickRes.handle,
          fileName: pickRes.handle.name,
          sourceOrigin: 'file',
          isDirty: false,
          lastSaved: {
            target: pickRes.handle.name,
            at,
            mode: 'picker',
            sizeBytes: writeRes.bytesWritten,
          },
        };
      });
      refreshOpenFolderIfNeeded();
      setPasswordModalMode(null);
      const sizeLabel = formatBytes(writeRes.bytesWritten);
      showToast(
        wasChange
          ? `Пароль обновлён, файл сохранён в ${pickRes.handle.name}${sizeLabel ? ` (${sizeLabel})` : ''}`
          : `Зашифровано и сохранено в ${pickRes.handle.name}${sizeLabel ? ` (${sizeLabel})` : ''}`
      );
      return;
    }

    // 3c. Фолбэк (file:// или браузер без File System Access API)
    const bytesWritten = downloadTextFile(targetName, serialized, 'application/octet-stream');
    const at = formatTimeNow();
    pendingSaveAsRef.current = false;
    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        env: normalizedEnv,
        sessionKey,
        fileHandle: null,
        fileName: targetName,
        isDirty: false,
        lastSaved: {
          target: targetName,
          at,
          mode: 'download',
          sizeBytes: bytesWritten,
        },
      };
    });
    setPasswordModalMode(null);
    const sizeLabel = formatBytes(bytesWritten);
    showToast(
      wasChange
        ? `Пароль обновлён, файл ${targetName} (${sizeLabel}) скачан`
        : `Зашифровано и скачано в ${targetName} (${sizeLabel})`,
      5000
    );
  };

  const performLock = () => {
    setConfirmingLock(false);
    setPendingSwitchEntry(null);
    setEditingEnv(null);
    setJsonEditorOpen(false);
    setPasswordModalMode(null);
    setActiveTab('matrix');
    setSession(null);
  };

  const handleLockClick = () => {
    if (!session) return;
    if (session.isDirty) {
      setConfirmingLock(true);
      return;
    }
    performLock();
  };

  useEffect(() => {
    if (!session) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!passwordModalMode) {
          void handleSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleSaveEditEnv = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEnv || !editingEnv.name.trim()) return;
    const trimmedName = editingEnv.name.trim();
    const trimmedDesc = editingEnv.description.trim();
    updateActiveEnv((env) => ({
      ...env,
      name: trimmedName,
      description: trimmedDesc || undefined,
    }));
    setEditingEnv(null);
    showToast(`Окружение обновлено: «${trimmedName}»`);
  };

  const activeEnv = session?.env ?? null;

  const hiddenPoolIds = useMemo(
    () => new Set((activeEnv?.pools ?? []).filter((p) => Boolean(p.hidden)).map((p) => p.id)),
    [activeEnv?.pools]
  );

  const visiblePools = useMemo(() => {
    const pools = activeEnv?.pools ?? [];
    return hideHidden ? pools.filter((p) => !p.hidden) : pools;
  }, [activeEnv?.pools, hideHidden]);

  const visibleRules = useMemo(() => {
    const rules = activeEnv?.rules ?? [];
    return hideHidden ? rules.filter((r) => !isRuleUsingHiddenPool(r, hiddenPoolIds)) : rules;
  }, [activeEnv?.rules, hiddenPoolIds, hideHidden]);

  const visibleEnv = useMemo<NetEnvironment | null>(() => {
    if (!activeEnv) return null;
    return hideHidden ? { ...activeEnv, pools: visiblePools, rules: visibleRules } : activeEnv;
  }, [activeEnv, hideHidden, visiblePools, visibleRules]);

  const allGroups = useMemo(() => {
    if (!activeEnv) return [];
    const set = new Set<string>();
    (activeEnv.groups || []).forEach((g) => {
      if (g.trim()) set.add(g.trim());
    });
    activeEnv.pools.forEach((p) => {
      if (p.group?.trim()) set.add(p.group.trim());
    });
    activeEnv.rules.forEach((r) => {
      if (r.group?.trim()) set.add(r.group.trim());
    });
    return Array.from(set);
  }, [activeEnv]);

  const visibleGroups = useMemo(() => {
    if (!activeEnv) return [];
    if (!hideHidden) return allGroups;
    const visibleSet = new Set<string>();
    visiblePools.forEach((p) => {
      if (p.group?.trim()) visibleSet.add(p.group.trim());
    });
    visibleRules.forEach((r) => {
      if (r.group?.trim()) visibleSet.add(r.group.trim());
    });
    const hiddenOnlySet = new Set<string>();
    activeEnv.pools.forEach((p) => {
      if (p.hidden && p.group?.trim() && !visibleSet.has(p.group.trim())) {
        hiddenOnlySet.add(p.group.trim());
      }
    });
    activeEnv.rules.forEach((r) => {
      if (
        isRuleUsingHiddenPool(r, hiddenPoolIds) &&
        r.group?.trim() &&
        !visibleSet.has(r.group.trim())
      ) {
        hiddenOnlySet.add(r.group.trim());
      }
    });
    (activeEnv.groups || []).forEach((g) => {
      const clean = g.trim();
      if (clean && !hiddenOnlySet.has(clean)) visibleSet.add(clean);
    });
    return Array.from(visibleSet);
  }, [activeEnv, allGroups, hideHidden, visiblePools, visibleRules, hiddenPoolIds]);

  const handleAddGroup = (groupName: string) => {
    const clean = groupName.trim();
    if (!clean) return;
    updateActiveEnv((env) => {
      const existing = env.groups || [];
      if (existing.some((g) => g.trim().toLowerCase() === clean.toLowerCase())) {
        return env;
      }
      return { ...env, groups: [...existing, clean] };
    });
  };

  const hiddenDirInput = (
    <input
      ref={dirInputRef}
      type="file"
      multiple
      {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
      className="hidden"
      onChange={(e) => {
        handleDirInputChange(e.target.files);
        e.target.value = '';
      }}
    />
  );

  // Locked state: show Unlock / Import screen
  if (!session || !activeEnv || !visibleEnv) {
    return (
      <>
        {hiddenDirInput}
        <UnlockScreen
          theme={theme}
          sessionFolder={sessionFolder}
          preselectedEntry={preselectedEntry}
          onConsumePreselectedEntry={() => setPreselectedEntry(null)}
          onPickFolder={() => void handlePickFolder()}
          onRefreshFolder={() => void handleRefreshFolder()}
          onClearFolder={handleClearFolder}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onUnlockEncrypted={({ env, sessionKey, fileName, relativePath, handle }) => {
            setSession({
              env,
              sessionKey,
              fileHandle: handle ?? null,
              fileName: toEncFileName(fileName),
              relativePath,
              sourceOrigin: 'file',
              isDirty: false,
            });
            setActiveTab('matrix');
            showToast(`Окружение «${env.name}» расшифровано в RAM`);
          }}
          onUnlockPlainJson={({ env, fileName, relativePath, sourceOrigin }) => {
            setSession({
              env,
              sessionKey: null,
              fileHandle: null,
              fileName: toEncFileName(fileName || defaultEncFileNameFromEnv(env)),
              relativePath,
              sourceOrigin,
              isDirty: true,
            });
            setActiveTab('matrix');
            showToast(
              sourceOrigin === 'created'
                ? `Создано «${env.name}» — при сохранении задайте пароль и выберите место сохранения .enc`
                : `Открыто «${env.name}» — при сохранении задайте пароль и выберите куда сохранить .enc`
            );
          }}
        />
        {toast && (
          <div className="no-print fixed bottom-5 right-5 z-50 rounded-lg border border-slate-700 bg-slate-900 dark:bg-slate-800 px-4 py-2.5 text-sm text-white shadow-lg">
            {toast}
          </div>
        )}
      </>
    );
  }

  const totalRules = visibleRules.length;
  const ignoredCount = visibleRules.filter((r) => r.ignored).length;
  const activeRules = visibleRules.filter((r) => !r.ignored);
  const activeTotal = activeRules.length;
  const doneCount = activeRules.filter((r) => r.done).length;
  const verifiedCount = activeRules.filter((r) => r.verified).length;
  const donePct = activeTotal ? Math.round((doneCount / activeTotal) * 100) : 0;
  const verifiedPct = activeTotal ? Math.round((verifiedCount / activeTotal) * 100) : 0;

  const effectiveTargetFile =
    session.fileHandle?.name || session.fileName || defaultEncFileNameFromEnv(activeEnv);

  return (
    <div className="min-h-screen flex flex-col">
      {hiddenDirInput}

      {/* Top Header */}
      <header className="no-print sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur">
        <div className="mx-auto max-w-[1720px] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
              <Network className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  NetMatrix
                </h1>
                <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  RAM · .enc
                </span>
                <span className="hidden sm:inline text-slate-300 dark:text-slate-700">|</span>
                <span className="truncate text-sm font-semibold text-indigo-700 dark:text-indigo-300 max-w-[260px]">
                  {activeEnv.name}
                </span>
                <button
                  onClick={() =>
                    setEditingEnv({
                      name: activeEnv.name,
                      description: activeEnv.description || '',
                    })
                  }
                  title="Переименовать / редактировать описание окружения"
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
              <p
                title={activeEnv.description?.trim() ? activeEnv.description.trim() : undefined}
                className="text-xs text-slate-500 dark:text-slate-400 truncate cursor-default"
              >
                {activeEnv.description?.trim()
                  ? activeEnv.description.trim().length > 60
                    ? `${activeEnv.description.trim().slice(0, 60).trimEnd()}…`
                    : activeEnv.description.trim()
                  : 'Матрица сетевой связности и проверки доступов'}
              </p>
            </div>
          </div>

          {/* Session & Security Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                if (sessionFolder) {
                  setSidebarOpen((v) => !v);
                } else {
                  void handlePickFolder();
                }
              }}
              title={
                sessionFolder
                  ? sidebarOpen
                    ? 'Скрыть дерево папки'
                    : 'Показать дерево папки'
                  : 'Открыть папку (сессионное дерево .enc/.json в RAM)'
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition-colors cursor-pointer ${
                sessionFolder && sidebarOpen
                  ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80'
              }`}
            >
              <FolderOpen className="w-4 h-4 text-amber-500" />
              <span className="hidden sm:inline">
                {sessionFolder ? sessionFolder.rootName : 'Папка'}
              </span>
            </button>

            <button
              onClick={() => setJsonEditorOpen(true)}
              title="Открыть встроенный редактор JSON в RAM (просмотр, копирование, редактирование)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
            >
              <FileJson className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span className="hidden sm:inline">JSON</span>
            </button>

            <button
              onClick={() => void handleSave()}
              disabled={isSaving}
              title={
                session.sessionKey
                  ? `Зашифровать со свежим IV и сохранить в ${effectiveTargetFile} (Ctrl+S)`
                  : `Задать пароль и сохранить в ${effectiveTargetFile} (Ctrl+S)`
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white shadow-xs hover:bg-emerald-500 cursor-pointer disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span className="hidden sm:inline">
                {session.isDirty ? 'Сохранить*' : 'Сохранить'}
              </span>
            </button>

            <button
              onClick={() => setPasswordModalMode(session.sessionKey ? 'change' : 'set')}
              title={
                session.sessionKey
                  ? 'Сменить пароль (новые salt и IV + сохранение .enc)'
                  : 'Задать пароль и зашифровать окружение в .enc'
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
            >
              <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span className="hidden md:inline">
                {session.sessionKey ? 'Сменить пароль' : 'Задать пароль'}
              </span>
            </button>

            <button
              onClick={handleLockClick}
              title="Заблокировать: очистить данные и ключ из RAM и вернуться к экрану входа"
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/40 px-2.5 py-1.5 text-sm font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/80 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              <span className="hidden sm:inline">Заблокировать</span>
            </button>

            <button
              onClick={() => setHideHidden((v) => !v)}
              title={
                hideHidden
                  ? 'Скрытые пулы и их связи скрыты (нажмите, чтобы показать)'
                  : 'Скрыть скрытые пулы и их связи (режим показа)'
              }
              aria-pressed={hideHidden}
              className={`rounded-lg border p-1.5 transition-colors cursor-pointer ${
                hideHidden
                  ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/60'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/80'
              }`}
            >
              {hideHidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>

            <button
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              title={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-600 dark:text-amber-300 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Navigation Tabs + Progress */}
        <div className="mx-auto max-w-[1720px] px-4 sm:px-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800">
          <nav className="flex gap-1 -mb-px">
            <TabButton
              active={activeTab === 'matrix'}
              onClick={() => setActiveTab('matrix')}
              icon={<Table2 className="w-4 h-4" />}
              label={`Матрица связности (${totalRules})`}
            />
            <TabButton
              active={activeTab === 'pools'}
              onClick={() => setActiveTab('pools')}
              icon={<Layers className="w-4 h-4" />}
              label={`Пулы и хосты (${visiblePools.length})`}
            />
            <TabButton
              active={activeTab === 'map'}
              onClick={() => setActiveTab('map')}
              icon={<Share2 className="w-4 h-4" />}
              label="Карта"
            />
            <TabButton
              active={activeTab === 'export'}
              onClick={() => setActiveTab('export')}
              icon={<FileOutput className="w-4 h-4" />}
              label="Матрица"
            />
          </nav>

          {/* Compact progress indicator */}
          <div className="flex items-center gap-4 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-slate-500 dark:text-slate-400">К исполнению:</span>
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                {doneCount}/{activeTotal}
              </span>
              <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all"
                  style={{ width: `${donePct}%` }}
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-500 dark:text-slate-400">Доступ есть:</span>
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                {verifiedCount}/{activeTotal}
              </span>
              <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${verifiedPct}%` }}
                />
              </div>
            </div>
            {ignoredCount > 0 && (
              <span className="text-slate-400 dark:text-slate-500">
                Игнор:{' '}
                <span className="font-semibold text-slate-500 dark:text-slate-400">
                  {ignoredCount}
                </span>
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1720px] flex-1 px-4 sm:px-6 py-5 space-y-4">
        {/* Session Security & Save Target Bar */}
            <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 px-3.5 py-2 text-xs shadow-xs">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {session.sessionKey ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                )}
                <span className="text-slate-500 dark:text-slate-400">Файл .enc:</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
                  {session.relativePath || effectiveTargetFile}
                </span>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    session.sessionKey && session.fileHandle
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                      : session.sessionKey
                      ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                      : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {session.fileHandle
                    ? 'AES-256-GCM · прямая перезапись файла'
                    : isFileSystemAccessAvailable()
                    ? session.sessionKey
                      ? 'AES-256-GCM · выбор места при сохранении'
                      : 'Новый / без пароля · выбор места при сохранении'
                    : isFileProtocol()
                    ? 'режим file:// · скачивание (для перезаписи нужен localhost)'
                    : session.sessionKey
                    ? 'AES-256-GCM · скачивание .enc'
                    : 'Без пароля · сохранится в .enc'}
                </span>
                {session.fileHandle && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleSave({ forceSaveAs: true })}
                    title="Сохранить зашифрованную копию в другое место или под другим именем"
                    className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                  >
                    Сохранить как…
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                {session.isDirty && (
                  <span className="font-medium text-amber-600 dark:text-amber-400">
                    • Есть несохранённые изменения в RAM
                  </span>
                )}
                {session.lastSaved ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                    Сохранено в {session.lastSaved.target}
                    {session.lastSaved.sizeBytes
                      ? ` · ${formatBytes(session.lastSaved.sizeBytes)}`
                      : ''}{' '}
                    ({session.lastSaved.at})
                  </span>
                ) : (
                  <span>Данные хранятся только в RAM</span>
                )}
              </div>
            </div>

            {activeTab === 'matrix' && (
              <MatrixView
                envId={activeEnv.id}
                pools={activeEnv.pools}
                rules={activeEnv.rules}
                groups={visibleGroups}
                hideHidden={hideHidden}
                onChange={(rules) => updateActiveEnv((env) => ({ ...env, rules }))}
                onAddGroup={handleAddGroup}
              />
            )}
            {activeTab === 'pools' && (
              <PoolsView
                pools={activeEnv.pools}
                groups={allGroups}
                hideHidden={hideHidden}
                onChange={(pools) => updateActiveEnv((env) => ({ ...env, pools }))}
                onAddGroup={handleAddGroup}
              />
            )}
            {activeTab === 'map' && (
              <MapView
                env={visibleEnv}
                savedLayout={activeEnv.layout}
                groups={visibleGroups}
                onLayoutChange={(nextLayout) =>
                  updateActiveEnv((env) => ({ ...env, layout: nextLayout }))
                }
              />
            )}
        {activeTab === 'export' && (
          <ExportView
            env={visibleEnv}
            fullEnv={activeEnv}
            onSaveEnc={() => void handleSave()}
          />
        )}
      </main>

      {/* Slide-over Session Folder Drawer (overlay, does not reflow content) */}
      {sessionFolder && (
        <div
          className={`no-print fixed inset-0 z-40 transition-opacity duration-300 ease-in-out ${
            sidebarOpen
              ? 'opacity-100 pointer-events-auto'
              : 'opacity-0 pointer-events-none'
          }`}
          aria-hidden={!sidebarOpen}
        >
          <div
            onClick={() => setSidebarOpen(false)}
            className="absolute inset-0 bg-slate-950/45 backdrop-blur-[1px]"
          />
          <aside
            className={`absolute inset-y-0 left-0 w-80 max-w-[85vw] border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl transform transition-transform duration-300 ease-in-out ${
              sidebarOpen ? 'translate-x-0' : '-translate-x-full'
            }`}
          >
            <SessionFolderTree
              folder={sessionFolder}
              activeRelativePath={session.relativePath}
              onSelectEntry={handleSidebarSelectEntry}
              onRefresh={() => void handleRefreshFolder()}
              onChangeFolder={() => void handlePickFolder()}
              onClearFolder={handleClearFolder}
              onCloseDrawer={() => setSidebarOpen(false)}
              compact
            />
          </aside>
        </div>
      )}

      {/* Edit / Rename Environment Modal */}
      {editingEnv && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          onClick={() => setEditingEnv(null)}
        >
          <form
            onSubmit={handleSaveEditEnv}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Редактировать окружение
              </h3>
              <button
                type="button"
                onClick={() => setEditingEnv(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Название сервиса / площадки *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={editingEnv.name}
                  onChange={(e) => setEditingEnv({ ...editingEnv, name: e.target.value })}
                  placeholder="Например: Kubernetes Prod"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Описание (опционально)
                </label>
                <input
                  type="text"
                  value={editingEnv.description}
                  onChange={(e) => setEditingEnv({ ...editingEnv, description: e.target.value })}
                  placeholder="Краткое описание окружения"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/70 rounded-md px-2.5 py-1.5 break-all">
                ID конфигурации: {activeEnv.id}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingEnv(null)}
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

      {/* In-Memory JSON Editor Modal */}
      {jsonEditorOpen && (
        <JsonEditorModal
          env={activeEnv}
          onApply={(nextEnv) => {
            setSession((prev) => (prev ? { ...prev, env: nextEnv, isDirty: true } : prev));
            setJsonEditorOpen(false);
            showToast('JSON применён в RAM (не забудьте сохранить .enc)');
          }}
          onClose={() => setJsonEditorOpen(false)}
        />
      )}

      {/* Set / Change Password Modal */}
      {passwordModalMode && (
        <PasswordModal
          mode={passwordModalMode}
          targetFileName={effectiveTargetFile}
          onConfirm={handlePasswordModalConfirm}
          onCancel={() => {
            pendingSaveAsRef.current = false;
            setPasswordModalMode(null);
          }}
        />
      )}

      {/* Confirm Switch File with Unsaved Changes */}
      {pendingSwitchEntry && (
        <ConfirmModal
          title="Переключиться без сохранения?"
          message="В текущем окружении есть несохранённые изменения. При переключении на другой файл они будут потеряны."
          detail={`Открыть: ${pendingSwitchEntry.relativePath}`}
          confirmLabel="Переключиться"
          onConfirm={() => void performSwitchToEntry(pendingSwitchEntry)}
          onCancel={() => setPendingSwitchEntry(null)}
        />
      )}

      {/* Confirm Lock with Unsaved Changes */}
      {confirmingLock && (
        <ConfirmModal
          title="Заблокировать без сохранения?"
          message="В оперативной памяти есть несохранённые изменения. После блокировки данные и ключ шифрования будут полностью удалены из RAM."
          detail={`Файл: ${effectiveTargetFile}`}
          confirmLabel="Заблокировать"
          onConfirm={performLock}
          onCancel={() => setConfirmingLock(false)}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="no-print fixed bottom-5 right-5 z-50 rounded-lg border border-slate-700 bg-slate-900 dark:bg-slate-800 px-4 py-2.5 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
        active
          ? 'border-indigo-600 dark:border-indigo-400 text-indigo-600 dark:text-indigo-400'
          : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}
