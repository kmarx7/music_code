import type { KeySignature, Measure, Part, Score, ScoreEvent } from "./types";
import type { InstrumentId } from "./constants";
import { getInstrumentProfile, instrumentOf, isTransposingInstrument } from "./instruments";
import { transposeKeySignature, transposePitch } from "../music-theory/transpose";
import type { TransposeInterval, TransposeResult } from "../music-theory/transpose";
import { KEY_SIGNATURE_OPTIONS } from "../music-theory/key-signatures";

/*
 * Written pitch for transposing instruments (Phase 8 step 4, spec 2026-11-20 §3). Pure and read-only: the stored
 * Score stays at sounding pitch, and this is computed again for every drawing, print and MusicXML export.
 */

/** Keys with more accidentals than this are written as their enharmonic key (C# major → Db major). */
const MAX_WRITTEN_ACCIDENTALS = 6;

/**
 * The interval that writes `key` for `instrument`: the instrument's own, or the same number of semitones one letter
 * further (or nearer) when the written key would need seven sharps or flats, which players read worse.
 */
function writingInterval(key: KeySignature, instrument: InstrumentId): TransposeInterval {
  const { semitones, diatonicSteps } = getInstrumentProfile(instrument).transposition;
  const fifths = key.fifths + 7 * semitones - 12 * diatonicSteps;
  const respell = fifths > MAX_WRITTEN_ACCIDENTALS ? 1 : fifths < -MAX_WRITTEN_ACCIDENTALS ? -1 : 0;
  return { deltaSemitones: semitones, diatonicSteps: diatonicSteps + respell };
}

/** The key signature a player of `instrument` reads for a part that sounds in `key`. */
export function writtenKeySignature(key: KeySignature, instrument: InstrumentId): TransposeResult<KeySignature> {
  if (!isTransposingInstrument(instrument)) return { ok: true, value: key };
  return transposeKeySignature(key, writingInterval(key, instrument));
}

function writtenPart(part: Part): Part | null {
  const instrument = instrumentOf(part);
  const profile = getInstrumentProfile(instrument);
  const clef = profile.clefs.length === 1 ? profile.clefs[0] : part.clef;
  if (!isTransposingInstrument(instrument)) return clef === part.clef ? part : { ...part, clef };
  const interval = writingInterval(part.keySignature, instrument);
  const key = transposeKeySignature(part.keySignature, interval);
  if (!key.ok) return null;
  const measures: Measure[] = [];
  for (const measure of part.measures) {
    const events: ScoreEvent[] = [];
    for (const event of measure.events) {
      if (event.kind === "rest") { events.push(event); continue; }
      const pitch = transposePitch(event.pitch, interval);
      if (!pitch.ok) return null;
      events.push({ ...event, pitch: pitch.value });
    }
    measures.push({ ...measure, events });
  }
  return { ...part, clef, keySignature: key.value, measures };
}

export interface WrittenScore {
  score: Score;
  /** Parts that could not be spelled at written pitch; they are left at sounding pitch. */
  failedPartIds: readonly string[];
}

/**
 * The score as its players read it: each part at its instrument's written pitch and key, ids, ties and measures kept.
 * Returns the same Score object when no part changes.
 */
export function writtenScore(score: Score): WrittenScore {
  const failedPartIds: string[] = [];
  let changed = false;
  const parts = score.parts.map((part) => {
    const written = writtenPart(part);
    if (!written) { failedPartIds.push(part.id); return part; }
    if (written !== part) changed = true;
    return written;
  });
  return { score: changed ? { ...score, parts } : score, failedPartIds };
}

export interface WrittenPitchSummary {
  instrument: string;
  /** False when some note cannot be spelled at written pitch; the part is then drawn and exported at its sound. */
  spellable: boolean;
  /** "장2도": how far above the sound the part is written. */
  interval: string;
  writtenKey: string;
  soundingKey: string;
}

const keyName = (key: KeySignature) =>
  KEY_SIGNATURE_OPTIONS.find((option) => option.key.fifths === key.fifths && option.key.mode === key.mode)?.label ?? "";

/** What the screen says about a transposing part; null for a part written at sounding pitch. */
export function writtenPitchSummary(part: Part): WrittenPitchSummary | null {
  const instrument = instrumentOf(part);
  if (!isTransposingInstrument(instrument)) return null;
  const profile = getInstrumentProfile(instrument);
  const written = writtenKeySignature(part.keySignature, instrument);
  return { instrument: profile.name, spellable: writtenPart(part) !== null, interval: profile.transposition.label ?? "",
    writtenKey: written.ok ? keyName(written.value) : keyName(part.keySignature), soundingKey: keyName(part.keySignature) };
}
