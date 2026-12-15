export interface FileSystemWritableFileStreamLike {
  write(data: string | Blob | BufferSource): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

type PermissionStateLike = 'granted' | 'denied' | 'prompt';

interface PermissionDescriptorLike {
  mode?: 'read' | 'readwrite';
}

export interface FileSystemFileHandleLike {
  kind?: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FileSystemWritableFileStreamLike>;
  queryPermission?(desc?: PermissionDescriptorLike): Promise<PermissionStateLike>;
  requestPermission?(desc?: PermissionDescriptorLike): Promise<PermissionStateLike>;
}

export interface FileSystemDirectoryHandleLike {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
  getFileHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<FileSystemFileHandleLike>;
  queryPermission?(desc?: PermissionDescriptorLike): Promise<PermissionStateLike>;
  requestPermission?(desc?: PermissionDescriptorLike): Promise<PermissionStateLike>;
}

export interface SessionFolderEntry {
  relativePath: string;
  name: string;
  folder: string;
  ext: 'enc' | 'json';
  file?: File;
  handle?: FileSystemFileHandleLike;
}

export interface SessionFolder {
  rootName: string;
  dirHandle?: FileSystemDirectoryHandleLike;
  entries: SessionFolderEntry[];
}

interface PickerWindow extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandleLike[]>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandleLike>;
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandleLike>;
}

const ENV_OPEN_TYPES = [
  {
    description: 'NetMatrix Environment (.enc, .json)',
    accept: { 'application/json': ['.enc', '.json'] },
  },
];

const ENC_SAVE_TYPES = [
  {
    description: 'NetMatrix Encrypted Environment (.enc)',
    accept: { 'application/json': ['.enc'] },
  },
];

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.vscode', '.idea']);

function getSupportedExt(fileName: string): 'enc' | 'json' | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.enc')) return 'enc';
  if (lower.endsWith('.json')) return 'json';
  return null;
}

function sortEntries(entries: SessionFolderEntry[]): SessionFolderEntry[] {
  return [...entries].sort((a, b) => {
    if (a.folder !== b.folder) {
      if (!a.folder) return -1;
      if (!b.folder) return 1;
      return a.folder.localeCompare(b.folder, 'ru');
    }
    return a.name.localeCompare(b.name, 'ru');
  });
}

async function ensureWritePermission(handle: FileSystemFileHandleLike): Promise<boolean> {
  try {
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return true;
    }
    if (typeof handle.requestPermission === 'function') {
      const requested = await handle.requestPermission({ mode: 'readwrite' });
      return requested === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

export async function pickEnvFileWithHandle(): Promise<
  { file: File; handle: FileSystemFileHandleLike } | null | 'unsupported'
> {
  const win = window as PickerWindow;
  if (typeof win.showOpenFilePicker !== 'function') {
    return 'unsupported';
  }
  try {
    const [handle] = await win.showOpenFilePicker({
      multiple: false,
      types: ENV_OPEN_TYPES,
    });
    if (!handle) return null;
    const file = await handle.getFile();
    return { file, handle };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    return 'unsupported';
  }
}

export async function pickDirectoryHandle(): Promise<
  FileSystemDirectoryHandleLike | null | 'unsupported'
> {
  const win = window as PickerWindow;
  if (typeof win.showDirectoryPicker !== 'function') {
    return 'unsupported';
  }
  try {
    const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
    return handle || null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    return 'unsupported';
  }
}

async function walkDirectory(
  dirHandle: FileSystemDirectoryHandleLike,
  prefix: string,
  acc: SessionFolderEntry[]
): Promise<void> {
  for await (const entry of dirHandle.values()) {
    if (entry.kind === 'directory') {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      await walkDirectory(entry, nextPrefix, acc);
    } else {
      const ext = getSupportedExt(entry.name);
      if (!ext) continue;
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      acc.push({
        relativePath,
        name: entry.name,
        folder: prefix,
        ext,
        handle: entry,
      });
    }
  }
}

export async function scanDirectoryHandle(
  dirHandle: FileSystemDirectoryHandleLike
): Promise<SessionFolder> {
  const entries: SessionFolderEntry[] = [];
  await walkDirectory(dirHandle, '', entries);
  return {
    rootName: dirHandle.name,
    dirHandle,
    entries: sortEntries(entries),
  };
}

export function buildSessionFolderFromFileList(files: FileList): SessionFolder | null {
  const entries: SessionFolderEntry[] = [];
  let rootName = 'Выбранная папка';

  for (const file of Array.from(files)) {
    const ext = getSupportedExt(file.name);
    if (!ext) continue;

    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = rawRel.split('/').filter(Boolean);
    if (parts.length > 1) {
      rootName = parts[0];
      const innerParts = parts.slice(1);
      if (innerParts.some((p) => IGNORED_DIRS.has(p))) continue;
      const name = innerParts[innerParts.length - 1];
      const folder = innerParts.slice(0, -1).join('/');
      const relativePath = innerParts.join('/');
      entries.push({ relativePath, name, folder, ext, file });
    } else {
      entries.push({
        relativePath: file.name,
        name: file.name,
        folder: '',
        ext,
        file,
      });
    }
  }

  return {
    rootName,
    entries: sortEntries(entries),
  };
}

export async function readSessionFolderEntryFile(
  entry: SessionFolderEntry
): Promise<{ file: File; handle?: FileSystemFileHandleLike }> {
  if (entry.handle) {
    const file = await entry.handle.getFile();
    return { file, handle: entry.handle };
  }
  if (entry.file) {
    return { file: entry.file };
  }
  throw new Error('Файл недоступен для чтения.');
}

export async function saveTextToHandle(
  handle: FileSystemFileHandleLike,
  content: string
): Promise<boolean> {
  if (!content) return false;
  let writable: FileSystemWritableFileStreamLike | null = null;
  try {
    const permitted = await ensureWritePermission(handle);
    if (!permitted) return false;
    const bytes = new TextEncoder().encode(content);
    writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
    return true;
  } catch {
    if (writable && typeof writable.abort === 'function') {
      try {
        await writable.abort();
      } catch {
        // ignore abort errors
      }
    }
    return false;
  }
}

export async function pickSaveEncHandle(
  suggestedName: string
): Promise<FileSystemFileHandleLike | null | 'unsupported'> {
  const win = window as PickerWindow;
  if (typeof win.showSaveFilePicker !== 'function') {
    return 'unsupported';
  }
  try {
    const handle = await win.showSaveFilePicker({
      suggestedName,
      types: ENC_SAVE_TYPES,
    });
    return handle || null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    return 'unsupported';
  }
}
