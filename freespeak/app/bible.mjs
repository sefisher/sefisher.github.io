export const bibleEditions = [
  { id: "web-updated", title: "World English Bible with Apocrypha" },
  { id: "web-catholic", title: "World English Bible (Catholic)" }
];

export function bibleEdition(id) {
  return bibleEditions.find(edition => edition.id === id);
}

export function bibleReference(book, chapter) {
  return book === "Psalm 151" ? book : `${book} ${chapter}`;
}

export function bibleSpeech(text, number, readNumbers) {
  if (!readNumbers || !number) return text;
  return number.includes("-")
    ? `Verses ${number.replace("-", " through ")}. ${text}`
    : `Verse ${number}. ${text}`;
}

export async function readBible(edition, signal) {
  const response = await fetch(new URL(`./bible/${edition.id}.json`, import.meta.url), { signal });
  if (!response.ok) throw new Error("Bible edition unavailable");
  const data = await response.json();
  const chapters = [];
  const books = data.map(book => {
    const start = chapters.length;
    for (const chapter of book.chapters) {
      chapters.push({ ...chapter, reference: bibleReference(book.name, chapter.number) });
    }
    return { name: book.name, chapters: book.chapters, start };
  });
  if (!chapters.length) throw new Error("Bible edition is empty");
  return { books, chapters };
}
