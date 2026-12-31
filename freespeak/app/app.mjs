import { loadStudy, loopPassages, saveStudy, verseKey, verseRows } from "./bible-memorize.mjs";
import { bibleEdition, bibleEditions, bibleSpeech, readBible } from "./bible.mjs?v=bible-mode";
import { createNeuralPlayer, neuralVoices } from "./neural-audio.mjs";
import { readEpub } from "./epub.mjs";
import {
  clearHistory,
  deleteBook,
  deleteHistoryEntry,
  deleteMeta,
  getBook,
  getFile,
  getMeta,
  getOrCreateDeviceId,
  listHistory,
  pdfId,
  recentBooks,
  recordHistoryEntry,
  renameBook,
  resetBookProgress,
  saveBook,
  savePosition,
  setMeta,
  updateHistoryEntry
} from "./library.mjs?v=freespeak-mvp";
import { readPdf } from "./pdf.mjs";
import {
  createSharedLibraryInHandle,
  inspectFolderHandle,
  readSharedFolderFromFileList,
  readSharedFolderHandle,
  readVerifiedFileFromHandle,
  writeBookFileToHandle,
  writeDeviceSnapshotToHandle
} from "./shared-library.mjs?v=freespeak-mvp3";
import { availableVoices, hasSystemVoice, speak, speech } from "./speech.mjs";
import { skipBySeconds, speechChunks } from "./text.mjs";

const byId = id => document.getElementById(id);
const fileInput = byId("file");
const folderFallback = byId("folder-fallback");
const drop = byId("drop");
const status = byId("status");
const libraryStatus = byId("library-status");
const reader = byId("reader");
const voice = byId("voice");
const speed = byId("speed");
const play = byId("play");
const skipBack = byId("skip-back");
const skipForward = byId("skip-forward");
const autoTurn = byId("auto-turn");
const pageInput = byId("page");
const transcript = byId("transcript");
const biblePosition = byId("bible-position");
const bibleJump = byId("bible-jump");
const bibleBook = byId("bible-book");
const bibleChapter = byId("bible-chapter");
const readVerseNumbers = byId("read-verse-numbers");
const libraryButton = byId("library-button");
const historyDialog = byId("history-dialog");
const manageDialog = byId("book-manage-dialog");
const setupDialog = byId("library-setup-dialog");
const searchInput = byId("library-search");
const sortSelect = byId("library-sort");

const prefKeys = {
  voice: "readroom:voice",
  speed: "readroom:speed",
  autoTurn: "readroom:autoTurn",
  verseNumbers: "readroom:readVerseNumbers"
};

function readPref(key, fallback = null) {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

function writePref(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Session still works without localStorage.
  }
}

readVerseNumbers.checked = readPref(prefKeys.verseNumbers) === "true";
const savedSpeed = readPref(prefKeys.speed);
if (savedSpeed && Array.from(speed.options).some(opt => opt.value === savedSpeed)) {
  speed.value = savedSpeed;
}
const savedAutoTurn = readPref(prefKeys.autoTurn);
if (savedAutoTurn === "false") {
  autoTurn.checked = false;
}

let pages = [];
let bible;
let study;
let readingPage = 0;
let readingPart = 0;
let unit = "Page";
let voices = [];
let page = 0;
let part = 0;
let playback = "idle";
let speechQueue;
let showPassage = false;
let finishedPage = false;
let speechTimer;
let importing;
let activeBook;
let libraryRender = 0;
let cachedBooks = [];
let managedBook;
let sharedState = null; // { mode: 'handle'|'readonly', folderName, libraryId, rootHandle?, fileHandles?, fallbackFiles?, verifiedRemoteIds: Set }
let syncTimer;
let pendingHistoryPassage = null;
let pendingNewFolderHandle = null;
let localLibraryPrompted = false;
let preferredVoiceValue = readPref(prefKeys.voice, "");

const isIosDevice = typeof navigator !== "undefined" && (
  /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
);

function isEpub(bookOrFile) {
  const name = bookOrFile?.name || "";
  return bookOrFile?.format === "epub"
    || /\.epub$/iu.test(name)
    || bookOrFile?.type === "application/epub+zip";
}

function displayTitle(book) {
  if (!book) return "";
  return book.customTitle?.trim() || book.title?.trim() || (book.name || "").replace(/\.(pdf|epub)$/iu, "") || "Untitled";
}

function formatDate(value) {
  if (!value) return "";
  const ms = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const diff = Date.now() - ms;
  if (diff >= 0 && diff < 60_000) return "Just now";
  if (diff >= 0 && diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff >= 0 && diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function progressPercent(book) {
  if (book.completedAt) return 100;
  const total = Number.isInteger(book.totalPages) && book.totalPages > 0 ? book.totalPages : 0;
  if (!total) return 0;
  return Math.min(100, Math.max(0, Math.round(((book.page + 1) / total) * 100)));
}

function bookLocationText(book) {
  const edition = bibleEdition(book.id);
  if (edition) return book.reference || `Chapter ${book.page + 1}`;
  const label = isEpub(book) ? "Chapter" : "Page";
  const current = (book.page ?? 0) + 1;
  if (Number.isInteger(book.totalPages) && book.totalPages > 0) {
    return `${label} ${current} of ${book.totalPages}`;
  }
  return `${label} ${current}`;
}

function reportStorageError() {
  libraryStatus.textContent = "This browser couldn’t save or open your reading history. You can still import and listen.";
}

function renderSharedBar() {
  const bar = byId("shared-bar");
  if (!sharedState) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  byId("shared-folder-name").textContent = sharedState.folderName;
  const count = sharedState.verifiedRemoteIds.size;
  const modeLabel = sharedState.mode === "handle" ? "Synced folder" : "Read-only folder import";
  byId("shared-folder-meta").textContent = `${modeLabel} · ${count} shared ${count === 1 ? "book" : "books"}`;
  byId("shared-sync-button").hidden = sharedState.mode !== "handle";
}

function sortAndFilterBooks(books) {
  const query = (searchInput.value || "").trim().toLowerCase();
  const filtered = query
    ? books.filter(book =>
      displayTitle(book).toLowerCase().includes(query)
      || (book.author || "").toLowerCase().includes(query)
      || (book.name || "").toLowerCase().includes(query))
    : [...books];

  const mode = sortSelect.value || "recent";
  if (mode === "title") {
    filtered.sort((a, b) => displayTitle(a).localeCompare(displayTitle(b), undefined, { sensitivity: "base" }));
  } else if (mode === "author") {
    filtered.sort((a, b) =>
      (a.author || "~~~").localeCompare(b.author || "~~~", undefined, { sensitivity: "base" })
      || displayTitle(a).localeCompare(displayTitle(b), undefined, { sensitivity: "base" }));
  } else {
    filtered.sort((a, b) => Math.max(b.openedAt ?? 0, b.updatedAt ?? 0) - Math.max(a.openedAt ?? 0, a.updatedAt ?? 0));
  }
  return filtered;
}

function renderBookList(books) {
  cachedBooks = books;
  const list = byId("recent-list");
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.book : null;
  const visible = sortAndFilterBooks(books);
  byId("library-count").textContent = String(books.length);
  byId("recent").hidden = books.length === 0;
  byId("library-empty-filter").hidden = books.length === 0 || visible.length > 0;
  byId("empty-library-card").hidden = books.length > 0 || (!sharedState && !localLibraryPrompted);

  // Continue reading card only appears once a book has reading activity.
  const mostRecent = [...books]
    .filter(b => (b.openedAt ?? 0) > 0 || (b.updatedAt ?? 0) > 0 || (b.page ?? 0) > 0 || (b.part ?? 0) > 0)
    .sort((a, b) => Math.max(b.openedAt ?? 0, b.updatedAt ?? 0) - Math.max(a.openedAt ?? 0, a.updatedAt ?? 0))[0];
  const continueCard = byId("continue-card");
  if (mostRecent) {
    continueCard.hidden = false;
    byId("continue-title").textContent = displayTitle(mostRecent);
    const pct = progressPercent(mostRecent);
    const pieces = [bookLocationText(mostRecent)];
    if (pct > 0) pieces.push(mostRecent.completedAt ? "Completed" : `${pct}%`);
    const when = formatDate(mostRecent.openedAt || mostRecent.updatedAt);
    if (when) pieces.push(when);
    byId("continue-detail").textContent = pieces.join(" · ");
    byId("continue-progress-fill").style.width = `${pct || (mostRecent.page > 0 ? 5 : 0)}%`;
    byId("continue-button").onclick = () => openLibraryEntry(mostRecent);
  } else {
    continueCard.hidden = true;
  }

  list.replaceChildren(...visible.map(book => {
    const li = document.createElement("li");
    li.className = "book-row";

    const open = document.createElement("button");
    open.type = "button";
    open.className = "book-open";
    open.dataset.book = book.id;

    const info = document.createElement("div");
    info.className = "book-info";
    const titleEl = document.createElement("span");
    titleEl.className = "book-title";
    titleEl.textContent = displayTitle(book);

    const sub = document.createElement("span");
    sub.className = "book-sub";
    const badge = document.createElement("span");
    badge.className = "format-badge";
    const edition = bibleEdition(book.id);
    badge.textContent = edition ? "Bible" : (isEpub(book) ? "EPUB" : "PDF");
    sub.append(badge);
    if (book.author) {
      const authorEl = document.createElement("span");
      authorEl.textContent = book.author;
      sub.append(authorEl);
    }
    if (book.source === "shared") {
      const sharedEl = document.createElement("span");
      sharedEl.textContent = "Shared";
      sub.append(sharedEl);
    }
    info.append(titleEl, sub);

    const loc = document.createElement("div");
    loc.className = "book-location";
    const locMain = document.createElement("strong");
    if (book.completedAt) {
      locMain.className = "done-badge";
      locMain.textContent = "Completed";
    } else {
      const pct = progressPercent(book);
      locMain.textContent = pct > 0 ? `${bookLocationText(book)} · ${pct}%` : bookLocationText(book);
    }
    const locTime = document.createElement("span");
    locTime.textContent = formatDate(book.openedAt || book.updatedAt);
    loc.append(locMain, locTime);

    open.append(info, loc);
    open.addEventListener("click", () => openLibraryEntry(book));

    const manage = document.createElement("button");
    manage.type = "button";
    manage.className = "secondary book-manage-btn";
    manage.setAttribute("aria-label", `Manage ${displayTitle(book)}`);
    manage.title = "Rename, reset, or remove";
    manage.textContent = "✎";
    manage.addEventListener("click", () => openManageDialog(book));

    li.append(open, manage);
    return li;
  }));

  if (focusedId) list.querySelector(`[data-book="${focusedId}"]`)?.focus();
}

async function renderLibrary() {
  const request = ++libraryRender;
  try {
    const books = await recentBooks();
    if (request !== libraryRender) return;
    renderBookList(books);
  } catch {
    reportStorageError();
  }
}

function openLibraryEntry(book, targetSection = null) {
  const edition = bibleEdition(book.id);
  if (edition) return openBible(edition, targetSection);
  return openDocument({ savedId: book.id, targetSection });
}

function openManageDialog(book) {
  managedBook = book;
  byId("book-manage-name").value = displayTitle(book);
  const metaParts = [isEpub(book) ? "EPUB" : (bibleEdition(book.id) ? "Bible" : "PDF")];
  if (book.author) metaParts.push(book.author);
  metaParts.push(bookLocationText(book));
  byId("book-manage-meta").textContent = metaParts.join(" · ");
  manageDialog.showModal();
}

function scheduleSharedWrite() {
  if (!sharedState || sharedState.mode !== "handle" || !sharedState.rootHandle) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    flushSharedSnapshot().catch(() => {});
  }, 800);
}

async function flushSharedSnapshot() {
  if (!sharedState || sharedState.mode !== "handle" || !sharedState.rootHandle) return;
  const permission = await sharedState.rootHandle.queryPermission({ mode: "readwrite" }).catch(() => "denied");
  if (permission !== "granted") return;
  const deviceId = await getOrCreateDeviceId();
  const books = await recentBooks();
  await writeDeviceSnapshotToHandle(sharedState.rootHandle, {
    libraryId: sharedState.libraryId,
    deviceId,
    books,
    verifiedRemoteIds: sharedState.verifiedRemoteIds
  });
}

function updateReaderProgressUi() {
  const totalPages = pages.length || 1;
  const pct = Math.min(100, Math.max(0, Math.round(((page + 1) / totalPages) * 100)));
  byId("reader-progress-fill").style.width = `${pct}%`;
  const passageTotal = pages[page]?.length ?? 0;
  const indicator = byId("passage-indicator");
  if (passageTotal > 0) {
    indicator.textContent = `Passage ${Math.min(part + 1, passageTotal)} of ${passageTotal} · ${pct}%`;
  } else {
    indicator.textContent = `${pct}%`;
  }
}

function rememberPosition({ completed = false } = {}) {
  if (study?.memorizing) {
    if (study.page !== page) {
      study.page = page;
      saveStudy(study);
    }
    return;
  }
  readingPage = page;
  readingPart = part;
  updateReaderProgressUi();
  if (!activeBook) return;
  const unchanged = page === activeBook.page && part === activeBook.part && (!completed || Boolean(activeBook.completedAt));
  if (unchanged) return;
  const now = Date.now();
  const iso = new Date(now).toISOString();
  const changedPage = page !== activeBook.page || completed;
  activeBook = {
    ...activeBook,
    page,
    part,
    totalPages: pages.length,
    updatedAt: now,
    progressUpdatedAt: iso,
    completedAt: completed ? iso : (page < pages.length - 1 ? null : activeBook.completedAt ?? null)
  };
  if (bible) activeBook.reference = bible.chapters[page].reference;
  savePosition(activeBook).then(() => {
    if (changedPage) renderLibrary();
    scheduleSharedWrite();
  }).catch(reportStorageError);
}

function refreshVoices() {
  const selected = voice.value || preferredVoiceValue;
  voices = availableVoices();
  const options = voices.map(option => {
    const suffix = option.localService ? "" : " · Browser";
    return new Option(`${option.name} (${option.lang})${suffix}`, option.voiceURI);
  });
  if (hasSystemVoice) options.unshift(new Option("System default", ""));
  else if (!voices.length) options.push(new Option("No device voices available", ""));
  for (const option of neuralVoices) options.push(new Option(option.label, option.value));
  voice.replaceChildren(...options);
  if (selected && options.some(option => option.value === selected)) {
    voice.value = selected;
  } else if (!hasSystemVoice) {
    voice.value = (
      voices.find(option => option.default)
      ?? voices.find(option => option.lang === navigator.language)
      ?? voices[0]
    )?.voiceURI ?? "";
  }
  renderPlayback();
}

function renderPlayback() {
  const memorizing = study?.memorizing;
  const canPlay = (speech || neuralVoices.length) && (memorizing ? study.selected.size : pages[page]?.length);
  play.disabled = !canPlay;
  play.textContent = { idle: memorizing ? "Play loop" : "Play", playing: "Pause", paused: "Resume" }[playback];
  skipBack.disabled = Boolean(memorizing) || !pages[page]?.length;
  skipForward.disabled = Boolean(memorizing) || !pages[page]?.length;
  voice.disabled = !voices.length && !neuralVoices.length;

  const neuralVoice = neuralVoices.find(option => option.value === voice.value);
  const modelInfo = byId("voice-model-info");
  modelInfo.hidden = !neuralVoice;
  if (neuralVoice) {
    modelInfo.textContent = `English narration · ${neuralVoice.modelSize} MB voice model, plus first-use support files.`;
  }

  byId("seek-hint").hidden = Boolean(memorizing) || !pages[page]?.length;
  updateReaderProgressUi();

  const previousHighlight = transcript.querySelector("[aria-current]");
  const highlight = showPassage
    ? (memorizing ? transcript.querySelector(`[data-part="${part}"]`) : transcript.children[part])
    : undefined;
  if (previousHighlight === highlight) return;
  previousHighlight?.removeAttribute("aria-current");
  if (highlight) {
    highlight.setAttribute("aria-current", "true");
    requestAnimationFrame(() => {
      if (highlight.getAttribute("aria-current") === "true") followPassage(highlight);
    });
  }
}

function followPassage(highlight) {
  const line = highlight?.getClientRects()[0];
  if (!line) return;
  const inset = transcript.clientTop + parseFloat(getComputedStyle(transcript).paddingTop);
  const top = transcript.getBoundingClientRect().top + inset;
  transcript.scrollTop += line.top - top;
}

new ResizeObserver(() => followPassage(transcript.querySelector("[aria-current]"))).observe(transcript);

function renderPage() {
  const chapter = bible?.chapters[page];
  biblePosition.hidden = !chapter;
  byId("document-position").hidden = Boolean(chapter);
  byId("bible-verse-setting").hidden = !chapter;
  if (chapter) {
    biblePosition.textContent = chapter.reference;
    biblePosition.setAttribute("aria-label", `${chapter.reference}, choose Bible book and chapter`);
  }
  pageInput.value = page + 1;
  byId("position-label").textContent = unit;
  byId("previous").setAttribute("aria-label", `Previous ${unit.toLowerCase()}`);
  byId("next").setAttribute("aria-label", `Next ${unit.toLowerCase()}`);
  autoTurn.setAttribute("aria-label", unit === "Chapter" ? "Auto chapter advance" : "Auto page turn");
  autoTurn.nextSibling.textContent = unit === "Chapter" ? " Auto chapter advance" : " Auto page turn";
  byId("previous").disabled = page === 0;
  byId("next").disabled = page >= pages.length - 1;
  byId("bible-modes").hidden = !chapter;
  byId("memorize-actions").hidden = !study?.memorizing;
  byId("auto-turn-setting").hidden = Boolean(study?.memorizing);
  byId("bible-reading").setAttribute("aria-pressed", String(!study?.memorizing));
  byId("bible-memorize").setAttribute("aria-pressed", String(Boolean(study?.memorizing)));

  const spans = pages[page].map((text, index) => {
    const span = document.createElement("span");
    const number = chapter?.passages[index].number;
    if (number) {
      const label = document.createElement("sup");
      label.textContent = number;
      if (!study?.memorizing) span.className = "bible-verse";
      span.append(label);
    }
    if (!study?.memorizing) {
      span.dataset.part = String(index);
    }
    span.append(text + " ");
    return span;
  });

  if (study?.memorizing) {
    transcript.replaceChildren(...verseRows(chapter.passages).map(({ start, end, number }) => {
      const row = document.createElement(number ? "label" : "div");
      row.className = number ? "select-verse" : "verse-heading";
      let text = row;
      if (number) {
        const key = verseKey(page, start);
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.verse = key;
        checkbox.setAttribute("aria-label", `${chapter.reference}, verse ${number}: ${chapter.passages.slice(start, end).map(passage => passage.text).join(" ")}`);
        checkbox.addEventListener("change", () => changeSelection(selected => {
          if (checkbox.checked) selected.add(key);
          else selected.delete(key);
        }));
        text = document.createElement("span");
        row.append(checkbox, text);
      }
      for (let index = start; index < end; ++index) {
        spans[index].dataset.part = String(index);
        text.append(spans[index]);
      }
      return row;
    }));
    renderVerseSelection();
  } else {
    transcript.replaceChildren(...spans);
  }
  if (!pages[page].length) transcript.textContent = "This page has no selectable text.";
  transcript.scrollTop = 0;
  renderPlayback();
}

function renderVerseSelection() {
  const count = study.selected.size;
  byId("verse-selection-count").textContent = count
    ? `${count} ${count === 1 ? "verse" : "verses"} selected`
    : "Tap verses to select them.";
  byId("verse-deselect").disabled = !count;
  for (const checkbox of transcript.querySelectorAll("input[data-verse]")) {
    checkbox.checked = study.selected.has(checkbox.dataset.verse);
  }
}

function changeSelection(change) {
  if (!study?.memorizing) return;
  stop();
  showPassage = false;
  status.textContent = "";
  change(study.selected);
  saveStudy(study);
  renderVerseSelection();
  renderPlayback();
}

function setMemorizing(enabled) {
  if (!study || study.memorizing === enabled) return;
  stop();
  study.memorizing = enabled;
  if (enabled) {
    study.page ??= page;
    page = study.page;
    part = 0;
  } else {
    page = readingPage;
    part = readingPart;
  }
  saveStudy(study);
  showPassage = false;
  finishedPage = false;
  status.textContent = "";
  renderPage();
}

function stop() {
  const queue = speechQueue;
  speechQueue = undefined;
  playback = "idle";
  clearTimeout(speechTimer);
  if (queue?.engine) queue.engine.stop();
  else if (queue?.entries.size) speech.cancel();
  renderPlayback();
}

function usePosition(position) {
  const changedPage = page !== position.page;
  page = position.page;
  part = position.part;
  showPassage = true;
  if (changedPage) renderPage();
  else renderPlayback();
  rememberPosition();
}

function logCompletedPassage(position) {
  if (!activeBook || study?.memorizing) return;
  const text = pages[position.page]?.[position.part];
  if (!text) return;
  const chapterRef = bible?.chapters[position.page]?.reference;
  recordHistoryEntry({
    bookId: activeBook.id,
    bookTitle: displayTitle(activeBook),
    unit: chapterRef || unit,
    sectionIndex: position.page,
    passageIndex: position.part,
    text
  }).catch(() => {});
}

function speechPosition(pageIdx, partIdx, engine) {
  const number = bible?.chapters[pageIdx].passages[partIdx].number;
  const text = bibleSpeech(pages[pageIdx][partIdx], number, readVerseNumbers.checked);
  const chunks = bible && !engine && text.length > 220 ? speechChunks(text) : [text];
  return { page: pageIdx, part: partIdx, chunks, fragment: 0 };
}

function nextPosition(position, queue) {
  const { page: curPage, part: curPart, chunks, fragment } = position;
  if (fragment + 1 < chunks.length) return { ...position, fragment: fragment + 1 };
  if (queue.loop) {
    const loopIndex = (position.loopIndex + 1) % queue.loop.length;
    const next = queue.loop[loopIndex];
    return { ...speechPosition(next.page, next.part, queue.engine), loopIndex };
  }
  if (curPart + 1 < pages[curPage].length) return speechPosition(curPage, curPart + 1, queue.engine);
  if (!autoTurn.checked) return;
  const next = pages.findIndex((passages, index) => index > curPage && passages.length);
  if (next >= 0) return speechPosition(next, 0, queue.engine);
}

function interruptSpeech(queue, message, retry = false) {
  if (speechQueue !== queue) return;
  const position = queue.entries.keys().next().value;
  if (position) usePosition(position);
  stop();
  if (position && retry && queue.heard && !queue.retried && !document.hidden) {
    playPart(position);
    return;
  }
  status.textContent = message;
}

function watchSpeech(queue) {
  clearTimeout(speechTimer);
  const position = queue.entries.keys().next().value;
  if (!position || playback !== "playing") return;
  const started = queue.started === position;
  if (!started && queue.engine) return;
  const duration = started
    ? 8000 + position.chunks[position.fragment].length * 150 / queue.rate
    : 6000;
  speechTimer = setTimeout(() => {
    if (speechQueue !== queue || playback !== "playing" || queue.entries.keys().next().value !== position) return;
    interruptSpeech(queue, "Speech didn’t continue. Tap Play to resume here.", !queue.engine);
  }, duration);
}

function fillSpeechQueue(queue) {
  const lookahead = queue.engine ? 6 : 2;
  while (speechQueue === queue && queue.next && queue.entries.size < lookahead) {
    const position = queue.next;
    queue.next = nextPosition(position, queue);
    queue.entries.set(position, null);
    const speakPassage = queue.engine?.speak ?? speak;
    const utterance = speakPassage(position.chunks[position.fragment], queue.voice, queue.rate, () => {
      if (speechQueue !== queue) return;
      queue.heard = true;
      queue.started = position;
      pendingHistoryPassage = position;
      if (queue.engine) status.textContent = "";
      usePosition(position);
      watchSpeech(queue);
      fillSpeechQueue(queue);
    }, () => {
      if (speechQueue !== queue) return;
      const isLastFragment = position.fragment + 1 >= position.chunks.length;
      if (isLastFragment) {
        logCompletedPassage(position);
        pendingHistoryPassage = null;
      }
      queue.entries.delete(position);
      if (queue.entries.size) {
        watchSpeech(queue);
        return;
      }
      stop();
      finishedPage = true;
      const more = pages.some((chunks, index) => index > position.page && chunks.length);
      if (!more && !queue.loop) {
        rememberPosition({ completed: true });
        status.textContent = "Finished reading this book.";
      } else {
        status.textContent = more ? `End of ${unit.toLowerCase()}. Choose Next to continue.` : "Finished reading.";
      }
    }, event => {
      setTimeout(() => {
        interruptSpeech(queue, queue.engine
          ? "This voice couldn’t play the passage. Tap Play to retry or choose another voice."
          : event?.error === "not-allowed"
          ? "Your browser blocked speech. Tap Play to resume here."
          : "Playback stopped. Tap Play to resume here.");
      }, 0);
    });
    if (queue.entries.has(position)) queue.entries.set(position, utterance);
  }
}

function playPart(retryPosition) {
  const neural = neuralVoices.find(option => option.value === voice.value);
  const selected = voices.find(option => option.voiceURI === voice.value);
  const loop = study?.memorizing ? loopPassages(bible.chapters, study.selected) : null;
  if ((loop ? !loop.length : !pages[page]?.[part]) || (!neural && !speech)) return;
  if (!neural && !selected && !hasSystemVoice) {
    status.textContent = "Choose a voice in Playback settings, or tap Play to check for device voices again.";
    return;
  }
  let engine;
  if (neural) {
    try {
      engine = createNeuralPlayer(neural.model, message => { status.textContent = message; });
    } catch {
      status.textContent = "This voice couldn’t start. Choose another voice or tap Play to try again.";
      return;
    }
  }
  if (finishedPage) part = 0;
  finishedPage = false;
  playback = "playing";
  const position = retryPosition ?? (loop
    ? { ...speechPosition(loop[0].page, loop[0].part, engine), loopIndex: 0 }
    : speechPosition(page, part, engine));
  const queue = {
    entries: new Map(), next: position, voice: neural?.id ?? selected,
    rate: Number(speed.value), engine, loop, retried: Boolean(retryPosition)
  };
  speechQueue = queue;
  usePosition(position);
  fillSpeechQueue(queue);
  watchSpeech(queue);
}

function goToPage(number) {
  const wasPlaying = playback === "playing";
  stop();
  page = Math.min(pages.length - 1, Math.max(0, number));
  part = 0;
  showPassage = false;
  finishedPage = false;
  status.textContent = "";
  renderPage();
  rememberPosition();
  if (wasPlaying && !study?.memorizing && pages[page].length) playPart();
}

function skipSeconds(deltaSeconds) {
  if (study?.memorizing || !pages[page]?.length) return;
  const wasPlaying = playback === "playing";
  const wasPaused = playback === "paused";
  const target = skipBySeconds(pages, page, part, deltaSeconds, Number(speed.value) || 1);
  stop();
  const changedPage = target.page !== page;
  page = target.page;
  part = target.part;
  showPassage = true;
  finishedPage = false;
  status.textContent = "";
  if (changedPage) renderPage();
  else renderPlayback();
  rememberPosition();
  if (wasPlaying) playPart();
  else if (wasPaused) playback = "paused", renderPlayback();
}

function returnToLibrary() {
  stop();
  rememberPosition();
  reader.hidden = true;
  libraryButton.hidden = true;
  byId("intro").hidden = false;
  status.textContent = "";
  renderLibrary();
}

function beginOpening() {
  importing?.abort();
  stop();
  const controller = new AbortController();
  importing = controller;
  reader.hidden = true;
  libraryButton.hidden = true;
  byId("intro").hidden = false;
  pages = [];
  bible = undefined;
  study = undefined;
  showPassage = false;
  finishedPage = false;
  activeBook = undefined;
  libraryStatus.textContent = "";
  status.textContent = "Opening book…";
  return controller;
}

function showReader({ extracted, title, author, stored, firstPage, sectionUnit, targetSection }) {
  activeBook = stored;
  pages = extracted;
  unit = sectionUnit;
  const desiredPage = Number.isInteger(targetSection) && extracted[targetSection]
    ? targetSection
    : (extracted[stored?.page] ? stored.page : firstPage);
  page = desiredPage;
  part = Number.isInteger(targetSection)
    ? 0
    : (pages[page][stored?.part] ? stored.part : 0);
  readingPage = page;
  readingPart = part;
  if (study?.memorizing && study.page !== undefined && !Number.isInteger(targetSection)) {
    page = study.page;
    part = 0;
  }
  byId("title").textContent = title;
  const metaParts = [];
  if (author) metaParts.push(author);
  metaParts.push(`${pages.length} ${sectionUnit.toLowerCase()}${pages.length === 1 ? "" : "s"}`);
  byId("book-meta").textContent = metaParts.join(" · ");
  byId("total").textContent = `of ${pages.length}`;
  pageInput.max = pages.length;
  status.textContent = "";
  byId("intro").hidden = true;
  reader.hidden = false;
  libraryButton.hidden = false;
  refreshVoices();
  renderPage();
  play.focus();
}

async function openBible(edition, targetSection = null) {
  const { signal } = beginOpening();
  try {
    const content = await readBible(edition, signal);
    let stored;
    try {
      const saved = await getBook(edition.id);
      signal.throwIfAborted();
      const section = Number.isInteger(targetSection) && content.chapters[targetSection]
        ? targetSection
        : (content.chapters[saved?.page] ? saved.page : 0);
      stored = {
        ...saved,
        id: edition.id,
        name: edition.title,
        title: edition.title,
        format: "bible",
        totalPages: content.chapters.length,
        page: section,
        part: Number.isInteger(targetSection) ? 0 : (saved?.part ?? 0),
        updatedAt: saved?.updatedAt ?? 0,
        openedAt: Date.now(),
        reference: content.chapters[section].reference
      };
      await savePosition(stored);
    } catch {
      if (!signal.aborted) reportStorageError();
    }
    signal.throwIfAborted();
    bible = content;
    study = loadStudy(edition.id, content.chapters);
    showReader({
      extracted: content.chapters.map(chapter => chapter.passages.map(passage => passage.text)),
      title: displayTitle(stored) || edition.title,
      author: "Public Domain Scripture",
      stored,
      firstPage: 0,
      sectionUnit: "Chapter",
      targetSection
    });
    if (stored) renderLibrary();
  } catch {
    if (!signal.aborted) status.textContent = "Could not open this Bible edition. Try again.";
  }
}

async function extractAndSaveFile(documentFile, { idOverride, progress, signal } = {}) {
  const epub = isEpub(documentFile);
  const kind = epub ? "chapter" : "page";
  const data = await documentFile.arrayBuffer();
  const id = idOverride ?? await pdfId(data);
  signal?.throwIfAborted();
  const bookContent = epub
    ? await readEpub(data, (n, t) => progress?.(`Reading ${kind} ${n} of ${t}…`), signal)
    : await readPdf(data, (n, t) => progress?.(`Reading ${kind} ${n} of ${t}…`), signal);
  const extracted = bookContent.pages;
  if (!extracted.some(chunks => chunks.length)) {
    const err = new Error(epub
      ? "This EPUB has no readable text."
      : "This PDF has no selectable text. Scanned PDFs need text recognition before they can be read aloud.");
    err.name = "EmptyTextError";
    throw err;
  }
  const firstPage = extracted.findIndex(chunks => chunks.length);
  const saved = await getBook(id).catch(() => null);
  const restoredPage = saved && extracted[saved.page] ? saved.page : firstPage;
  const restoredPart = saved && extracted[restoredPage][saved.part] ? saved.part : 0;
  const fallbackTitle = documentFile.name.replace(/\.(pdf|epub)$/iu, "");
  const book = {
    ...(saved ?? {}),
    id,
    name: saved?.name || documentFile.name,
    title: bookContent.title || saved?.title || fallbackTitle,
    customTitle: saved?.customTitle ?? "",
    author: bookContent.author || saved?.author || "",
    type: epub ? "application/epub+zip" : "application/pdf",
    format: epub ? "epub" : "pdf",
    size: documentFile.size,
    totalPages: extracted.length,
    page: restoredPage,
    part: restoredPart,
    updatedAt: saved?.updatedAt || Date.now(),
    progressUpdatedAt: saved?.progressUpdatedAt || new Date().toISOString(),
    openedAt: Date.now(),
    source: saved?.source || (sharedState?.verifiedRemoteIds.has(id) ? "shared" : "local")
  };
  if (sharedState?.mode === "handle" && sharedState.rootHandle) {
    try {
      const writtenHandle = await writeBookFileToHandle(sharedState.rootHandle, {
        id,
        format: book.format,
        file: documentFile
      });
      sharedState.verifiedRemoteIds.add(id);
      sharedState.fileHandles?.set(id, writtenHandle);
      book.source = "shared";
      renderSharedBar();
    } catch {
      // Keep local copy playable even if writing to the shared folder fails.
    }
  }
  await saveBook(book, documentFile);
  scheduleSharedWrite();
  return { book, extracted, firstPage, epub };
}

async function openDocument({ documentFile, savedId, targetSection = null }) {
  if (!documentFile && !savedId) return;
  const controller = beginOpening();
  let epub = false;
  try {
    if (savedId) {
      documentFile = await getFile(savedId);
      if (!documentFile && sharedState?.mode === "handle" && sharedState.fileHandles?.has(savedId)) {
        status.textContent = "Loading verified copy from shared folder…";
        documentFile = await readVerifiedFileFromHandle(sharedState.fileHandles.get(savedId), savedId);
      } else if (!documentFile && sharedState?.fallbackFiles?.has(savedId)) {
        documentFile = sharedState.fallbackFiles.get(savedId);
      }
    }
    if (!documentFile) {
      status.textContent = "This book’s file isn’t cached here yet. Re-import the file or reopen its Readroom Library v1 folder.";
      return;
    }
    epub = isEpub(documentFile);
    const { book, extracted, firstPage } = await extractAndSaveFile(documentFile, {
      idOverride: savedId,
      signal: controller.signal,
      progress: msg => { status.textContent = msg; }
    });
    if (controller.signal.aborted) return;
    showReader({
      extracted,
      title: displayTitle(book),
      author: book.author,
      stored: book,
      firstPage,
      sectionUnit: epub ? "Chapter" : "Page",
      targetSection
    });
    renderLibrary();
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error.name === "PasswordException") {
      status.textContent = "This PDF is password-protected. Import an unlocked copy.";
    } else if (error.name === "EpubDrmError") {
      status.textContent = "This EPUB is DRM-protected. Import a DRM-free copy.";
    } else if (error.name === "EpubSizeError" || error.name === "EmptyTextError") {
      status.textContent = error.message;
    } else {
      status.textContent = `Could not open this ${epub ? "EPUB" : "PDF"}. ${error.message || "Try another file."}`;
    }
  }
}

async function importFiles(fileList) {
  const files = Array.from(fileList ?? []).filter(f => /\.(pdf|epub)$/iu.test(f.name) || f.type === "application/pdf" || f.type === "application/epub+zip");
  if (!files.length) return;
  if (files.length === 1) {
    return openDocument({ documentFile: files[0] });
  }
  let imported = 0;
  let failed = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    status.textContent = `Importing ${i + 1} of ${files.length}: ${f.name}…`;
    try {
      await extractAndSaveFile(f);
      imported++;
    } catch {
      failed++;
    }
  }
  status.textContent = `Imported ${imported} ${imported === 1 ? "book" : "books"}${failed ? ` (${failed} failed)` : ""}.`;
  await renderLibrary();
}

async function applySharedFolderResult(result, mode, rootHandle = null) {
  const verifiedRemoteIds = new Set(result.fileEntries.map(entry => entry.id));
  sharedState = {
    mode,
    folderName: result.folderName,
    libraryId: result.libraryId,
    rootHandle,
    fileHandles: result.fileHandles ?? null,
    fallbackFiles: result.verifiedFiles ?? null,
    verifiedRemoteIds
  };

  for (const book of result.mergedBooks) {
    const existingFile = await getFile(book.id).catch(() => null);
    await savePosition(book);
    if (!existingFile && mode === "readonly" && result.verifiedFiles?.has(book.id)) {
      const f = result.verifiedFiles.get(book.id);
      await saveBook(book, f);
    }
  }
  if (mode === "handle" && rootHandle) {
    await setMeta("sharedFolderHandle", rootHandle).catch(() => {});
    await flushSharedSnapshot().catch(() => {});
  }
  renderSharedBar();
  await renderLibrary();
  libraryStatus.textContent = `Opened ${result.folderName} · ${result.fileEntries.length} shared ${result.fileEntries.length === 1 ? "book" : "books"}, ${result.snapshotCount} device ${result.snapshotCount === 1 ? "snapshot" : "snapshots"}.`;
}

function resetSetupDialogUi() {
  pendingNewFolderHandle = null;
  const errEl = byId("library-setup-error");
  errEl.hidden = true;
  errEl.textContent = "";
  byId("library-setup-confirm").hidden = true;
  byId("library-setup-actions").hidden = false;
}

function openSharedFolderPicker() {
  libraryStatus.textContent = "";
  resetSetupDialogUi();
  const msg = byId("library-setup-message");
  const pickBtn = byId("library-setup-pick-folder");
  const importLabel = byId("library-setup-import");
  const localBtn = byId("library-setup-use-local");

  if (typeof window.showDirectoryPicker === "function") {
    msg.textContent = "Choose an existing Readroom Library v1 folder to open its books, or pick any empty/new folder to create a fresh FreeSpeak library.";
    pickBtn.textContent = "Open or create library folder";
    pickBtn.hidden = false;
    importLabel.hidden = true;
    localBtn.hidden = false;
  } else if (isIosDevice) {
    msg.textContent = "Safari on iPhone and iPad doesn’t allow web apps to connect directly to a live folder. You can build your library right here by importing PDFs or EPUBs from Files, iCloud Drive, or Google Drive—or open a synced Readroom Library v1 folder in Chrome/Edge on desktop or in the FreeSpeak Reader app.";
    pickBtn.hidden = true;
    importLabel.hidden = false;
    localBtn.hidden = true;
  } else {
    msg.textContent = "This browser doesn’t support writable folder sync directly. You can open an existing library folder read-only (or import PDFs/EPUBs from it), or build your library locally in this browser.";
    pickBtn.textContent = "Open existing library folder (read-only)";
    pickBtn.hidden = false;
    importLabel.hidden = true;
    localBtn.hidden = false;
  }
  setupDialog.showModal();
}

async function runDirectoryPickerFlow() {
  resetSetupDialogUi();
  if (typeof window.showDirectoryPicker !== "function") {
    setupDialog.close();
    folderFallback.click();
    return;
  }
  const errEl = byId("library-setup-error");
  try {
    const handle = await window.showDirectoryPicker({ mode: "readwrite" });
    const info = await inspectFolderHandle(handle);
    if (info.kind === "existing") {
      const localBooks = await recentBooks();
      const result = await readSharedFolderHandle(info.rootHandle, { localBooks });
      setupDialog.close();
      await applySharedFolderResult(result, "handle", result.rootHandle);
    } else if (info.kind === "invalid-marker") {
      errEl.textContent = `${info.reason} No files were changed.`;
      errEl.hidden = false;
    } else {
      pendingNewFolderHandle = info.selectedHandle;
      byId("library-setup-confirm-text").textContent =
        `No FreeSpeak library was found in “${info.folderName}”. Create a new Readroom Library v1 folder inside it?`;
      byId("library-setup-actions").hidden = true;
      byId("library-setup-confirm").hidden = false;
    }
  } catch (error) {
    if (error?.name === "AbortError") return;
    errEl.textContent = error?.message || "Could not open that folder.";
    errEl.hidden = false;
  }
}

async function syncCurrentSharedFolder() {
  if (!sharedState || sharedState.mode !== "handle" || !sharedState.rootHandle) return;
  try {
    const localBooks = await recentBooks();
    const result = await readSharedFolderHandle(sharedState.rootHandle, { localBooks });
    await applySharedFolderResult(result, "handle", result.rootHandle);
  } catch (error) {
    libraryStatus.textContent = error?.message || "Sync failed. Check folder permission and try again.";
  }
}

async function restoreSavedFolderHandle() {
  try {
    const handle = await getMeta("sharedFolderHandle");
    if (!handle || typeof handle.queryPermission !== "function") return;
    const perm = await handle.queryPermission({ mode: "readwrite" });
    if (perm !== "granted") {
      libraryStatus.textContent = `Previously connected folder “${handle.name}” needs permission. Click Open folder to reconnect.`;
      return;
    }
    const localBooks = await recentBooks();
    const result = await readSharedFolderHandle(handle, { localBooks });
    await applySharedFolderResult(result, "handle", result.rootHandle);
  } catch {
    // Saved folder moved or unavailable; keep local library usable.
  }
}

async function renderHistoryDialog() {
  const entries = await listHistory().catch(() => []);
  const container = byId("history-groups");
  const empty = byId("history-empty");
  byId("history-clear-all").disabled = entries.length === 0;
  empty.hidden = entries.length > 0;
  if (!entries.length) {
    container.replaceChildren();
    return;
  }

  const groups = new Map();
  for (const entry of entries) {
    let arr = groups.get(entry.bookId);
    if (!arr) {
      arr = [];
      groups.set(entry.bookId, arr);
    }
    arr.push(entry);
  }

  container.replaceChildren(...Array.from(groups.entries()).map(([bookId, items]) => {
    const groupEl = document.createElement("section");
    groupEl.className = "history-group";
    const heading = document.createElement("h3");
    heading.textContent = `${items[0].bookTitle} (${items.length})`;
    groupEl.append(heading);

    for (const entry of items) {
      const itemEl = document.createElement("div");
      itemEl.className = "history-item";

      const head = document.createElement("div");
      head.className = "history-item-head";
      const locSpan = document.createElement("span");
      locSpan.textContent = `${entry.unit} ${entry.sectionIndex + 1}`;
      const timeSpan = document.createElement("span");
      timeSpan.textContent = formatDate(entry.readAt);
      head.append(locSpan, timeSpan);

      const textEl = document.createElement("p");
      textEl.className = "history-text";
      textEl.textContent = entry.text;

      itemEl.append(head, textEl);
      if (entry.note) {
        const noteEl = document.createElement("p");
        noteEl.className = "history-note";
        noteEl.textContent = `Note: ${entry.note}`;
        itemEl.append(noteEl);
      }

      const actions = document.createElement("div");
      actions.className = "history-item-actions";
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "secondary";
      openBtn.textContent = "Open here";
      openBtn.addEventListener("click", () => {
        historyDialog.close();
        const book = cachedBooks.find(b => b.id === bookId) ?? { id: bookId, name: entry.bookTitle };
        openLibraryEntry(book, entry.sectionIndex);
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "secondary";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", () => {
        const editor = document.createElement("div");
        editor.className = "history-editor";
        const ta = document.createElement("textarea");
        ta.value = entry.text;
        const noteInput = document.createElement("input");
        noteInput.type = "text";
        noteInput.placeholder = "Optional personal note…";
        noteInput.value = entry.note || "";
        const row = document.createElement("div");
        row.className = "history-item-actions";
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "primary";
        saveBtn.textContent = "Save";
        saveBtn.addEventListener("click", async () => {
          await updateHistoryEntry(entry.id, ta.value, noteInput.value);
          renderHistoryDialog();
        });
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "secondary";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", () => renderHistoryDialog());
        row.append(saveBtn, cancelBtn);
        editor.append(ta, noteInput, row);
        itemEl.replaceChildren(head, editor);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "secondary danger";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", async () => {
        await deleteHistoryEntry(entry.id);
        renderHistoryDialog();
      });

      actions.append(openBtn, editBtn, delBtn);
      itemEl.append(actions);
      groupEl.append(itemEl);
    }

    return groupEl;
  }));
}

// Event bindings
byId("home-brand").addEventListener("click", () => {
  if (!reader.hidden) returnToLibrary();
});
libraryButton.addEventListener("click", returnToLibrary);
byId("history-button").addEventListener("click", async () => {
  await renderHistoryDialog();
  historyDialog.showModal();
});
byId("history-clear-all").addEventListener("click", async () => {
  await clearHistory();
  renderHistoryDialog();
});

byId("open-folder-button").addEventListener("click", openSharedFolderPicker);
byId("hero-open-folder").addEventListener("click", openSharedFolderPicker);
byId("library-setup-pick-folder").addEventListener("click", runDirectoryPickerFlow);
byId("library-setup-import").addEventListener("click", () => {
  localLibraryPrompted = true;
  setupDialog.close();
  renderBookList(cachedBooks);
});
byId("library-setup-use-local").addEventListener("click", () => {
  localLibraryPrompted = true;
  setupDialog.close();
  renderBookList(cachedBooks);
});
byId("library-setup-confirm-cancel").addEventListener("click", resetSetupDialogUi);
byId("library-setup-confirm-create").addEventListener("click", async () => {
  if (!pendingNewFolderHandle) return;
  const errEl = byId("library-setup-error");
  try {
    const created = await createSharedLibraryInHandle(pendingNewFolderHandle);
    const localBooks = await recentBooks();
    const result = await readSharedFolderHandle(created.rootHandle, { localBooks });
    resetSetupDialogUi();
    setupDialog.close();
    await applySharedFolderResult(result, "handle", created.rootHandle);
    if (!result.mergedBooks.length) {
      libraryStatus.textContent = `Created new library “${created.folderName}”. Import your first PDF or EPUB to get started.`;
    }
  } catch (error) {
    resetSetupDialogUi();
    errEl.textContent = error?.message || "Could not create a new library in that folder.";
    errEl.hidden = false;
  }
});
byId("shared-sync-button").addEventListener("click", syncCurrentSharedFolder);
byId("shared-disconnect-button").addEventListener("click", async () => {
  sharedState = null;
  await deleteMeta("sharedFolderHandle").catch(() => {});
  renderSharedBar();
  renderBookList(cachedBooks);
  libraryStatus.textContent = "Disconnected shared folder. Local copies remain available in this browser.";
});

folderFallback.addEventListener("change", async () => {
  const files = folderFallback.files;
  folderFallback.value = "";
  if (!files?.length) return;
  try {
    const localBooks = await recentBooks();
    const result = await readSharedFolderFromFileList(files, { localBooks });
    if (result.kind === "plain-files") {
      await importFiles(result.plainFiles);
      libraryStatus.textContent = `Imported PDFs/EPUBs from “${result.folderName}” into your local browser library.`;
    } else {
      await applySharedFolderResult(result, "readonly", null);
    }
  } catch (error) {
    libraryStatus.textContent = error?.message || "Could not read that shared library folder.";
  }
});

searchInput.addEventListener("input", () => renderBookList(cachedBooks));
sortSelect.addEventListener("change", () => renderBookList(cachedBooks));

byId("book-manage-cancel").addEventListener("click", () => manageDialog.close());
byId("book-manage-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!managedBook) return;
  await renameBook(managedBook.id, byId("book-manage-name").value);
  manageDialog.close();
  scheduleSharedWrite();
  renderLibrary();
});
byId("book-reset-progress").addEventListener("click", async () => {
  if (!managedBook) return;
  await resetBookProgress(managedBook.id, 0);
  manageDialog.close();
  scheduleSharedWrite();
  renderLibrary();
});
byId("book-delete-local").addEventListener("click", async () => {
  if (!managedBook) return;
  await deleteBook(managedBook.id);
  manageDialog.close();
  renderLibrary();
});

byId("bible-reading").addEventListener("click", () => setMemorizing(false));
byId("bible-memorize").addEventListener("click", () => setMemorizing(true));
byId("verse-deselect").addEventListener("click", () => changeSelection(selected => selected.clear()));

const editionDialog = byId("bible-editions");
byId("bible-mode").addEventListener("click", () => editionDialog.showModal());
byId("bible-edition-list").replaceChildren(...bibleEditions.map(edition => {
  const button = document.createElement("button");
  button.className = "secondary";
  button.type = "button";
  button.textContent = edition.title;
  button.addEventListener("click", () => {
    editionDialog.close();
    openBible(edition);
  });
  return button;
}));

function updateBibleChapters() {
  const book = bible.books[Number(bibleBook.value)];
  bibleChapter.replaceChildren(...book.chapters.map((chapter, index) =>
    new Option(String(chapter.number), String(book.start + index))));
}

biblePosition.addEventListener("click", () => {
  const current = bible.books.findLastIndex(book => book.start <= page);
  bibleBook.replaceChildren(...bible.books.map((book, index) => new Option(book.name, String(index))));
  bibleBook.value = String(current);
  updateBibleChapters();
  bibleChapter.value = String(page);
  bibleJump.showModal();
});
bibleBook.addEventListener("change", updateBibleChapters);
byId("bible-jump-cancel").addEventListener("click", () => bibleJump.close());
byId("bible-jump-form").addEventListener("submit", event => {
  event.preventDefault();
  const section = Number(bibleChapter.value);
  bibleJump.close();
  if (section !== page) goToPage(section);
});

readVerseNumbers.addEventListener("change", () => writePref(prefKeys.verseNumbers, readVerseNumbers.checked));
voice.addEventListener("change", () => {
  preferredVoiceValue = voice.value;
  writePref(prefKeys.voice, voice.value);
});
speed.addEventListener("change", () => writePref(prefKeys.speed, speed.value));
autoTurn.addEventListener("change", () => writePref(prefKeys.autoTurn, autoTurn.checked));

// Tap any passage in Reading mode to jump narration immediately.
transcript.addEventListener("click", event => {
  if (study?.memorizing) return;
  const target = event.target.closest("[data-part]");
  if (!target || !transcript.contains(target)) return;
  const index = Number(target.dataset.part);
  if (!Number.isInteger(index) || !pages[page]?.[index]) return;
  const wasPlaying = playback === "playing";
  stop();
  part = index;
  showPassage = true;
  finishedPage = false;
  status.textContent = "";
  renderPlayback();
  rememberPosition();
  if (wasPlaying) playPart();
});

fileInput.addEventListener("change", () => {
  const selected = fileInput.files;
  fileInput.value = "";
  importFiles(selected);
});
window.addEventListener("dragover", event => {
  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
});
window.addEventListener("drop", event => {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  drop.classList.remove("over");
  importFiles(event.dataTransfer.files);
});
drop.addEventListener("dragover", () => drop.classList.add("over"));
drop.addEventListener("dragleave", () => drop.classList.remove("over"));

play.addEventListener("click", () => {
  status.textContent = "";
  if (playback === "playing") {
    if (speechQueue?.engine) speechQueue.engine.pause();
    else speech.pause();
    clearTimeout(speechTimer);
    playback = "paused";
    rememberPosition();
    renderPlayback();
  } else if (playback === "paused" && speechQueue?.engine) {
    playback = "playing";
    speechQueue.engine.resume();
    watchSpeech(speechQueue);
    renderPlayback();
  } else if (playback === "paused" && (speech.speaking || speech.pending || speech.paused)) {
    playback = "playing";
    speech.resume();
    if (speechQueue) watchSpeech(speechQueue);
    renderPlayback();
  } else {
    if (speechQueue) stop();
    refreshVoices();
    playPart();
  }
});

for (const setting of [voice, speed, autoTurn, readVerseNumbers]) {
  setting.addEventListener("change", () => {
    const wasPlaying = playback === "playing";
    stop();
    if (wasPlaying) playPart();
  });
}

byId("previous").addEventListener("click", () => goToPage(page - 1));
byId("next").addEventListener("click", () => goToPage(page + 1));
skipBack.addEventListener("click", () => skipSeconds(-30));
skipForward.addEventListener("click", () => skipSeconds(30));
pageInput.addEventListener("change", () => {
  if (pageInput.value && Number.isInteger(pageInput.valueAsNumber)) goToPage(pageInput.valueAsNumber - 1);
  else pageInput.value = page + 1;
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) rememberPosition();
});
window.addEventListener("pagehide", () => {
  if (pendingHistoryPassage) {
    pendingHistoryPassage = null;
  }
  rememberPosition();
  stop();
});

speech?.addEventListener("voiceschanged", refreshVoices);
refreshVoices();
renderLibrary();
restoreSavedFolderHandle();
