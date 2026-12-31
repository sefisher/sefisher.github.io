export function speechChunks(text) {
  if (!text) return [];
  const result = [];
  const segments = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text), item => item.segment)
    : text.match(/[^.!?]+[.!?]+["')\]”’]*|[^.!?]+$/gu) ?? [text];
  for (const segment of segments) {
    let remaining = segment.trim();
    while (remaining.length > 220) {
      const space = remaining.lastIndexOf(" ", 220);
      const end = space > 0 ? space : 220;
      result.push(remaining.slice(0, end));
      remaining = remaining.slice(end).trimStart();
    }
    if (remaining) result.push(remaining);
  }
  return result;
}

const pageNumberLine = /^\s*(?:page\s+)?(?:\d{1,4}|[ivxlcdm]{1,8})\s*$/iu;

export function cleanPdfPageText(rawText) {
  if (!rawText) return "";
  let text = rawText.replace(/\u00AD/g, "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const nonEmptyIndexes = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim()) nonEmptyIndexes.push(i);
  }
  if (nonEmptyIndexes.length > 1) {
    const first = nonEmptyIndexes[0];
    if (pageNumberLine.test(lines[first])) lines[first] = "";
    const last = nonEmptyIndexes[nonEmptyIndexes.length - 1];
    if (last !== first && pageNumberLine.test(lines[last])) lines[last] = "";
  }
  text = lines.join("\n");
  // Rejoin words broken across lines by layout hyphens (e.g. "crea-\ntion" -> "creation").
  text = text.replace(/(\p{L}{2,})-\s*\n\s*(\p{Ll}\p{L}*)/gu, "$1$2");
  return text.replace(/\s+/gu, " ").trim();
}

function wordCount(text) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (!trimmed) return 0;
  return trimmed.split(/\s+/u).length;
}

function findFirstNonEmpty(pages) {
  for (let page = 0; page < pages.length; page++) {
    if (pages[page]?.length) return { page, part: 0 };
  }
  return { page: 0, part: 0 };
}

function findLastNonEmpty(pages) {
  for (let page = pages.length - 1; page >= 0; page--) {
    if (pages[page]?.length) return { page, part: pages[page].length - 1 };
  }
  return { page: 0, part: 0 };
}

export function skipBySeconds(pages, currentPage, currentPart, deltaSeconds, speedRate = 1) {
  if (!Array.isArray(pages) || !pages.length || !deltaSeconds) {
    return { page: Math.max(0, currentPage || 0), part: Math.max(0, currentPart || 0) };
  }
  const safeRate = Number.isFinite(speedRate) && speedRate > 0 ? speedRate : 1;
  const targetWords = Math.max(1, Math.round(Math.abs(deltaSeconds) * (160 / 60) * safeRate));
  const direction = deltaSeconds > 0 ? 1 : -1;

  let page = Math.min(pages.length - 1, Math.max(0, currentPage || 0));
  let part = Math.max(0, currentPart || 0);

  if (!pages[page]?.length) {
    return direction > 0 ? findFirstNonEmpty(pages) : findLastNonEmpty(pages);
  }
  part = Math.min(pages[page].length - 1, part);

  let wordsAccumulated = 0;
  let lastValid = { page, part };

  while (true) {
    const nextPart = part + direction;
    if (nextPart >= 0 && nextPart < pages[page].length) {
      part = nextPart;
    } else {
      let nextPage = page + direction;
      while (nextPage >= 0 && nextPage < pages.length && !pages[nextPage]?.length) {
        nextPage += direction;
      }
      if (nextPage < 0 || nextPage >= pages.length) {
        return direction > 0 ? findLastNonEmpty(pages) : findFirstNonEmpty(pages);
      }
      page = nextPage;
      part = direction > 0 ? 0 : pages[page].length - 1;
    }

    lastValid = { page, part };
    wordsAccumulated += Math.max(1, wordCount(pages[page][part]));
    if (wordsAccumulated >= targetWords) {
      return lastValid;
    }
  }
}
