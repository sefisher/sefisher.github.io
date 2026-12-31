import { cleanPdfPageText, speechChunks } from "./text.mjs";

const base = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38";

export async function readPdf(data, onProgress, signal) {
  const pdfjs = await import(`${base}/build/pdf.min.mjs`);
  signal.throwIfAborted();
  pdfjs.GlobalWorkerOptions.workerSrc = `${base}/build/pdf.worker.min.mjs`;
  const task = pdfjs.getDocument({
    data,
    isEvalSupported: false,
    cMapUrl: `${base}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}/standard_fonts/`
  });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      signal.throwIfAborted();
      onProgress(number, pdf.numPages);
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const rawText = content.items
        .map(item => (typeof item.str === "string" ? item.str + (item.hasEOL ? "\n" : " ") : ""))
        .join("");
      const cleaned = cleanPdfPageText(rawText);
      pages.push(speechChunks(cleaned));
      page.cleanup();
    }
    const meta = await pdf.getMetadata().catch(() => null);
    const title = typeof meta?.info?.Title === "string" ? meta.info.Title.trim() : "";
    const author = typeof meta?.info?.Author === "string" ? meta.info.Author.trim() : "";
    return { pages, title, author };
  } finally {
    await task.destroy();
  }
}
