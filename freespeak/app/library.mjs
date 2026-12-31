let database;

const DB_NAME = "readroom";
const DB_VERSION = 2;
const HISTORY_LIMIT = 500;

function openLibrary() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("books")) {
        db.createObjectStore("books", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("files")) {
        db.createObjectStore("files");
      }
      if (!db.objectStoreNames.contains("history")) {
        db.createObjectStore("history", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

async function transact(stores, mode, operation) {
  const db = await openLibrary();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(stores, mode);
    const result = operation(transaction);
    transaction.oncomplete = () => resolve(result?.result);
    transaction.onerror = () => reject(transaction.error ?? new Error("Library transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Library transaction aborted"));
  });
}

export async function pdfId(data) {
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function recentBooks() {
  return transact(["books"], "readonly", transaction => transaction.objectStore("books").getAll());
}

export function getBook(id) {
  return transact(["books"], "readonly", transaction => transaction.objectStore("books").get(id));
}

export function getFile(id) {
  return transact(["files"], "readonly", transaction => transaction.objectStore("files").get(id));
}

export function saveBook(book, file) {
  return transact(["books", "files"], "readwrite", transaction => {
    if (file !== undefined && file !== null) {
      transaction.objectStore("files").put(file, book.id);
    }
    transaction.objectStore("books").put(book);
  });
}

export function savePosition(book) {
  return transact(["books"], "readwrite", transaction => transaction.objectStore("books").put(book));
}

export async function deleteBook(id) {
  // Remove local copy & catalog entry while keeping reading history intact.
  await transact(["books", "files"], "readwrite", transaction => {
    transaction.objectStore("files").delete(id);
    transaction.objectStore("books").delete(id);
  });
}

export async function renameBook(id, customTitle) {
  const existing = await getBook(id);
  if (!existing) return null;
  const trimmed = typeof customTitle === "string" ? customTitle.trim() : "";
  const updated = {
    ...existing,
    customTitle: trimmed,
    metadataUpdatedAt: new Date().toISOString()
  };
  await savePosition(updated);
  return updated;
}

export async function resetBookProgress(id, firstPage = 0) {
  const existing = await getBook(id);
  if (!existing) return null;
  const updated = {
    ...existing,
    page: Math.max(0, firstPage),
    part: 0,
    completedAt: null,
    updatedAt: Date.now(),
    progressUpdatedAt: new Date().toISOString()
  };
  await savePosition(updated);
  return updated;
}

export async function recordHistoryEntry({ bookId, bookTitle, unit, sectionIndex, passageIndex, text }) {
  if (!bookId || !text) return null;
  const trimmed = String(text).trim();
  if (!trimmed) return null;
  const now = new Date().toISOString();
  const id = `${bookId}:${sectionIndex}:${passageIndex}`;
  const db = await openLibrary();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["history"], "readwrite");
    const store = transaction.objectStore("history");
    const existingReq = store.get(id);
    let savedEntry;
    existingReq.onsuccess = () => {
      const existing = existingReq.result;
      savedEntry = {
        id,
        bookId,
        bookTitle: bookTitle || existing?.bookTitle || "Untitled",
        unit: unit || existing?.unit || "Page",
        sectionIndex: Number.isInteger(sectionIndex) ? sectionIndex : 0,
        passageIndex: Number.isInteger(passageIndex) ? passageIndex : 0,
        text: existing?.editedAt ? existing.text : trimmed,
        note: existing?.note ?? "",
        readAt: now,
        editedAt: existing?.editedAt ?? null
      };
      store.put(savedEntry);
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const items = allReq.result ?? [];
        if (items.length > HISTORY_LIMIT) {
          items.sort((a, b) => Date.parse(a.readAt || 0) - Date.parse(b.readAt || 0));
          const removeCount = items.length - HISTORY_LIMIT;
          for (let i = 0; i < removeCount; i++) {
            store.delete(items[i].id);
          }
        }
      };
    };
    transaction.oncomplete = () => resolve(savedEntry);
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save history"));
    transaction.onabort = () => reject(transaction.error ?? new Error("History transaction aborted"));
  });
}

export async function listHistory() {
  const entries = await transact(["history"], "readonly", transaction => transaction.objectStore("history").getAll());
  return (entries ?? []).sort((a, b) => Date.parse(b.readAt || 0) - Date.parse(a.readAt || 0));
}

export async function updateHistoryEntry(id, text, note) {
  const db = await openLibrary();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["history"], "readwrite");
    const store = transaction.objectStore("history");
    const getReq = store.get(id);
    let updated;
    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (!existing) return;
      updated = {
        ...existing,
        text: typeof text === "string" ? text.trim() : existing.text,
        note: typeof note === "string" ? note.trim() : (existing.note ?? ""),
        editedAt: new Date().toISOString()
      };
      store.put(updated);
    };
    transaction.oncomplete = () => resolve(updated ?? null);
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not update history"));
  });
}

export function deleteHistoryEntry(id) {
  return transact(["history"], "readwrite", transaction => transaction.objectStore("history").delete(id));
}

export function clearHistory() {
  return transact(["history"], "readwrite", transaction => transaction.objectStore("history").clear());
}

export async function getMeta(key) {
  const record = await transact(["meta"], "readonly", transaction => transaction.objectStore("meta").get(key));
  return record?.value;
}

export function setMeta(key, value) {
  return transact(["meta"], "readwrite", transaction => transaction.objectStore("meta").put({ key, value }));
}

export async function deleteMeta(key) {
  return transact(["meta"], "readwrite", transaction => transaction.objectStore("meta").delete(key));
}

export async function getOrCreateDeviceId() {
  try {
    const stored = await getMeta("deviceId");
    if (typeof stored === "string" && UUID_PATTERN.test(stored)) {
      return stored.toLowerCase();
    }
  } catch {
    // Fall back to localStorage below if IndexedDB meta store is unavailable.
  }
  try {
    const fallback = localStorage.getItem("readroom:webDeviceId");
    if (fallback && UUID_PATTERN.test(fallback)) return fallback.toLowerCase();
  } catch {
    // Ignore storage read failure.
  }
  const fresh = typeof crypto?.randomUUID === "function"
    ? crypto.randomUUID().toLowerCase()
    : generateFallbackUuid();
  try {
    await setMeta("deviceId", fresh);
  } catch {
    // Ignore IndexedDB error.
  }
  try {
    localStorage.setItem("readroom:webDeviceId", fresh);
  } catch {
    // Ignore localStorage error.
  }
  return fresh;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function generateFallbackUuid() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
