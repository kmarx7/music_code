import type { NoteEvent, Part, Pitch } from "./types";
import { mergeTiedNotes, noteById, type MergedNote } from "./tie";
import { transposePitch } from "../music-theory/transpose";
import type { TransposeInterval, TransposeResult } from "../music-theory/transpose";

/** A grace note sounds for a 32nd, or less when the main note is too short to give that much away. */
const GRACE_TICKS = 120;

/** The note and its grace notes moved by the same interval, or the first failure. */
export function transposeNote(note: NoteEvent, interval: TransposeInterval): TransposeResult<NoteEvent> {
  const pitch = transposePitch(note.pitch, interval);
  if (!pitch.ok) return pitch;
  if (!note.graces) return { ok: true, value: { ...note, pitch: pitch.value } };
  const pitches: Pitch[] = [];
  for (const grace of note.graces.pitches) {
    const moved = transposePitch(grace, interval);
    if (!moved.ok) return moved;
    pitches.push(moved.value);
  }
  return { ok: true, value: { ...note, pitch: pitch.value, graces: { ...note.graces, pitches } } };
}

/**
 * What is heard, in order: tie chains as one note, and grace notes at the main note's start, taking at most half of it.
 * Used by playback and MIDI. The id of a grace note is its main note's.
 */
export function performedNotes(part: Part): MergedNote[] {
  return mergeTiedNotes(part).flatMap((note) => {
    const graces = noteById(part, note.id)?.graces?.pitches ?? [];
    if (graces.length === 0) return [note];
    const each = Math.min(GRACE_TICKS, Math.floor(note.durationTicks / 2 / graces.length));
    if (each < 1) return [note];
    const taken = each * graces.length;
    return [...graces.map((pitch, index): MergedNote => ({ ...note, pitch, startTick: note.startTick + index * each, durationTicks: each })),
      { ...note, startTick: note.startTick + taken, durationTicks: note.durationTicks - taken }];
  });
}
