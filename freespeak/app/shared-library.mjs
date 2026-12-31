const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const BUILTIN_IDS = new Set(["web-updated", "web-catholic"]);

export function isValidSha256(id) {
  return typeof id === "string" && SHA256_PATTERN.test(id);
}

export function validateLibraryMarker(json) {
  if (!json || typeof json !== "object") {
    return { valid: false, reason: "Missing or invalid library.json." };
  }
  if (json.schemaVersion !== 1) {
    return { valid: false, reason: `Unsupported shared library schema version: ${String(json.schemaVersion)}.` };
  }
  if (typeof json.libraryId !== "string" || !UUID_PATTERN.test(json.libraryId.trim())) {
    return { valid: false, reason: "Invalid libraryId UUID in library.json." };
  }
  return { valid: true, libraryId: json.libraryId.trim().toLowerCase(), schemaVersion: 1 };
}

function parseInstant(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeTitleOverride(value) {
  return typeof value === "string" ? value.trim() : "";
}

function pickWinningProgress(current, candidate) {
  if (!candidate) return current;
  if (!current) return candidate;

  const curTime = parseInstant(current.updatedAt);
  const candTime = parseInstant(candidate.updatedAt);

  if (curTime === null && candTime !== null) return candidate;
  if (candTime === null && curTime !== null) return current;
  if (curTime !== null && candTime !== null && candTime !== curTime) {
    return candTime > curTime ? candidate : current;
  }

  const curSection = Number.isInteger(current.sectionIndex) ? current.sectionIndex : 0;
  const candSection = Number.isInteger(candidate.sectionIndex) ? candidate.sectionIndex : 0;
  if (candSection !== curSection) return candSection > curSection ? candidate : current;

  const curPassage = Number.isInteger(current.passageIndex) ? current.passageIndex : 0;
  const candPassage = Number.isInteger(candidate.passageIndex) ? candidate.passageIndex : 0;
  if (candPassage !== curPassage) return candPassage > curPassage ? candidate : current;

  const curRef = typeof current.reference === "string" ? current.reference : "";
  const candRef = typeof candidate.reference === "string" ? candidate.reference : "";
  return candRef > curRef ? candidate : current;
}

function pickWinningMetadata(current, candidate) {
  if (!candidate) return current;
  if (!current) return candidate;

  const curTime = parseInstant(current.metadataUpdatedAt);
  const candTime = parseInstant(candidate.metadataUpdatedAt);

  if (curTime === null && candTime !== null) return candidate;
  if (candTime === null && curTime !== null) return current;
  if (curTime !== null && candTime !== null && candTime !== curTime) {
    return candTime > curTime ? candidate : current;
  }

  const curTitle = normalizeTitleOverride(current.title);
  const candTitle = normalizeTitleOverride(candidate.title);
  if (candTitle !== curTitle) {
    return candTitle > curTitle ? candidate : current;
  }

  return !current.author && candidate.author ? { ...current, author: candidate.author } : current;
}

function localBookToCandidate(book) {
  const format = book.format
    || (book.type === "application/epub+zip" || /\.epub$/iu.test(book.name || "") ? "epub" : "pdf");
  const progressTime = book.progressUpdatedAt
    || (typeof book.updatedAt === "number" && book.updatedAt > 0 ? new Date(book.updatedAt).toISOString() : null);
  return {
    id: book.id,
    format,
    progress: {
      sectionIndex: Number.isInteger(book.page) ? book.page : 0,
      passageIndex: Number.isInteger(book.part) ? book.part : 0,
      updatedAt: progressTime
    },
    metadata: {
      title: normalizeTitleOverride(book.customTitle),
      author: typeof book.author === "string" ? book.author.trim() : "",
      metadataUpdatedAt: typeof book.metadataUpdatedAt === "string" ? book.metadataUpdatedAt : null
    },
    base: book
  };
}

/**
 * Deterministic merge across local books, peer device snapshots, and discovered originals.
 * Implements docs/SHARED_LIBRARY_V1.md rules without inferring deletions from omissions.
 */
export function mergeSnapshots({ localBooks = [], snapshots = [], fileEntries = [] } = {}) {
  const byId = new Map();

  function ensureEntry(id, format) {
    let entry = byId.get(id);
    if (!entry) {
      entry = {
        id,
        format: format === "epub" ? "epub" : "pdf",
        localBook: null,
        hasRemoteFile: false,
        progress: null,
        metadata: null,
        sourceTitle: "",
        sourceAuthor: "",
        size: null
      };
      byId.set(id, entry);
    } else if (format === "epub" || format === "pdf") {
      entry.format = entry.localBook?.format || entry.format || format;
    }
    return entry;
  }

  for (const book of localBooks) {
    if (!book || !isValidSha256(book.id)) continue;
    const candidate = localBookToCandidate(book);
    const entry = ensureEntry(book.id, candidate.format);
    entry.localBook = book;
    entry.format = candidate.format;
    entry.sourceTitle = book.title || book.name || "";
    entry.sourceAuthor = book.author || "";
    entry.size = book.size ?? entry.size;
    entry.progress = pickWinningProgress(entry.progress, candidate.progress);
    entry.metadata = pickWinningMetadata(entry.metadata, candidate.metadata);
  }

  for (const snapshot of snapshots) {
    if (!snapshot || typeof snapshot !== "object" || snapshot.schemaVersion !== 1) continue;
    const booksObj = snapshot.books;
    if (!booksObj || typeof booksObj !== "object") continue;
    for (const [id, raw] of Object.entries(booksObj)) {
      if (!isValidSha256(id) || !raw || typeof raw !== "object") continue;
      // Intentionally ignore iOS-only extension fields (iosBook, iosHistory, iosFaith, iosBuiltins).
      const format = raw.format === "epub" ? "epub" : "pdf";
      const entry = ensureEntry(id, format);
      if (raw.author && !entry.sourceAuthor) {
        entry.sourceAuthor = String(raw.author).trim();
      }
      if (raw.title && !entry.sourceTitle) {
        entry.sourceTitle = String(raw.title).trim();
      }
      if (raw.progress && typeof raw.progress === "object") {
        entry.progress = pickWinningProgress(entry.progress, {
          sectionIndex: Number.isInteger(raw.progress.sectionIndex) && raw.progress.sectionIndex >= 0
            ? raw.progress.sectionIndex : 0,
          passageIndex: Number.isInteger(raw.progress.passageIndex) && raw.progress.passageIndex >= 0
            ? raw.progress.passageIndex : 0,
          updatedAt: typeof raw.progress.updatedAt === "string" ? raw.progress.updatedAt : null
        });
      }
      const hasMetaDate = typeof raw.metadataUpdatedAt === "string" && raw.metadataUpdatedAt.trim().length > 0;
      const hasTitle = typeof raw.title === "string";
      if (hasMetaDate || hasTitle) {
        entry.metadata = pickWinningMetadata(entry.metadata, {
          title: hasTitle ? normalizeTitleOverride(raw.title) : "",
          author: typeof raw.author === "string" ? raw.author.trim() : "",
          metadataUpdatedAt: hasMetaDate ? raw.metadataUpdatedAt : null
        });
      }
    }
  }

  for (const fileInfo of fileEntries) {
    if (!fileInfo || !isValidSha256(fileInfo.id)) continue;
    const entry = ensureEntry(fileInfo.id, fileInfo.format);
    entry.hasRemoteFile = true;
    if (Number.isFinite(fileInfo.size)) entry.size = fileInfo.size;
    if (fileInfo.format === "epub" || fileInfo.format === "pdf") entry.format = fileInfo.format;
  }

  const merged = [];
  for (const entry of byId.values()) {
    const local = entry.localBook;
    const winningProgress = entry.progress;
    const winningMeta = entry.metadata;
    const ext = entry.format === "epub" ? "epub" : "pdf";
    const mime = ext === "epub" ? "application/epub+zip" : "application/pdf";
    const sectionIndex = winningProgress?.sectionIndex ?? local?.page ?? 0;
    const passageIndex = winningProgress?.passageIndex ?? local?.part ?? 0;
    const progressIso = winningProgress?.updatedAt ?? local?.progressUpdatedAt ?? null;
    const progressMillis = parseInstant(progressIso) ?? local?.updatedAt ?? 0;
    const customTitle = winningMeta?.metadataUpdatedAt
      ? normalizeTitleOverride(winningMeta.title)
      : (local?.customTitle ?? normalizeTitleOverride(winningMeta?.title));
    const displayFallback = entry.sourceTitle || `Book ${entry.id.slice(0, 8)}.${ext}`;

    merged.push({
      ...(local ?? {}),
      id: entry.id,
      format: ext,
      type: mime,
      name: local?.name || displayFallback,
      title: local?.title || entry.sourceTitle || displayFallback.replace(/\.(pdf|epub)$/iu, ""),
      customTitle,
      author: local?.author || winningMeta?.author || entry.sourceAuthor || "",
      size: entry.size ?? local?.size ?? null,
      page: sectionIndex,
      part: passageIndex,
      updatedAt: progressMillis,
      progressUpdatedAt: progressIso,
      metadataUpdatedAt: winningMeta?.metadataUpdatedAt ?? local?.metadataUpdatedAt ?? null,
      openedAt: local?.openedAt ?? 0,
      source: entry.hasRemoteFile ? "shared" : (local?.source || "local")
    });
  }

  return merged;
}

export function buildDeviceSnapshot({ libraryId, deviceId, books = [] }) {
  const normalizedLib = String(libraryId || "").trim().toLowerCase();
  const normalizedDev = String(deviceId || "").trim().toLowerCase();
  const entries = {};

  for (const book of books) {
    if (!book || BUILTIN_IDS.has(book.id) || !isValidSha256(book.id)) continue;
    const format = book.format === "epub" || book.type === "application/epub+zip" || /\.epub$/iu.test(book.name || "")
      ? "epub"
      : "pdf";
    const entry = { format };
    const titleOverride = normalizeTitleOverride(book.customTitle);
    if (titleOverride) {
      entry.title = titleOverride;
    }
    if (typeof book.author === "string" && book.author.trim()) {
      entry.author = book.author.trim();
    }
    if (typeof book.metadataUpdatedAt === "string" && book.metadataUpdatedAt.trim()) {
      entry.metadataUpdatedAt = book.metadataUpdatedAt;
    }
    const progressIso = book.progressUpdatedAt
      || (typeof book.updatedAt === "number" && book.updatedAt > 0 ? new Date(book.updatedAt).toISOString() : null);
    if (progressIso) {
      entry.progress = {
        sectionIndex: Number.isInteger(book.page) && book.page >= 0 ? book.page : 0,
        passageIndex: Number.isInteger(book.part) && book.part >= 0 ? book.part : 0,
        updatedAt: progressIso
      };
    }
    entries[book.id] = entry;
  }

  return {
    schemaVersion: 1,
    libraryId: normalizedLib,
    deviceId: normalizedDev,
    books: entries
  };
}

export function parseBookFilename(filename) {
  const match = /^([0-9a-f]{64})\.(pdf|epub)$/i.exec(filename || "");
  if (!match) return null;
  return { id: match[1].toLowerCase(), format: match[2].toLowerCase() };
}

async function computeSha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function getOptionalDir(parent, name) {
  try {
    return await parent.getDirectoryHandle(name, { create: false });
  } catch {
    return null;
  }
}

async function getOptionalFile(parent, name) {
  try {
    const handle = await parent.getFileHandle(name, { create: false });
    return await handle.getFile();
  } catch {
    return null;
  }
}

export async function inspectFolderHandle(selectedHandle) {
  const directMarker = await getOptionalFile(selectedHandle, "library.json");
  if (directMarker) {
    try {
      const validation = validateLibraryMarker(JSON.parse(await directMarker.text()));
      if (!validation.valid) {
        return { kind: "invalid-marker", reason: validation.reason, folderName: selectedHandle.name };
      }
      return { kind: "existing", rootHandle: selectedHandle, libraryId: validation.libraryId, folderName: selectedHandle.name };
    } catch {
      return { kind: "invalid-marker", reason: "library.json could not be parsed as valid JSON.", folderName: selectedHandle.name };
    }
  }
  const child = await getOptionalDir(selectedHandle, "Readroom Library v1");
  if (child) {
    const childMarker = await getOptionalFile(child, "library.json");
    if (childMarker) {
      try {
        const validation = validateLibraryMarker(JSON.parse(await childMarker.text()));
        if (!validation.valid) {
          return { kind: "invalid-marker", reason: validation.reason, folderName: child.name };
        }
        return { kind: "existing", rootHandle: child, libraryId: validation.libraryId, folderName: child.name };
      } catch {
        return { kind: "invalid-marker", reason: "Readroom Library v1/library.json could not be parsed as valid JSON.", folderName: child.name };
      }
    }
  }
  const plainFiles = [];
  if (typeof selectedHandle.entries === "function") {
    try {
      for await (const [name, handle] of selectedHandle.entries()) {
        if (handle.kind === "file" && /\.(pdf|epub)$/iu.test(name)) {
          plainFiles.push({ name, handle });
        }
      }
    } catch {
      // Ignore listing error and treat as a new folder candidate.
    }
  }
  return { kind: "new", selectedHandle, folderName: selectedHandle.name, plainFileCount: plainFiles.length, plainFiles };
}

function generateLibraryUuid() {
  if (typeof crypto?.randomUUID === "function") {
    return crypto.randomUUID().toLowerCase();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function createSharedLibraryInHandle(selectedHandle) {
  if (typeof selectedHandle.requestPermission === "function") {
    const perm = await selectedHandle.requestPermission({ mode: "readwrite" });
    if (perm !== "granted") {
      throw new Error("Write permission is required to create a new library folder.");
    }
  }
  const targetHandle = String(selectedHandle.name || "").trim().toLowerCase() === "readroom library v1"
    ? selectedHandle
    : await selectedHandle.getDirectoryHandle("Readroom Library v1", { create: true });

  const existingMarker = await getOptionalFile(targetHandle, "library.json");
  if (existingMarker) {
    throw new Error("A library.json marker already exists in that folder.");
  }

  const libraryId = generateLibraryUuid();
  const marker = { schemaVersion: 1, libraryId };
  const markerHandle = await targetHandle.getFileHandle("library.json", { create: true });
  const writable = await markerHandle.createWritable();
  await writable.write(JSON.stringify(marker, null, 2));
  await writable.close();

  await targetHandle.getDirectoryHandle("books", { create: true });
  await targetHandle.getDirectoryHandle("devices", { create: true });

  return { rootHandle: targetHandle, folderName: targetHandle.name, libraryId };
}

export async function writeBookFileToHandle(rootHandle, { id, format, file }) {
  const ext = format === "epub" ? "epub" : "pdf";
  const filename = `${id.toLowerCase()}.${ext}`;
  const booksDir = await rootHandle.getDirectoryHandle("books", { create: true });
  try {
    return await booksDir.getFileHandle(filename, { create: false });
  } catch {
    // Immutable original does not exist yet — write it now.
  }
  const fileHandle = await booksDir.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(await file.arrayBuffer());
  await writable.close();
  return fileHandle;
}

export async function resolveLibraryRootHandle(selectedHandle) {
  const directMarker = await getOptionalFile(selectedHandle, "library.json");
  if (directMarker) return selectedHandle;
  const child = await getOptionalDir(selectedHandle, "Readroom Library v1");
  if (child) {
    const childMarker = await getOptionalFile(child, "library.json");
    if (childMarker) return child;
  }
  return null;
}

export async function readSharedFolderHandle(rootHandle, { localBooks = [] } = {}) {
  const resolved = await resolveLibraryRootHandle(rootHandle);
  if (!resolved) {
    throw new Error("No valid Readroom Library v1 (library.json) was found in that folder.");
  }
  const markerFile = await getOptionalFile(resolved, "library.json");
  const markerJson = JSON.parse(await markerFile.text());
  const validation = validateLibraryMarker(markerJson);
  if (!validation.valid) {
    throw new Error(validation.reason);
  }

  const snapshots = [];
  const devicesDir = await getOptionalDir(resolved, "devices");
  if (devicesDir) {
    for await (const [name, handle] of devicesDir.entries()) {
      if (handle.kind !== "file" || !/\.json$/i.test(name)) continue;
      try {
        const file = await handle.getFile();
        const parsed = JSON.parse(await file.text());
        if (parsed?.schemaVersion === 1 && String(parsed.libraryId || "").toLowerCase() === validation.libraryId) {
          snapshots.push(parsed);
        }
      } catch {
        // Skip unreadable peer snapshot without breaking library access.
      }
    }
  }

  const fileEntries = [];
  const fileHandles = new Map();
  const booksDir = await getOptionalDir(resolved, "books");
  if (booksDir) {
    for await (const [name, handle] of booksDir.entries()) {
      if (handle.kind !== "file") continue;
      const parsed = parseBookFilename(name);
      if (!parsed) continue;
      try {
        const file = await handle.getFile();
        fileEntries.push({ ...parsed, size: file.size, name });
        fileHandles.set(parsed.id, handle);
      } catch {
        // Skip unreadable file entry.
      }
    }
  }

  const mergedBooks = mergeSnapshots({ localBooks, snapshots, fileEntries });
  return {
    rootHandle: resolved,
    folderName: resolved.name,
    libraryId: validation.libraryId,
    snapshotCount: snapshots.length,
    fileEntries,
    fileHandles,
    mergedBooks
  };
}

export async function readVerifiedFileFromHandle(fileHandle, expectedSha256) {
  const file = await fileHandle.getFile();
  const buffer = await file.arrayBuffer();
  const actual = await computeSha256Hex(buffer);
  if (actual !== expectedSha256.toLowerCase()) {
    throw new Error(`Checksum mismatch for ${file.name}.`);
  }
  return new File([buffer], file.name, {
    type: /\.epub$/i.test(file.name) ? "application/epub+zip" : "application/pdf"
  });
}

export async function writeDeviceSnapshotToHandle(rootHandle, { libraryId, deviceId, books, verifiedRemoteIds }) {
  const eligible = verifiedRemoteIds
    ? books.filter(book => verifiedRemoteIds.has(book.id))
    : books;
  const snapshot = buildDeviceSnapshot({ libraryId, deviceId, books: eligible });
  const devicesDir = await rootHandle.getDirectoryHandle("devices", { create: true });
  const fileHandle = await devicesDir.getFileHandle(`${deviceId.toLowerCase()}.json`, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(JSON.stringify(snapshot, null, 2));
  await writable.close();
  return snapshot;
}

export async function readSharedFolderFromFileList(fileList, { localBooks = [] } = {}) {
  const files = Array.from(fileList ?? []);
  if (!files.length) throw new Error("No files were selected.");

  const markerCandidates = files.filter(file => {
    const rel = (file.webkitRelativePath || file.name).replace(/\\/g, "/");
    return /(?:^|\/)library\.json$/i.test(rel);
  });
  const preferredMarker = markerCandidates.find(file =>
    /Readroom Library v1\/library\.json$/i.test((file.webkitRelativePath || file.name).replace(/\\/g, "/"))
  ) ?? markerCandidates[0];
  if (!preferredMarker) {
    const plainFiles = files.filter(file => /\.(pdf|epub)$/iu.test(file.name));
    if (plainFiles.length > 0) {
      const firstRel = (plainFiles[0].webkitRelativePath || plainFiles[0].name).replace(/\\/g, "/");
      const folderName = firstRel.includes("/") ? firstRel.split("/")[0] : "Selected folder";
      return { kind: "plain-files", folderName, plainFiles };
    }
    throw new Error("No Readroom Library v1 (library.json) or PDF/EPUB files were found in that folder.");
  }

  const markerPath = (preferredMarker.webkitRelativePath || preferredMarker.name).replace(/\\/g, "/");
  const rootPrefix = markerPath.slice(0, markerPath.length - "library.json".length);
  const folderName = rootPrefix.replace(/\/$/, "").split("/").pop() || "Readroom Library v1";

  const validation = validateLibraryMarker(JSON.parse(await preferredMarker.text()));
  if (!validation.valid) throw new Error(validation.reason);

  const snapshots = [];
  const fileEntries = [];
  const verifiedFiles = new Map();

  for (const file of files) {
    const rel = (file.webkitRelativePath || file.name).replace(/\\/g, "/");
    if (!rel.startsWith(rootPrefix)) continue;
    const sub = rel.slice(rootPrefix.length);
    if (/^devices\/[^/]+\.json$/i.test(sub)) {
      try {
        const parsed = JSON.parse(await file.text());
        if (parsed?.schemaVersion === 1 && String(parsed.libraryId || "").toLowerCase() === validation.libraryId) {
          snapshots.push(parsed);
        }
      } catch {
        // Ignore invalid snapshot file.
      }
    } else if (/^books\/[^/]+$/i.test(sub)) {
      const filename = sub.slice("books/".length);
      const parsed = parseBookFilename(filename);
      if (!parsed) continue;
      fileEntries.push({ ...parsed, size: file.size, name: filename });
      verifiedFiles.set(parsed.id, file);
    }
  }

  const mergedBooks = mergeSnapshots({ localBooks, snapshots, fileEntries });
  return {
    kind: "existing",
    folderName,
    libraryId: validation.libraryId,
    snapshotCount: snapshots.length,
    fileEntries,
    verifiedFiles,
    mergedBooks
  };
}
