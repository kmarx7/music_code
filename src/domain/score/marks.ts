import { NOTE_MARKS } from "./constants";
import type { ClipboardPayload } from "./clipboard";
import type { NoteMark } from "./types";

/** Marks in one fixed order, each once, so equal sets compare equal. */
export function orderedMarks(marks: Iterable<NoteMark>): NoteMark[] {
  const set = new Set(marks);
  return NOTE_MARKS.filter((mark) => set.has(mark));
}

/**
 * A score recognizer knows only Western marks and reads the gayageum marks of a printed score as some Western one
 * (2026-12-09: ⌒ with a bar as a fermata, × as an accent, the wave as a trill, others as turns). Which gayageum mark
 * it was cannot be told from that, so each becomes a place to choose ("gy-pending"); the staccato dot is kept.
 */
export function asGayageumMarks(clipboard: ClipboardPayload): ClipboardPayload {
  return { ...clipboard, events: clipboard.events.map((event) => (event.kind === "note" && event.marks
    ? { ...event, marks: orderedMarks(event.marks.map((mark) => (mark === "staccato" || mark.startsWith("gy-") ? mark : "gy-pending"))) } : event)) };
}
