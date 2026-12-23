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
  createWritable(options?: {
    keepExistingData?: boolean;
  }): Promise<FileSystemWritableFileStreamLike>;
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

export type WritePermissionState = 'granted' | 'denied' | 'error';

export interface SaveToHandleResult {
  ok: boolean;
  bytesWritten?: number;
  reason?: 'empty-content' | 'permission-denied' | 'write-failed' | 'zero-byte-verify';
  errorMessage?: string;
}

export type PickSaveEncResult =
  | { status: 'picked'; handle: FileSystemFileHandleLike }
  | { status: 'cancelled' }
  | { status: 'gesture-expired' }
  | { status: 'unsupported' };

interface PickerWindow extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandleLike[]>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    startIn?: FileSystemDirectoryHandleLike | FileSystemFileHandleLike | string;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandleLike>;
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandleLike>;
}

interface DataTransferItemWithHandle extends DataTransferItem {
  getAsFileSystemHandle?: () => Promise<
    FileSystemFileHandleLike | FileSystemDirectoryHandleLike | null
  >;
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
const WRITE_RETRY_DELAYS_MS = [0, 180, 400];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function isFileProtocol(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

export function isFileSystemAccessAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  if (isFileProtocol()) return false;
  const win = window as PickerWindow;
  return (
    typeof win.showOpenFilePicker === 'function' &&
    typeof win.showSaveFilePicker === 'function'
  );
}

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

function formatWriteError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError') {
      return 'Доступ на запись в файл запрещён браузером или ОС.';
    }
    if (err.name === 'NoModificationAllowedError' || err.name === 'InvalidStateError') {
      return 'Файл заблокирован другой программой, OneDrive или антивирусом Windows.';
    }
    if (err.name === 'QuotaExceededError') {
      return 'Недостаточно свободного места на диске.';
    }
    return `Ошибка записи (${err.name}): ${err.message}`;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Не удалось записать файл на диск.';
}

export async function ensureWritePermission(
  handle: FileSystemFileHandleLike | FileSystemDirectoryHandleLike
): Promise<WritePermissionState> {
  try {
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return 'granted';
    }
    if (typeof handle.requestPermission === 'function') {
      const requested = await handle.requestPermission({ mode: 'readwrite' });
      return requested === 'granted' ? 'granted' : 'denied';
    }
    return 'granted';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'denied';
    }
    return 'error';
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

/**
 * Extracts both the dropped File and (on Chromium/Edge over localhost/https)
 * its FileSystemFileHandle so Ctrl+S can overwrite the exact dropped .enc file.
 * Must be invoked synchronously inside the drop event handler before any await.
 */
export function extractDroppedFileAndHandle(
  dataTransfer: DataTransfer
): Promise<{ file: File; handle?: FileSystemFileHandleLike } | null> {
  const fallbackFile = dataTransfer.files?.[0] ?? null;
  const firstItem = dataTransfer.items?.[0] as DataTransferItemWithHandle | undefined;
  const handlePromise =
    firstItem && typeof firstItem.getAsFileSystemHandle === 'function'
      ? firstItem.getAsFileSystemHandle().catch(() => null)
      : null;

  return (async () => {
    if (handlePromise) {
      const entry = await handlePromise;
      if (entry && entry.kind === 'file') {
        try {
          const file = await entry.getFile();
          return { file, handle: entry };
        } catch {
          // fall through to fallbackFile
        }
      }
    }
    return fallbackFile ? { file: fallbackFile } : null;
  })();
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

async function verifyWrittenSize(
  handle: FileSystemFileHandleLike,
  expectedBytes: number
): Promise<'ok' | 'mismatch' | 'unreadable'> {
  if (typeof handle.getFile !== 'function') return 'ok';
  for (let i = 0; i < 2; i++) {
    try {
      if (i > 0) await delay(150);
      const written = await handle.getFile();
      if (written.size === expectedBytes && written.size > 0) {
        return 'ok';
      }
      return 'mismatch';
    } catch {
      // Transient Windows Defender/OneDrive read lock right after close()
    }
  }
  return 'unreadable';
}

export async function saveTextToHandle(
  handle: FileSystemFileHandleLike,
  content: string,
  options?: { skipPermissionCheck?: boolean }
): Promise<SaveToHandleResult> {
  if (typeof content !== 'string' || content.length === 0) {
    return {
      ok: false,
      reason: 'empty-content',
      errorMessage: 'Попытка записать пустой файл (0 байт) заблокирована.',
    };
  }

  const bytes = new TextEncoder().encode(content);
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      reason: 'empty-content',
      errorMessage: 'Буфер данных пуст (0 байт).',
    };
  }

  if (!options?.skipPermissionCheck) {
    const perm = await ensureWritePermission(handle);
    if (perm !== 'granted') {
      return {
        ok: false,
        reason: 'permission-denied',
        errorMessage: 'Нет разрешения на запись в выбранный файл.',
      };
    }
  }

  let lastError: unknown = null;
  let lastSizeMismatch = false;

  for (let attempt = 0; attempt < WRITE_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await delay(WRITE_RETRY_DELAYS_MS[attempt]);
    }

    let writable: FileSystemWritableFileStreamLike | null = null;
    try {
      writable = await handle.createWritable({ keepExistingData: false });
      await writable.write(bytes);
      await writable.close();
      writable = null;

      const check = await verifyWrittenSize(handle, bytes.byteLength);
      if (check === 'mismatch') {
        lastSizeMismatch = true;
        continue;
      }

      return {
        ok: true,
        bytesWritten: bytes.byteLength,
      };
    } catch (err) {
      lastError = err;
      if (writable && typeof writable.abort === 'function') {
        try {
          await writable.abort();
        } catch {
          // ignore abort errors
        }
      }
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        return {
          ok: false,
          reason: 'permission-denied',
          errorMessage: formatWriteError(err),
        };
      }
    }
  }

  if (lastSizeMismatch) {
    return {
      ok: false,
      reason: 'zero-byte-verify',
      errorMessage:
        'Проверка после записи выявила несовпадение размера (возможен файл 0 КБ из-за блокировки OneDrive или антивируса Windows).',
    };
  }

  return {
    ok: false,
    reason: 'write-failed',
    errorMessage: formatWriteError(lastError),
  };
}

export async function pickSaveEncHandle(
  suggestedName: string,
  startIn?: FileSystemDirectoryHandleLike | FileSystemFileHandleLike
): Promise<PickSaveEncResult> {
  const win = window as PickerWindow;
  if (typeof win.showSaveFilePicker !== 'function') {
    return { status: 'unsupported' };
  }

  const runPicker = (withStartIn: boolean) =>
    win.showSaveFilePicker!({
      suggestedName,
      types: ENC_SAVE_TYPES,
      ...(withStartIn && startIn ? { startIn } : {}),
    });

  try {
    let handle: FileSystemFileHandleLike | undefined;
    try {
      handle = await runPicker(Boolean(startIn));
    } catch (err) {
      if (startIn && err instanceof TypeError) {
        handle = await runPicker(false);
      } else {
        throw err;
      }
    }
    return handle ? { status: 'picked', handle } : { status: 'cancelled' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    if (err instanceof DOMException && err.name === 'SecurityError') {
      const userActivation = (
        navigator as unknown as { userActivation?: { isActive?: boolean } }
      ).userActivation;
      const msg = err.message.toLowerCase();
      const likelyGestureExpired =
        !isFileProtocol() &&
        (msg.includes('user gesture') ||
          msg.includes('activation') ||
          (userActivation !== undefined && userActivation.isActive === false));
      if (likelyGestureExpired) {
        return { status: 'gesture-expired' };
      }
    }
    return { status: 'unsupported' };
  }
}
