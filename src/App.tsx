import React, { useEffect, useRef, useState } from 'react';
import {
  Network,
  Upload,
  FolderOpen,
  RefreshCw,
  Save,
  Plus,
  Trash2,
  Table2,
  Layers,
  FileOutput,
  Check,
  X,
  Sun,
  Moon,
} from 'lucide-react';
import { NetEnvironment } from './types';
import { BUILT_IN_ENVIRONMENTS } from './data/citrixPreset';
import { MatrixView } from './components/MatrixView';
import { PoolsView } from './components/PoolsView';
import { ExportView } from './components/ExportView';
import { ConfirmModal } from './components/ConfirmModal';
import { downloadTextFile } from './utils/export';
import {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  pickDirectoryHandle,
  pickJsonFileWithHandle,
  pickSaveJsonHandle,
  readJsonFilesFromDirectory,
  saveJsonInDirectory,
  saveJsonToHandle,
} from './utils/fileAccess';

const STORAGE_KEY = 'netmatrix_environments_v1';
const THEME_KEY = 'netmatrix_theme_v1';

type Tab = 'matrix' | 'pools' | 'export';

function loadInitialTheme(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'dark';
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
  const [confirmingDeleteEnv, setConfirmingDeleteEnv] = useState(false);
  const [newEnvName, setNewEnvName] = useState('');
  const [newEnvDesc, setNewEnvDesc] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(loadInitialTheme);
  const [dirHandle, setDirHandle] = useState<FileSystemDirectoryHandleLike | null>(null);
  const [fileHandles, setFileHandles] = useState<Record<string, FileSystemFileHandleLike>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dirInputRef = useRef<HTMLInputElement>(null);

  const activeEnv = environments.find((e) => e.id === activeEnvId) || environments[0];
  const activeHandle = fileHandles[activeEnv.id];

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

  const handleSaveJson = async () => {
    const json = JSON.stringify(activeEnv, null, 2);
    const safeName = `${activeEnv.name.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-')}.json`;

    // 1. Если файл уже привязан — пишем прямо в него на диск
    if (activeHandle) {
      const ok = await saveJsonToHandle(activeHandle, json);
      if (ok) {
        showToast(`Сохранено в ${activeHandle.name}`);
        return;
      }
    }

    // 2. Если привязана папка net_environments — создаём/пишем файл прямо в неё
    if (dirHandle) {
      const createdHandle = await saveJsonInDirectory(dirHandle, safeName, json);
      if (createdHandle) {
        setFileHandles((prev) => ({ ...prev, [activeEnv.id]: createdHandle }));
        showToast(`Сохранено в ${dirHandle.name}/${createdHandle.name}`);
        return;
      }
    }

    // 3. Пробуем выбрать файл через File System Access API (Chrome/Edge)
    const picked = await pickSaveJsonHandle(safeName);
    if (picked === null) return; // пользователь отменил
    if (picked !== 'unsupported') {
      const ok = await saveJsonToHandle(picked, json);
      if (ok) {
        setFileHandles((prev) => ({ ...prev, [activeEnv.id]: picked }));
        showToast(`Сохранено в ${picked.name} (дальше «Сохранить» пишет прямо туда)`);
        return;
      }
    }

    // 4. Fallback — обычное скачивание JSON
    downloadTextFile(safeName, json, 'application/json;charset=utf-8');
    showToast(`Конфиг «${activeEnv.name}» скачан в JSON`);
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
      return {
        id: parsed.id || file.name.replace(/\.json$/i, '') || `env-${Date.now()}`,
        name: parsed.name || file.name.replace(/\.json$/i, ''),
        description: parsed.description || '',
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        pools: parsed.pools,
        rules: parsed.rules,
      };
    } catch {
      return null;
    }
  };

  const loadFromDirectoryHandle = async (handle: FileSystemDirectoryHandleLike) => {
    const entries = await readJsonFilesFromDirectory(handle);
    const loaded: { env: NetEnvironment; handle: FileSystemFileHandleLike }[] = [];

    for (const entry of entries) {
      const env = await parseJsonFile(entry.file);
      if (env) {
        loaded.push({ env, handle: entry.handle });
      }
    }

    if (loaded.length === 0) {
      showToast(`В папке «${handle.name}» не найдено подходящих JSON-конфигов`);
      return;
    }

    setEnvironments((prev) => {
      const map = new Map(prev.map((e) => [e.id, e]));
      for (const item of loaded) {
        map.set(item.env.id, item.env);
      }
      return Array.from(map.values());
    });

    setFileHandles((prev) => {
      const next = { ...prev };
      for (const item of loaded) {
        next[item.env.id] = item.handle;
      }
      return next;
    });

    if (!loaded.some((item) => item.env.id === activeEnvId)) {
      setActiveEnvId(loaded[0].env.id);
    }

    showToast(`Папка «${handle.name}»: загружено конфигов — ${loaded.length}`);
  };

  const handleOpenFolderClick = async () => {
    const picked = await pickDirectoryHandle();
    if (picked === null) return;
    if (picked !== 'unsupported') {
      setDirHandle(picked);
      await loadFromDirectoryHandle(picked);
      return;
    }
    dirInputRef.current?.click();
  };

  const handleDirInputChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const loaded: NetEnvironment[] = [];
    for (const file of Array.from(files)) {
      if (!file.name.toLowerCase().endsWith('.json')) continue;
      const env = await parseJsonFile(file);
      if (env) loaded.push(env);
    }
    if (loaded.length === 0) {
      showToast('В выбранной папке не найдено подходящих JSON-конфигов');
      return;
    }
    setEnvironments((prev) => {
      const map = new Map(prev.map((e) => [e.id, e]));
      for (const env of loaded) map.set(env.id, env);
      return Array.from(map.values());
    });
    setActiveEnvId(loaded[0].id);
    showToast(`Загружено конфигов из папки: ${loaded.length}`);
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

  const importJsonFile = (file: File, handle?: FileSystemFileHandleLike) => {
    void parseJsonFile(file).then((imported) => {
      if (!imported) {
        alert('Неверный формат JSON: ожидаются поля name, pools[] и rules[].');
        return;
      }
      setEnvironments((prev) => {
        const exists = prev.some((e) => e.id === imported.id);
        if (exists) {
          return prev.map((e) => (e.id === imported.id ? imported : e));
        }
        return [...prev, imported];
      });
      setActiveEnvId(imported.id);
      if (handle) {
        setFileHandles((prev) => ({ ...prev, [imported.id]: handle }));
        showToast(`Открыт ${handle.name} (кнопка «Сохранить» будет писать прямо в него)`);
      } else {
        showToast(`Импортировано окружение «${imported.name}»`);
      }
    });
  };

  const handleCreateEnv = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEnvName.trim()) return;
    const created: NetEnvironment = {
      id: `env-${Date.now()}`,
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
    const deletedName = activeEnv.name;
    const remaining = environments.filter((e) => e.id !== activeEnv.id);
    setEnvironments(remaining);
    setActiveEnvId(remaining[0].id);
    setConfirmingDeleteEnv(false);
    showToast(`Удалено окружение «${deletedName}»`);
  };

  // Stats (игнорируемые правила не участвуют в прогрессе)
  const totalRules = activeEnv.rules.length;
  const ignoredCount = activeEnv.rules.filter((r) => r.ignored).length;
  const activeRules = activeEnv.rules.filter((r) => !r.ignored);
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
        if (file && file.name.endsWith('.json')) {
          importJsonFile(file);
        }
      }}
    >
      {/* Top Header */}
      <header className="no-print sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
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
        <div className="mx-auto max-w-7xl px-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800">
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
              label={`Пулы и хосты (${activeEnv.pools.length})`}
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
              <span className="text-slate-500 dark:text-slate-400">Исполнено:</span>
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
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5">
        {activeTab === 'matrix' && (
          <MatrixView
            pools={activeEnv.pools}
            rules={activeEnv.rules}
            onChange={(rules) => updateActiveEnv((env) => ({ ...env, rules }))}
          />
        )}
        {activeTab === 'pools' && (
          <PoolsView
            pools={activeEnv.pools}
            onChange={(pools) => updateActiveEnv((env) => ({ ...env, pools }))}
          />
        )}
        {activeTab === 'export' && (
          <ExportView env={activeEnv} onExportJson={() => void handleSaveJson()} />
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
