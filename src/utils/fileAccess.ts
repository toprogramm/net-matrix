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
  values(): AsyncIterable<FileSystemFileHandleLike | { kind: 'directory'; name: string }>;
  getFileHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<FileSystemFileHandleLike>;
  queryPermission?(desc?: PermissionDescriptorLike): Promise<PermissionStateLike>;
  requestPermission?(desc?: PermissionDescriptorLike): Promise<PermissionStateLike>;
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

const JSON_TYPES = [
  {
    description: 'NetMatrix JSON Config',
    accept: { 'application/json': ['.json'] },
  },
];

async function ensureWritePermission(
  handle: FileSystemFileHandleLike | FileSystemDirectoryHandleLike
): Promise<boolean> {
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

export async function pickJsonFileWithHandle(): Promise<
  { file: File; handle: FileSystemFileHandleLike } | null | 'unsupported'
> {
  const win = window as PickerWindow;
  if (typeof win.showOpenFilePicker !== 'function') {
    return 'unsupported';
  }
  try {
    const [handle] = await win.showOpenFilePicker({
      multiple: false,
      types: JSON_TYPES,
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

export async function readJsonFilesFromDirectory(
  dirHandle: FileSystemDirectoryHandleLike
): Promise<{ file: File; handle: FileSystemFileHandleLike }[]> {
  const results: { file: File; handle: FileSystemFileHandleLike }[] = [];
  for await (const entry of dirHandle.values()) {
    if (entry.kind === 'file' && entry.name.toLowerCase().endsWith('.json')) {
      const fileHandle = entry as FileSystemFileHandleLike;
      const file = await fileHandle.getFile();
      results.push({ file, handle: fileHandle });
    }
  }
  return results;
}

export async function saveJsonInDirectory(
  dirHandle: FileSystemDirectoryHandleLike,
  fileName: string,
  content: string
): Promise<FileSystemFileHandleLike | null> {
  try {
    const permitted = await ensureWritePermission(dirHandle);
    if (!permitted) return null;
    const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
    const ok = await saveJsonToHandle(fileHandle, content);
    return ok ? fileHandle : null;
  } catch {
    return null;
  }
}

export async function saveJsonToHandle(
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

export async function pickSaveJsonHandle(
  suggestedName: string
): Promise<FileSystemFileHandleLike | null | 'unsupported'> {
  const win = window as PickerWindow;
  if (typeof win.showSaveFilePicker !== 'function') {
    return 'unsupported';
  }
  try {
    const handle = await win.showSaveFilePicker({
      suggestedName,
      types: JSON_TYPES,
    });
    return handle || null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    return 'unsupported';
  }
}

// --- IndexedDB persistence for File System Access handles ---
const IDB_NAME = 'netmatrix_fs_handles_v1';
const IDB_STORE = 'handles';
const DIR_KEY = '__dir__';
const FILE_PREFIX = 'file:';

function openHandlesDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveStoredFileHandle(
  envId: string,
  handle: FileSystemFileHandleLike
): Promise<void> {
  const db = await openHandlesDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(handle, `${FILE_PREFIX}${envId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  } finally {
    db.close();
  }
}

export async function removeStoredFileHandle(envId: string): Promise<void> {
  const db = await openHandlesDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(`${FILE_PREFIX}${envId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  } finally {
    db.close();
  }
}

export async function saveStoredDirHandle(
  handle: FileSystemDirectoryHandleLike
): Promise<void> {
  const db = await openHandlesDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(handle, DIR_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  } finally {
    db.close();
  }
}

export async function loadStoredHandles(): Promise<{
  dirHandle: FileSystemDirectoryHandleLike | null;
  fileHandles: Record<string, FileSystemFileHandleLike>;
}> {
  const db = await openHandlesDb();
  if (!db) return { dirHandle: null, fileHandles: {} };
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.openCursor();
      let dirHandle: FileSystemDirectoryHandleLike | null = null;
      const fileHandles: Record<string, FileSystemFileHandleLike> = {};

      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const key = String(cursor.key);
          if (key === DIR_KEY) {
            dirHandle = cursor.value as FileSystemDirectoryHandleLike;
          } else if (key.startsWith(FILE_PREFIX)) {
            fileHandles[key.slice(FILE_PREFIX.length)] =
              cursor.value as FileSystemFileHandleLike;
          }
          cursor.continue();
        } else {
          resolve({ dirHandle, fileHandles });
        }
      };
      req.onerror = () => resolve({ dirHandle: null, fileHandles: {} });
    });
  } catch {
    return { dirHandle: null, fileHandles: {} };
  } finally {
    db.close();
  }
}
