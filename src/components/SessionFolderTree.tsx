import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileJson,
  FileKey2,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { SessionFolder, SessionFolderEntry } from '../utils/fileAccess';

interface TreeNode {
  name: string;
  path: string;
  dirs: TreeNode[];
  files: SessionFolderEntry[];
}

function buildTree(entries: SessionFolderEntry[]): TreeNode {
  const root: TreeNode = { name: '', path: '', dirs: [], files: [] };

  for (const entry of entries) {
    if (!entry.folder) {
      root.files.push(entry);
      continue;
    }
    const parts = entry.folder.split('/').filter(Boolean);
    let current = root;
    let currentPath = '';
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let child = current.dirs.find((d) => d.name === part);
      if (!child) {
        child = { name: part, path: currentPath, dirs: [], files: [] };
        current.dirs.push(child);
      }
      current = child;
    }
    current.files.push(entry);
  }

  const sortNode = (node: TreeNode) => {
    node.dirs.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    node.files.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    node.dirs.forEach(sortNode);
  };
  sortNode(root);
  return root;
}

interface SessionFolderTreeProps {
  folder: SessionFolder;
  activeRelativePath?: string | null;
  onSelectEntry: (entry: SessionFolderEntry) => void;
  onRefresh?: () => void;
  onChangeFolder: () => void;
  onClearFolder: () => void;
  onCloseDrawer?: () => void;
  compact?: boolean;
}

export function SessionFolderTree({
  folder,
  activeRelativePath,
  onSelectEntry,
  onRefresh,
  onChangeFolder,
  onClearFolder,
  onCloseDrawer,
  compact = false,
}: SessionFolderTreeProps) {
  const [search, setSearch] = useState('');
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return folder.entries;
    return folder.entries.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.relativePath.toLowerCase().includes(q)
    );
  }, [folder.entries, search]);

  const tree = useMemo(() => buildTree(filteredEntries), [filteredEntries]);

  const toggleDir = (path: string) => {
    setCollapsedDirs((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const isCollapsed = Boolean(collapsedDirs[node.path]) && !search.trim();

    return (
      <div key={node.path || '__root__'}>
        {node.path && (
          <button
            type="button"
            onClick={() => toggleDir(node.path)}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className="w-full flex items-center gap-1.5 pr-2 py-1.5 text-left text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 rounded-lg cursor-pointer"
          >
            {isCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            {isCollapsed ? (
              <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            ) : (
              <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            )}
            <span className="truncate">{node.name}</span>
          </button>
        )}

        {!isCollapsed && (
          <div className="space-y-0.5">
            {node.dirs.map((dir) => renderNode(dir, node.path ? depth + 1 : depth))}
            {node.files.map((entry) => {
              const isActive = activeRelativePath === entry.relativePath;
              const padLeft = (node.path ? depth + 1 : depth) * 14 + 10;
              return (
                <button
                  key={entry.relativePath}
                  type="button"
                  onClick={() => onSelectEntry(entry)}
                  style={{ paddingLeft: `${padLeft}px` }}
                  title={entry.relativePath}
                  className={`w-full flex items-center justify-between gap-2 pr-2.5 py-1.5 text-left text-xs rounded-lg transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 font-semibold border border-indigo-200/80 dark:border-indigo-800/70'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {entry.ext === 'enc' ? (
                      <FileKey2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <FileJson className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    )}
                    <span className="truncate font-mono">{entry.name}</span>
                  </span>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      entry.ext === 'enc'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    .{entry.ext}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`flex flex-col bg-white dark:bg-slate-900 ${
        compact
          ? 'h-full'
          : 'rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <FolderOpen className="w-4 h-4 text-amber-500 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {folder.rootName}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Файлов: {folder.entries.length} · только на сессию
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {folder.dirHandle && onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              title="Обновить список файлов в папке"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onChangeFolder}
            title="Выбрать другую папку"
            className="rounded-md px-1.5 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            Сменить
          </button>
          <button
            type="button"
            onClick={onCloseDrawer ?? onClearFolder}
            title={
              onCloseDrawer
                ? 'Свернуть панель (Esc)'
                : 'Закрыть папку и очистить дерево из RAM'
            }
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Search */}
      {folder.entries.length > 5 && (
        <div className="border-b border-slate-100 dark:border-slate-800/80 px-2.5 py-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Фильтр файлов..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 pl-8 pr-2.5 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* Tree list */}
      <div
        className={`flex-1 overflow-y-auto p-2 space-y-0.5 ${
          compact ? '' : 'max-h-[60vh]'
        }`}
      >
        {filteredEntries.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {folder.entries.length === 0
              ? 'В папке не найдено файлов .enc или .json'
              : 'Ничего не найдено по фильтру'}
          </div>
        ) : (
          renderNode(tree, 0)
        )}
      </div>

      {onCloseDrawer && (
        <div className="border-t border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-end">
          <button
            type="button"
            onClick={onClearFolder}
            className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
          >
            Очистить дерево из RAM и закрыть папку
          </button>
        </div>
      )}
    </div>
  );
}
