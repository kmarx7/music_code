import type { ImportedNote } from "./import-model";

/*
 * Grace notes and slurs of an imported part, tied to the notes the melody can keep. Notes are walked in file order,
 * one staff and voice at a time: grace notes belong to the next main note of their own measure.
 */

export interface ImportedOrnaments {
  /** Main note → the grace notes before it, in order. */
  graces: Map<ImportedNote, ImportedNote[]>;
  /** Grace notes with no main note after them in their measure. */
  looseGraces: ImportedNote[];
  /** Main notes whose grace notes are slurred to them. */
  slurredGraces: Set<ImportedNote>;
  /** Slurs between two main notes. */
  slurs: { from: ImportedNote; to: ImportedNote }[];
  /** Notes where a slur starts or stops without its other end. */
  looseSlurs: ImportedNote[];
}

export function readOrnaments(notes: readonly ImportedNote[]): ImportedOrnaments {
  const graces = new Map<ImportedNote, ImportedNote[]>();
  const looseGraces: ImportedNote[] = [];
  const mainOf = new Map<ImportedNote, ImportedNote>();
  const streams = new Map<string, ImportedNote[]>();
  for (const note of notes) {
    if (note.pitch === null || note.cue) continue;
    const key = `${note.staff}:${note.voice}`;
    streams.set(key, [...(streams.get(key) ?? []), note]);
  }
  const slurredGraces = new Set<ImportedNote>();
  const slurs: ImportedOrnaments["slurs"] = [];
  const looseSlurs: ImportedNote[] = [];
  for (const stream of streams.values()) {
    let waiting: ImportedNote[] = [];
    for (const note of stream) {
      if (waiting.length > 0 && waiting[0]!.measureNumber !== note.measureNumber) { looseGraces.push(...waiting); waiting = []; }
      if (note.grace) { waiting.push(note); continue; }
      if (note.chord || waiting.length === 0) continue;
      graces.set(note, waiting);
      for (const grace of waiting) mainOf.set(grace, note);
      waiting = [];
    }
    looseGraces.push(...waiting);

    const open = new Map<number, ImportedNote>();
    for (const note of stream) {
      for (const number of note.slurStops ?? []) {
        const start = open.get(number);
        open.delete(number);
        if (!start) { looseSlurs.push(note); continue; }
        const from = mainOf.get(start) ?? start;
        const to = mainOf.get(note) ?? note;
        // Both ends on one main note: the little slur from its grace notes.
        if (from === to) { if (start !== note) slurredGraces.add(to); } else slurs.push({ from, to });
      }
      for (const number of note.slurStarts ?? []) {
        const unfinished = open.get(number);
        if (unfinished) looseSlurs.push(unfinished);
        open.set(number, note);
      }
    }
    looseSlurs.push(...open.values());
  }
  return { graces, looseGraces, slurredGraces, slurs, looseSlurs };
}
