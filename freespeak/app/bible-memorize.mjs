export const verseKey = (page, part) => `${page}:${part}`;

export function verseRows(passages) {
  const starts = passages.flatMap(({ number }, part) => part === 0 || number ? [part] : []);
  return starts.map((start, index) => ({
    start, end: starts[index + 1] ?? passages.length, number: passages[start].number
  }));
}

export function loadStudy(editionId, chapters) {
  let saved;
  const key = `readroom:bibleStudy:${editionId}`;
  try {
    saved = JSON.parse(localStorage.getItem(key));
  } catch {
    // Study mode still works when local storage is unavailable.
  }
  const selected = new Set(Array.isArray(saved?.selected) ? saved.selected.filter(value => {
    if (typeof value !== "string" || !/^\d+:\d+$/.test(value)) return false;
    const [page, part] = value.split(":").map(Number);
    return value === verseKey(page, part) && Boolean(chapters[page]?.passages[part]?.number);
  }) : []);
  const page = Number.isInteger(saved?.page) && chapters[saved.page] ? saved.page : undefined;
  return { key, memorizing: saved?.memorizing === true, page, selected };
}

export function saveStudy({ key, memorizing, page, selected }) {
  try {
    localStorage.setItem(key, JSON.stringify({ memorizing, page, selected: [...selected] }));
  } catch {
    // Keep the in-session selection usable.
  }
}

export function loopPassages(chapters, selected) {
  const byPage = new Map();
  for (const key of selected) {
    const [page, part] = key.split(":").map(Number);
    if (!byPage.has(page)) byPage.set(page, new Set());
    byPage.get(page).add(part);
  }
  return [...byPage.keys()].sort((a, b) => a - b).flatMap(page =>
    verseRows(chapters[page].passages).filter(row => byPage.get(page).has(row.start)).flatMap(row =>
      Array.from({ length: row.end - row.start }, (_, offset) => ({ page, part: row.start + offset }))));
}
