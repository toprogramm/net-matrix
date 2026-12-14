import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Network,
  Upload,
  FolderOpen,
  RefreshCw,
  Save,
  Plus,
  Pencil,
  Trash2,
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
} from 'lucide-react';
import { ConnectivityRule, NetEnvironment, NodePosition } from './types';
import { BUILT_IN_ENVIRONMENTS, BUILT_IN_FILE_NAMES } from './data/citrixPreset';
import { MatrixView } from './components/MatrixView';
import { PoolsView } from './components/PoolsView';
import { MapView } from './components/MapView';
import { ExportView } from './components/ExportView';
import { ConfirmModal } from './components/ConfirmModal';
import { ImportConflict, ImportConflictModal } from './components/ImportConflictModal';
import { downloadTextFile } from './utils/export';
import {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  loadStoredHandles,
  pickDirectoryHandle,
  pickJsonFileWithHandle,
  pickSaveJsonHandle,
  readJsonFilesFromDirectory,
  removeStoredFileHandle,
  saveJsonInDirectory,
  saveJsonToHandle,
  saveStoredDirHandle,
  saveStoredFileHandle,
} from './utils/fileAccess';

const STORAGE_KEY = 'netmatrix_environments_v1';
const THEME_KEY = 'netmatrix_theme_v1';
const HIDE_HIDDEN_KEY = 'netmatrix_hide_hidden_v1';
const FILE_NAMES_KEY = 'netmatrix_filenames_v1';
const FILE_FOLDERS_KEY = 'netmatrix_filefolders_v1';

function isRuleUsingHiddenPool(rule: ConnectivityRule, hiddenPoolIds: Set<string>): boolean {
  return Boolean(
    (rule.source.poolId && hiddenPoolIds.has(rule.source.poolId)) ||
      (rule.destination.poolId && hiddenPoolIds.has(rule.destination.poolId))
  );
}

function generateEnvId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `env-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

type Tab = 'matrix' | 'pools' | 'map' | 'export';

function loadInitialFileNames(): Record<string, string> {
  try {
    const raw = localStorage.getItem(FILE_NAMES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return { ...BUILT_IN_FILE_NAMES, ...parsed };
      }
    }
  } catch {
    // ignore
  }
  return { ...BUILT_IN_FILE_NAMES };
}

function loadInitialFileFolders(): Record<string, string> {
  const builtInFolders = Object.fromEntries(
    Object.keys(BUILT_IN_FILE_NAMES).map((id) => [id, 'net_environments'])
  );
  try {
    const raw = localStorage.getItem(FILE_FOLDERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return { ...builtInFolders, ...parsed };
      }
    }
  } catch {
    // ignore
  }
  return builtInFolders;
}

function loadInitialTheme(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'dark';
}

function loadInitialHideHidden(): boolean {
  try {
    return localStorage.getItem(HIDE_HIDDEN_KEY) === 'true';
  } catch {
    // ignore
  }
  return false;
}

function loadInitialEnvironments(): NetEnvironment[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Автодискавери: добавляем новые встроенные окружения из net_environments/, которых ещё нет в localStorage
        const existingIds = new Set(parsed.map((e: NetEnvironment) => e.id));
        const missing = BUILT_IN_ENVIRONMENTS.filter((e) => !existingIds.has(e.id));
        return [...parsed, ...missing];
      }
    }
  } catch {
    // ignore storage errors
  }
  return BUILT_IN_ENVIRONMENTS.length > 0
    ? BUILT_IN_ENVIRONMENTS
    : [
        {
          id: 'default-env',
          name: 'Новое окружение',
          updatedAt: new Date().toISOString(),
          pools: [],
          rules: [],
        },
      ];
}

export default function App() {
  const [environments, setEnvironments] = useState<NetEnvironment[]>(loadInitialEnvironments);
  const [activeEnvId, setActiveEnvId] = useState<string>(() => loadInitialEnvironments()[0].id);
  const [activeTab, setActiveTab] = useState<Tab>('matrix');
  const [creatingEnv, setCreatingEnv] = useState(false);
  const [editingEnv, setEditingEnv] = useState<{ name: string; description: string } | null>(null);
  const [confirmingDeleteEnv, setConfirmingDeleteEnv] = useState(false);
  const [importConflictQueue, setImportConflictQueue] = useState<ImportConflict[]>([]);
  const [newEnvName, setNewEnvName] = useState('');
  const [newEnvDesc, setNewEnvDesc] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(loadInitialTheme);
  const [hideHidden, setHideHidden] = useState<boolean>(loadInitialHideHidden);
  const [dirHandle, setDirHandle] = useState<FileSystemDirectoryHandleLike | null>(null);
  const [fileHandles, setFileHandles] = useState<Record<string, FileSystemFileHandleLike>>({});
  const [fileNames, setFileNames] = useState<Record<string, string>>(loadInitialFileNames);
  const [fileFolders, setFileFolders] = useState<Record<string, string>>(loadInitialFileFolders);
  const [lastSavedMap, setLastSavedMap] = useState<Record<string, { target: string; at: string }>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dirInputRef = useRef<HTMLInputElement>(null);

  const activeEnv = environments.find((e) => e.id === activeEnvId) || environments[0];
  const activeHandle = fileHandles[activeEnv.id];
  const activeFileName = activeHandle?.name || fileNames[activeEnv.id];
  const fallbackFileName = `${activeEnv.name.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-')}.json`;
  const effectiveTargetFile = activeFileName || fallbackFileName;
  const effectiveFolderName =
    fileFolders[activeEnv.id] || (!activeHandle && dirHandle ? dirHandle.name : undefined);
  const lastSavedInfo = lastSavedMap[activeEnv.id];

  useEffect(() => {
    void loadStoredHandles().then(({ dirHandle: savedDir, fileHandles: savedFiles }) => {
      if (savedDir) setDirHandle(savedDir);
      if (Object.keys(savedFiles).length > 0) {
        setFileHandles((prev) => ({ ...savedFiles, ...prev }));
      }
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(FILE_NAMES_KEY, JSON.stringify(fileNames));
    } catch {
      // ignore
    }
  }, [fileNames]);

  useEffect(() => {
    try {
      localStorage.setItem(FILE_FOLDERS_KEY, JSON.stringify(fileFolders));
    } catch {
      // ignore
    }
  }, [fileFolders]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(HIDE_HIDDEN_KEY, String(hideHidden));
    } catch {
      // ignore
    }
  }, [hideHidden]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(environments));
    } catch {
      // ignore quota errors
    }
  }, [environments]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const updateActiveEnv = (updater: (env: NetEnvironment) => NetEnvironment) => {
    setEnvironments((prev) =>
      prev.map((e) =>
        e.id === activeEnv.id ? { ...updater(e), updatedAt: new Date().toISOString() } : e
      )
    );
  };

  const markSaved = (envId: string, target: string) => {
    const at = new Date().toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setLastSavedMap((prev) => ({ ...prev, [envId]: { target, at } }));
  };

  const handleSaveJson = async () => {
    const needsHiddenNormalization = activeEnv.pools.some((p) => typeof p.hidden !== 'boolean');
    const normalizedEnv: NetEnvironment = needsHiddenNormalization
      ? {
          ...activeEnv,
          pools: activeEnv.pools.map((p) => ({
            ...p,
            hidden: Boolean(p.hidden),
          })),
        }
      : activeEnv;

    if (needsHiddenNormalization) {
      setEnvironments((prev) =>
        prev.map((e) => (e.id === normalizedEnv.id ? normalizedEnv : e))
      );
    }

    const json = JSON.stringify(normalizedEnv, null, 2);
    const targetName = effectiveTargetFile;

    // 1. Если файл уже привязан — пишем прямо в него на диск
    if (activeHandle) {
      const ok = await saveJsonToHandle(activeHandle, json);
      if (ok) {
        const displayTarget = fileFolders[activeEnv.id]
          ? `${fileFolders[activeEnv.id]}/${activeHandle.name}`
          : activeHandle.name;
        markSaved(activeEnv.id, displayTarget);
        showToast(`Сохранено в ${displayTarget}`);
        return;
      }
    }

    // 2. Если привязана папка net_environments — создаём/пишем файл прямо в неё
    if (dirHandle) {
      const createdHandle = await saveJsonInDirectory(dirHandle, targetName, json);
      if (createdHandle) {
        setFileHandles((prev) => ({ ...prev, [activeEnv.id]: createdHandle }));
        setFileNames((prev) => ({ ...prev, [activeEnv.id]: createdHandle.name }));
        setFileFolders((prev) => ({ ...prev, [activeEnv.id]: dirHandle.name }));
        void saveStoredFileHandle(activeEnv.id, createdHandle);
        const displayTarget = `${dirHandle.name}/${createdHandle.name}`;
        markSaved(activeEnv.id, displayTarget);
        showToast(`Сохранено в ${displayTarget}`);
        return;
      }
    }

    // 3. Пробуем выбрать файл через File System Access API (Chrome/Edge)
    const picked = await pickSaveJsonHandle(targetName);
    if (picked === null) return; // пользователь отменил
    if (picked !== 'unsupported') {
      const ok = await saveJsonToHandle(picked, json);
      if (ok) {
        setFileHandles((prev) => ({ ...prev, [activeEnv.id]: picked }));
        setFileNames((prev) => ({ ...prev, [activeEnv.id]: picked.name }));
        void saveStoredFileHandle(activeEnv.id, picked);
        markSaved(activeEnv.id, picked.name);
        showToast(`Сохранено в ${picked.name} (дальше «Сохранить» пишет прямо туда)`);
        return;
      }
    }

    // 4. Fallback — обычное скачивание JSON
    downloadTextFile(targetName, json, 'application/json;charset=utf-8');
    markSaved(activeEnv.id, targetName);
    showToast(`Конфиг «${activeEnv.name}» сохранён как ${targetName}`);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveJson();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const parseJsonFile = async (
    file: File
  ): Promise<NetEnvironment | null> => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !Array.isArray(parsed.pools) ||
        !Array.isArray(parsed.rules)
      ) {
        return null;
      }
      const rawId = typeof parsed.id === 'string' ? parsed.id.trim() : '';
      let parsedLayout: Record<string, NodePosition> | undefined;
      if (parsed.layout && typeof parsed.layout === 'object' && !Array.isArray(parsed.layout)) {
        const cleanLayout: Record<string, NodePosition> = {};
        for (const [k, v] of Object.entries(parsed.layout)) {
          if (
            v &&
            typeof v === 'object' &&
            typeof (v as NodePosition).x === 'number' &&
            typeof (v as NodePosition).y === 'number' &&
            Number.isFinite((v as NodePosition).x) &&
            Number.isFinite((v as NodePosition).y)
          ) {
            cleanLayout[k] = { x: (v as NodePosition).x, y: (v as NodePosition).y };
          }
        }
        if (Object.keys(cleanLayout).length > 0) {
          parsedLayout = cleanLayout;
        }
      }
      return {
        id: rawId || generateEnvId(),
        name: parsed.name || file.name.replace(/\.json$/i, ''),
        description: parsed.description || '',
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        groups: Array.isArray(parsed.groups)
          ? parsed.groups.filter((g: unknown): g is string => typeof g === 'string' && Boolean(g.trim()))
          : undefined,
        pools: parsed.pools,
        rules: parsed.rules,
        layout: parsedLayout,
      };
    } catch {
      return null;
    }
  };

  const processImportedBatch = (
    items: {
      env: NetEnvironment;
      fileName: string;
      folderName?: string;
      handle?: FileSystemFileHandleLike;
    }[],
    folderName?: string
  ) => {
    const workingEnvs = [...environments];
    const toCreate: {
      env: NetEnvironment;
      fileName: string;
      folderName?: string;
      handle?: FileSystemFileHandleLike;
    }[] = [];
    const conflicts: ImportConflict[] = [];

    for (const item of items) {
      const sameIdEnv = workingEnvs.find((e) => e.id === item.env.id);
      if (sameIdEnv) {
        conflicts.push({
          kind: 'same-id',
          imported: item.env,
          existing: sameIdEnv,
          fileName: item.fileName,
          handle: item.handle,
        });
        continue;
      }

      const normalizedName = item.env.name.trim().toLowerCase();
      const sameNameEnv = workingEnvs.find(
        (e) => e.name.trim().toLowerCase() === normalizedName
      );
      if (sameNameEnv) {
        conflicts.push({
          kind: 'same-name',
          imported: item.env,
          existing: sameNameEnv,
          fileName: item.fileName,
          handle: item.handle,
        });
        continue;
      }

      toCreate.push(item);
      workingEnvs.push(item.env);
    }

    if (toCreate.length > 0) {
      setEnvironments((prev) => [...prev, ...toCreate.map((i) => i.env)]);
      setFileNames((prev) => {
        const next = { ...prev };
        for (const item of toCreate) {
          next[item.env.id] = item.handle?.name || item.fileName;
        }
        return next;
      });
      setFileFolders((prev) => {
        const next = { ...prev };
        for (const item of toCreate) {
          const itemFolder = item.folderName || folderName;
          if (itemFolder) {
            next[item.env.id] = itemFolder;
          }
        }
        return next;
      });
      setFileHandles((prev) => {
        const next = { ...prev };
        for (const item of toCreate) {
          if (item.handle) {
            next[item.env.id] = item.handle;
            void saveStoredFileHandle(item.env.id, item.handle);
          }
        }
        return next;
      });
      setActiveEnvId(toCreate[0].env.id);

      if (folderName) {
        showToast(
          conflicts.length > 0
            ? `Папка «${folderName}»: добавлено новых — ${toCreate.length}, требуют решения — ${conflicts.length}`
            : `Папка «${folderName}»: добавлено проектов — ${toCreate.length}`
        );
      } else if (toCreate.length === 1) {
        const only = toCreate[0];
        showToast(
          only.handle
            ? `Создано окружение «${only.env.name}» (${only.handle.name})`
            : `Создано новое окружение «${only.env.name}»`
        );
      } else {
        showToast(`Добавлено новых окружений: ${toCreate.length}`);
      }
    }

    if (conflicts.length > 0) {
      setImportConflictQueue((prev) => [...prev, ...conflicts]);
    }
  };

  const loadFromDirectoryHandle = async (handle: FileSystemDirectoryHandleLike) => {
    const entries = await readJsonFilesFromDirectory(handle);
    const loaded: {
      env: NetEnvironment;
      fileName: string;
      folderName?: string;
      handle: FileSystemFileHandleLike;
    }[] = [];

    for (const entry of entries) {
      const env = await parseJsonFile(entry.file);
      if (env) {
        loaded.push({
          env,
          fileName: entry.handle.name,
          folderName: handle.name,
          handle: entry.handle,
        });
      }
    }

    if (loaded.length === 0) {
      showToast(`В папке «${handle.name}» не найдено подходящих JSON-конфигов`);
      return;
    }

    processImportedBatch(loaded, handle.name);
  };

  const handleOpenFolderClick = async () => {
    const picked = await pickDirectoryHandle();
    if (picked === null) return;
    if (picked !== 'unsupported') {
      setDirHandle(picked);
      void saveStoredDirHandle(picked);
      await loadFromDirectoryHandle(picked);
      return;
    }
    dirInputRef.current?.click();
  };

  const handleDirInputChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const loaded: { env: NetEnvironment; fileName: string; folderName?: string }[] = [];
    let detectedFolder: string | undefined;
    for (const file of Array.from(files)) {
      if (!file.name.toLowerCase().endsWith('.json')) continue;
      const env = await parseJsonFile(file);
      if (env) {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
        const folder = rel.includes('/') ? rel.split('/')[0] : undefined;
        if (folder && !detectedFolder) detectedFolder = folder;
        loaded.push({ env, fileName: file.name, folderName: folder });
      }
    }
    if (loaded.length === 0) {
      showToast('В выбранной папке не найдено подходящих JSON-конфигов');
      return;
    }
    processImportedBatch(loaded, detectedFolder || 'выбранная папка');
  };

  const handleOpenJsonClick = async () => {
    const res = await pickJsonFileWithHandle();
    if (res === null) return; // пользователь отменил
    if (res !== 'unsupported') {
      importJsonFile(res.file, res.handle);
      return;
    }
    fileInputRef.current?.click();
  };

  const applyImportedEnv = (
    env: NetEnvironment,
    mode: 'create' | 'replace',
    fileName: string,
    handle?: FileSystemFileHandleLike
  ) => {
    setEnvironments((prev) => {
      if (mode === 'replace') {
        return prev.map((e) => (e.id === env.id ? env : e));
      }
      return [...prev, env];
    });
    setActiveEnvId(env.id);
    setFileNames((prev) => ({ ...prev, [env.id]: handle?.name || fileName }));
    if (handle) {
      setFileHandles((prev) => ({ ...prev, [env.id]: handle }));
      void saveStoredFileHandle(env.id, handle);
      showToast(
        mode === 'replace'
          ? `Обновлено окружение «${env.name}» (${handle.name})`
          : `Создано окружение «${env.name}» (${handle.name})`
      );
    } else {
      showToast(
        mode === 'replace'
          ? `Обновлено окружение «${env.name}»`
          : `Создано новое окружение «${env.name}»`
      );
    }
  };

  const importJsonFile = (file: File, handle?: FileSystemFileHandleLike) => {
    void parseJsonFile(file).then((imported) => {
      if (!imported) {
        alert('Неверный формат JSON: ожидаются поля name, pools[] и rules[].');
        return;
      }
      processImportedBatch([
        { env: imported, fileName: handle?.name || file.name, handle },
      ]);
    });
  };

  const currentImportConflict = importConflictQueue[0] || null;

  const shiftImportConflict = () => {
    setImportConflictQueue((prev) => prev.slice(1));
  };

  const handleResolveImportReplace = () => {
    if (!currentImportConflict || currentImportConflict.kind !== 'same-id') return;
    applyImportedEnv(
      currentImportConflict.imported,
      'replace',
      currentImportConflict.fileName,
      currentImportConflict.handle
    );
    shiftImportConflict();
  };

  const handleResolveImportCreateNew = (chosenName: string) => {
    if (!currentImportConflict) return;
    const isSameId = currentImportConflict.kind === 'same-id';
    const nextEnv: NetEnvironment = {
      ...currentImportConflict.imported,
      // При конфликте ID обязательно перегенерируем уникальный ID; при разном ID оставляем его
      id: isSameId ? generateEnvId() : currentImportConflict.imported.id,
      name: chosenName.trim() || currentImportConflict.imported.name,
      updatedAt: new Date().toISOString(),
    };

    // Если это переименованный файл (имя отличается от привязанного к существующему окружению),
    // можно привязать handle к новому окружению; если это тот же файл — не перехватываем handle.
    const existingHandleName =
      isSameId ? fileHandles[currentImportConflict.existing.id]?.name : undefined;
    const shouldBindHandle =
      Boolean(currentImportConflict.handle) &&
      (!isSameId || existingHandleName !== currentImportConflict.handle?.name);

    applyImportedEnv(
      nextEnv,
      'create',
      currentImportConflict.fileName,
      shouldBindHandle ? currentImportConflict.handle : undefined
    );
    shiftImportConflict();
  };

  const handleCreateEnv = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEnvName.trim()) return;
    const created: NetEnvironment = {
      id: generateEnvId(),
      name: newEnvName.trim(),
      description: newEnvDesc.trim() || undefined,
      updatedAt: new Date().toISOString(),
      pools: [],
      rules: [],
    };
    setEnvironments((prev) => [...prev, created]);
    setActiveEnvId(created.id);
    setNewEnvName('');
    setNewEnvDesc('');
    setCreatingEnv(false);
    setActiveTab('pools');
    showToast(`Создано окружение «${created.name}»`);
  };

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
    showToast(`Окружение переименовано в «${trimmedName}»`);
  };

  const handleDeleteEnvClick = () => {
    if (environments.length <= 1) {
      alert('Нельзя удалить последнее окружение.');
      return;
    }
    setConfirmingDeleteEnv(true);
  };

  const confirmDeleteEnv = () => {
    if (environments.length <= 1) {
      setConfirmingDeleteEnv(false);
      return;
    }
    const deletedId = activeEnv.id;
    const deletedName = activeEnv.name;
    const remaining = environments.filter((e) => e.id !== deletedId);
    setEnvironments(remaining);
    setActiveEnvId(remaining[0].id);
    setFileHandles((prev) => {
      const next = { ...prev };
      delete next[deletedId];
      return next;
    });
    setFileNames((prev) => {
      const next = { ...prev };
      delete next[deletedId];
      return next;
    });
    setFileFolders((prev) => {
      const next = { ...prev };
      delete next[deletedId];
      return next;
    });
    void removeStoredFileHandle(deletedId);
    setConfirmingDeleteEnv(false);
    showToast(`Удалено окружение «${deletedName}»`);
  };

  const hiddenPoolIds = useMemo(
    () => new Set(activeEnv.pools.filter((p) => Boolean(p.hidden)).map((p) => p.id)),
    [activeEnv.pools]
  );

  const visiblePools = useMemo(
    () => (hideHidden ? activeEnv.pools.filter((p) => !p.hidden) : activeEnv.pools),
    [activeEnv.pools, hideHidden]
  );

  const visibleRules = useMemo(
    () =>
      hideHidden
        ? activeEnv.rules.filter((r) => !isRuleUsingHiddenPool(r, hiddenPoolIds))
        : activeEnv.rules,
    [activeEnv.rules, hiddenPoolIds, hideHidden]
  );

  const visibleEnv = useMemo<NetEnvironment>(
    () =>
      hideHidden
        ? { ...activeEnv, pools: visiblePools, rules: visibleRules }
        : activeEnv,
    [activeEnv, hideHidden, visiblePools, visibleRules]
  );

  // Все группы текущего окружения (явно добавленные + из пулов + из правил)
  const allGroups = useMemo(() => {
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
  }, [activeEnv.groups, activeEnv.pools, activeEnv.rules]);

  // Группы, видимые в текущем режиме (при скрытии не показываем группы, которые есть только у скрытых пулов/правил)
  const visibleGroups = useMemo(() => {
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
      if (isRuleUsingHiddenPool(r, hiddenPoolIds) && r.group?.trim() && !visibleSet.has(r.group.trim())) {
        hiddenOnlySet.add(r.group.trim());
      }
    });
    (activeEnv.groups || []).forEach((g) => {
      const clean = g.trim();
      if (clean && !hiddenOnlySet.has(clean)) visibleSet.add(clean);
    });
    return Array.from(visibleSet);
  }, [allGroups, hideHidden, visiblePools, visibleRules, activeEnv.pools, activeEnv.rules, activeEnv.groups, hiddenPoolIds]);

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

  // Stats (игнорируемые правила и скрытые связи при включённом режиме скрытия не участвуют в прогрессе)
  const totalRules = visibleRules.length;
  const ignoredCount = visibleRules.filter((r) => r.ignored).length;
  const activeRules = visibleRules.filter((r) => !r.ignored);
  const activeTotal = activeRules.length;
  const doneCount = activeRules.filter((r) => r.done).length;
  const verifiedCount = activeRules.filter((r) => r.verified).length;
  const donePct = activeTotal ? Math.round((doneCount / activeTotal) * 100) : 0;
  const verifiedPct = activeTotal ? Math.round((verifiedCount / activeTotal) * 100) : 0;

  return (
    <div
      className="min-h-screen flex flex-col"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files?.[0];
        if (file && file.name.toLowerCase().endsWith('.json')) {
          importJsonFile(file);
        }
      }}
    >
      {/* Top Header */}
      <header className="no-print sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur">
        <div className="mx-auto max-w-[1720px] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
              <Network className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">NetMatrix</h1>
                <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  local JSON
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Матрица сетевой связности и проверки доступов</p>
            </div>
          </div>

          {/* Environment Switcher + JSON controls */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeEnv.id}
              onChange={(e) => setActiveEnvId(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-800 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              {environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.name}
                </option>
              ))}
            </select>

            <button
              onClick={() =>
                setEditingEnv({
                  name: activeEnv.name,
                  description: activeEnv.description || '',
                })
              }
              title="Переименовать / редактировать текущее окружение"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
            >
              <Pencil className="w-4 h-4" />
            </button>

            <button
              onClick={() => setCreatingEnv(true)}
              title="Создать новое окружение"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Новое</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) importJsonFile(file);
                e.target.value = '';
              }}
            />
            <input
              ref={dirInputRef}
              type="file"
              accept=".json,application/json"
              multiple
              {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
              className="hidden"
              onChange={(e) => {
                void handleDirInputChange(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              onClick={() => void handleOpenFolderClick()}
              title="Открыть папку net_environments — автоматически найдёт все .json файлы"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
            >
              <FolderOpen className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span className="hidden sm:inline">
                {dirHandle ? dirHandle.name : 'Папка'}
              </span>
            </button>

            {dirHandle && (
              <button
                onClick={() => void loadFromDirectoryHandle(dirHandle)}
                title={`Пересканировать папку «${dirHandle.name}» и подхватить новые .json`}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}

            <button
              onClick={() => void handleOpenJsonClick()}
              title="Открыть один JSON-файл с диска (можно также перетащить файл в окно)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span className="hidden md:inline">Файл</span>
            </button>

            <button
              onClick={() => void handleSaveJson()}
              title={
                activeHandle
                  ? `Сохранить прямо в ${activeHandle.name} (Ctrl+S)`
                  : 'Сохранить окружение в JSON-файл (Ctrl+S)'
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white shadow-xs hover:bg-emerald-500 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span className="hidden sm:inline">
                {activeHandle ? `Сохранить (${activeHandle.name})` : 'Сохранить JSON'}
              </span>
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

            {environments.length > 1 && (
              <button
                onClick={handleDeleteEnvClick}
                title="Удалить текущее окружение"
                className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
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
                Игнор: <span className="font-semibold text-slate-500 dark:text-slate-400">{ignoredCount}</span>
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1720px] flex-1 px-4 sm:px-6 py-5 space-y-4">
        {/* Save Target / File Location Bar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 px-3.5 py-2 text-xs shadow-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <FileJson className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="text-slate-500 dark:text-slate-400">Сохранение JSON:</span>
            {effectiveFolderName ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800/60 px-2 py-0.5 font-mono text-amber-800 dark:text-amber-300">
                <FolderOpen className="w-3 h-3" />
                {effectiveFolderName}
              </span>
            ) : (
              <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-500 dark:text-slate-400">
                папка не выбрана
              </span>
            )}
            <span className="text-slate-400 dark:text-slate-600">/</span>
            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
              {effectiveTargetFile}
            </span>
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                activeHandle || dirHandle
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              {activeHandle
                ? 'прямая перезапись'
                : dirHandle
                ? 'запись в папку'
                : 'выбор файла / скачивание'}
            </span>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            {lastSavedInfo ? (
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                Сохранено в {lastSavedInfo.target} ({lastSavedInfo.at})
              </span>
            ) : (
              <span>Правки в браузере сохраняются в localStorage</span>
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
            theme={theme}
            onLayoutChange={(nextLayout) => updateActiveEnv((env) => ({ ...env, layout: nextLayout }))}
          />
        )}
        {activeTab === 'export' && (
          <ExportView env={visibleEnv} onExportJson={() => void handleSaveJson()} />
        )}
      </main>

      {/* Create Environment Modal */}
      {creatingEnv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <form
            onSubmit={handleCreateEnv}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Новое окружение / сервис</h3>
              <button
                type="button"
                onClick={() => setCreatingEnv(false)}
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
                  value={newEnvName}
                  onChange={(e) => setNewEnvName(e.target.value)}
                  placeholder="Например: Kubernetes Prod или 1C Контур"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
                {newEnvName.trim() &&
                  environments.some(
                    (env) => env.name.trim().toLowerCase() === newEnvName.trim().toLowerCase()
                  ) && (
                    <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                      Внимание: окружение с таким названием уже существует.
                    </p>
                  )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Описание (опционально)
                </label>
                <input
                  type="text"
                  value={newEnvDesc}
                  onChange={(e) => setNewEnvDesc(e.target.value)}
                  placeholder="Краткое описание окружения"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreatingEnv(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                Создать
              </button>
            </div>
          </form>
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
                {editingEnv.name.trim() &&
                  environments.some(
                    (env) =>
                      env.id !== activeEnv.id &&
                      env.name.trim().toLowerCase() === editingEnv.name.trim().toLowerCase()
                  ) && (
                    <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                      Внимание: другое окружение с таким названием уже существует.
                    </p>
                  )}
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

      {/* Import Conflict Modal */}
      {currentImportConflict && (
        <ImportConflictModal
          key={`${currentImportConflict.imported.id}-${currentImportConflict.fileName}-${importConflictQueue.length}`}
          conflict={currentImportConflict}
          existingNames={environments.map((e) => e.name)}
          remainingCount={importConflictQueue.length}
          onReplace={handleResolveImportReplace}
          onCreateNew={handleResolveImportCreateNew}
          onCancel={shiftImportConflict}
        />
      )}

      {/* Confirm Delete Environment Modal */}
      {confirmingDeleteEnv && (
        <ConfirmModal
          title="Удалить окружение?"
          message={`Вы уверены, что хотите удалить окружение «${activeEnv.name}» вместе со всеми его пулами и правилами?`}
          detail={`Пулов: ${activeEnv.pools.length} · Правил: ${activeEnv.rules.length}`}
          onConfirm={confirmDeleteEnv}
          onCancel={() => setConfirmingDeleteEnv(false)}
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
