import { speechChunks } from "./text.mjs";

const archiveOrigin = "https://epub.invalid";
const textTypes = new Set(["application/xhtml+xml", "text/html"]);
const ignored = new Set(["script", "style", "svg", "math", "iframe", "object", "template", "rt", "rp"]);
const blocks = new Set(["address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "p", "pre", "section", "td", "th", "tr"]);
const fontObfuscation = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);

function entries(document, name) {
  return Array.from(document.getElementsByTagNameNS("*", name));
}

function pathFor(href, base = `${archiveOrigin}/`) {
  if (!href) return;
  const url = new URL(href, base);
  if (url.origin === archiveOrigin) return decodeURIComponent(url.pathname.slice(1));
}

function parseXml(text, chapter = false) {
  if (chapter) {
    const decoder = document.createElement("textarea");
    text = text.replace(/&[a-z][a-z0-9]+;/gi, entity => {
      if (["&amp;", "&lt;", "&gt;", "&quot;", "&apos;"].includes(entity)) return entity;
      decoder.innerHTML = entity;
      return Array.from(decoder.value, char => `&#${char.codePointAt(0)};`).join("");
    });
  }
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (entries(xml, "parsererror").length) throw new Error("Invalid EPUB document");
  return xml;
}

function chapterText(node, parts) {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
    parts.push(node.nodeValue);
  } else if (node.nodeType === Node.ELEMENT_NODE) {
    const name = node.localName.toLowerCase();
    if (ignored.has(name) || node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true") return;
    const block = blocks.has(name);
    if (block) parts.push("\n");
    for (const child of node.childNodes) chapterText(child, parts);
    if (block) parts.push("\n");
  }
}

export async function readEpub(data, onProgress, signal) {
  const { unzip } = await import("https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js");
  const bytes = new Uint8Array(data);
  const decoder = new TextDecoder();
  async function extract(names) {
    signal.throwIfAborted();
    let size = 0;
    const files = await new Promise((resolve, reject) => {
      unzip(bytes, { filter(entry) {
        if (!names.has(entry.name)) return false;
        size += entry.originalSize;
        // Only unpack the metadata and text we need for playback.
        return size <= 64 * 1024 * 1024;
      } }, (error, result) => error ? reject(error) : resolve(result));
    });
    signal.throwIfAborted();
    if (size > 64 * 1024 * 1024) {
      const error = new Error("The EPUB contains too much text to open in this browser.");
      error.name = "EpubSizeError";
      throw error;
    }
    return files;
  }

  const header = await extract(new Set(["META-INF/container.xml", "META-INF/encryption.xml"]));
  if (!header["META-INF/container.xml"]) throw new Error("EPUB container is missing");
  const container = parseXml(decoder.decode(header["META-INF/container.xml"]));
  const packagePath = pathFor(entries(container, "rootfile")[0]?.getAttribute("full-path"));
  if (!packagePath) throw new Error("EPUB package is missing");
  const packages = await extract(new Set([packagePath]));
  if (!packages[packagePath]) throw new Error("EPUB package is missing");
  const book = parseXml(decoder.decode(packages[packagePath]));
  const manifest = new Map(entries(book, "item").map(item => [item.getAttribute("id"), item]));
  const base = `${archiveOrigin}/${packagePath.split("/").map(encodeURIComponent).join("/")}`;
  const chapters = entries(book, "itemref")
    .filter(ref => ref.getAttribute("linear") !== "no")
    .map(ref => manifest.get(ref.getAttribute("idref")))
    .filter(item => textTypes.has(item?.getAttribute("media-type")))
    .map(item => pathFor(item.getAttribute("href"), base))
    .filter(Boolean);
  const chapterPaths = new Set(chapters);

  if (header["META-INF/encryption.xml"]) {
    const encryption = parseXml(decoder.decode(header["META-INF/encryption.xml"]));
    for (const entry of entries(encryption, "EncryptedData")) {
      const algorithm = entries(entry, "EncryptionMethod")[0]?.getAttribute("Algorithm");
      const path = pathFor(entries(entry, "CipherReference")[0]?.getAttribute("URI"));
      if (!fontObfuscation.has(algorithm) && (!path || path === packagePath || chapterPaths.has(path))) {
        const error = new Error("DRM-protected EPUB");
        error.name = "EpubDrmError";
        throw error;
      }
    }
  }

  const files = await extract(chapterPaths);
  const pages = [];
  for (const [index, path] of chapters.entries()) {
    signal.throwIfAborted();
    onProgress(index + 1, chapters.length);
    if (!files[path]) throw new Error("EPUB chapter is missing");
    const chapter = parseXml(decoder.decode(files[path]), true);
    const body = entries(chapter, "body")[0];
    const parts = [];
    if (body) chapterText(body, parts);
    const sections = parts.join("").split(/\n+/u).flatMap(text => speechChunks(text.replace(/\s+/gu, " ").trim()));
    if (sections.length) pages.push(sections);
  }
  const title = entries(book, "title")[0]?.textContent.trim() ?? "";
  const author = entries(book, "creator")[0]?.textContent.trim() ?? "";
  return { pages, title, author };
}
