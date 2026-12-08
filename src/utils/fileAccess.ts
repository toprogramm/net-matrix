export interface FileSystemWritableFileStreamLike {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

export interface FileSystemFileHandleLike {
  kind?: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FileSystemWritableFileStreamLike>;
}

export interface FileSystemDirectoryHandleLike {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileSystemFileHandleLike | { kind: 'directory'; name: string }>;
  getFileHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<FileSystemFileHandleLike>;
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
  try {
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
    return true;
  } catch {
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
