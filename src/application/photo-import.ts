import type { ImportedScore } from "@/domain/score";
import type { OmrClient, OmrPage } from "@/application/ports";

/*
 * Recognizes printed-score pages one at a time (Phase 8 step 5). A failed page is kept as a failure so the user
 * can retry or drop just that page; an abort stops before the next page and throws AbortError. The MusicXML
 * reader is passed in so this layer stays free of adapters.
 */

export type ParseRecognized = (musicxml: string) => { ok: true; score: ImportedScore } | { ok: false; message: string };
export type PageResult =
  | { page: OmrPage; ok: true; imported: ImportedScore }
  | { page: OmrPage; ok: false; message: string };
export interface RecognizeOptions { signal: AbortSignal; onProgress?: (done: number, total: number) => void }

const NO_NOTES = "읽은 음이 없습니다";

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("인식을 취소했습니다.", "AbortError");
}

export async function recognizePage(page: OmrPage, client: OmrClient, parse: ParseRecognized, signal: AbortSignal): Promise<PageResult> {
  throwIfAborted(signal);
  const answer = await client.recognize(page, signal);
  throwIfAborted(signal);
  if (!answer.ok) return { page, ok: false, message: answer.message };
  const read = parse(answer.musicxml);
  if (!read.ok) return { page, ok: false, message: read.message };
  const hasNotes = read.score.parts.some((part) => part.notes.some((note) => note.pitch !== null));
  if (!hasNotes) return { page, ok: false, message: NO_NOTES };
  return { page, ok: true, imported: read.score };
}

export async function recognizePages(
  pages: readonly OmrPage[], client: OmrClient, parse: ParseRecognized, options: RecognizeOptions,
): Promise<PageResult[]> {
  const results: PageResult[] = [];
  for (const page of pages) {
    results.push(await recognizePage(page, client, parse, options.signal));
    options.onProgress?.(results.length, pages.length);
  }
  return results;
}
