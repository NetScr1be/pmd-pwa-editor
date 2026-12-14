/**
 * @module @pdm-tools/pwa-editor/storage/local
 *
 * Local-only file I/O (File System Access API with `<input type="file">` / Blob download fallback)
 * and IndexedDB crash-recovery snapshot storage for `@pdm-tools/pwa-editor`.
 */

/**
 * Snapshot record stored in IndexedDB for offline crash recovery.
 *
 * @Purpose Preserves unsaved `.pmd` text across browser reloads or crashes without network sync.
 * @Invariants Always stored locally inside IndexedDB (`pdm-tools-recovery` store).
 */
export interface PmdRecoverySnapshot {
  readonly fileName: string;
  readonly content: string;
  readonly updatedAt: string;
}

interface FileSystemWritableLike {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

export interface FileSystemFileHandleLike {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FileSystemWritableLike>;
}

interface WindowWithFilePicker extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandleLike[]>;
}

const DB_NAME = 'pdm-tools-pwa';
const STORE_NAME = 'snapshots';
const LATEST_KEY = 'latest';

function openSnapshotsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persists a crash-recovery snapshot to IndexedDB.
 *
 * @Purpose Protects in-progress `.pmd` edits offline.
 * @Invariants Fails gracefully (no-op) if IndexedDB is unavailable in private browsing.
 * @Parameters `snapshot` Snapshot payload containing `fileName`, `content`, and `updatedAt`.
 * @FailureModes Never throws.
 */
export async function saveRecoverySnapshot(snapshot: PmdRecoverySnapshot): Promise<void> {
  const db = await openSnapshotsDb();
  if (!db) {
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(snapshot, LATEST_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Loads the latest crash-recovery snapshot from IndexedDB if one exists.
 *
 * @Purpose Restores local unsaved work on PWA reopen.
 * @Invariants Read-only local IndexedDB lookup.
 * @Parameters None.
 * @FailureModes Returns `null` if IndexedDB is unavailable or empty.
 */
export async function loadRecoverySnapshot(): Promise<PmdRecoverySnapshot | null> {
  const db = await openSnapshotsDb();
  if (!db) {
    return null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(LATEST_KEY);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as PmdRecoverySnapshot | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * Opens a `.pmd` file via File System Access API when supported, falling back to `<input type="file">`.
 *
 * @Purpose Provides uniform local file loading across desktop and mobile browsers.
 * @Invariants Performs zero network transfers.
 * @Parameters `fallbackInput` Hidden `<input type="file" accept=".pmd,text/plain">` element.
 * @FailureModes Returns `null` if the user cancels file selection.
 */
export async function openLocalPmdFile(
  fallbackInput: HTMLInputElement,
): Promise<{ fileName: string; content: string; handle?: FileSystemFileHandleLike } | null> {
  const win = window as WindowWithFilePicker;
  if (typeof win.showOpenFilePicker === 'function') {
    try {
      const handles = await win.showOpenFilePicker({
        multiple: false,
        types: [{ description: 'Portable Markdown', accept: { 'text/plain': ['.pmd'] } }],
      });
      const handle = handles[0];
      if (!handle) return null;
      const file = await handle.getFile();
      return { fileName: file.name, content: await file.text(), handle };
    } catch {
      return null;
    }
  }

  return new Promise((resolve) => {
    const onChange = async () => {
      fallbackInput.removeEventListener('change', onChange);
      const file = fallbackInput.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const content = await file.text();
      fallbackInput.value = '';
      resolve({ fileName: file.name, content });
    };
    fallbackInput.addEventListener('change', onChange);
    fallbackInput.click();
  });
}

/**
 * Exports or saves a `.pmd` string via File System Access handle or Blob download fallback.
 *
 * @Purpose Enables 100% offline `.pmd` saving/exporting across all browsers.
 * @Invariants Writes exact UTF-8 LF text without reformatting.
 * @Parameters `fileName` Target filename; `content` Serialized `.pmd` text; `handle` Optional FS handle.
 * @FailureModes Falls back to Blob download if writable handle write is rejected.
 */
export async function saveOrDownloadPmdFile(
  fileName: string,
  content: string,
  handle?: FileSystemFileHandleLike,
): Promise<void> {
  if (handle) {
    try {
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return;
    } catch {
      // Fall back to Blob download below.
    }
  }

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName.endsWith('.pmd') ? fileName : `${fileName}.pmd`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
