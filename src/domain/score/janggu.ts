import { createPitch } from "@/domain/music-theory/pitch";
import type { Part, Pitch, Score } from "./types";

/*
 * The janggu line under a gayageum score (2026-12-09): a one-line staff in its own part. A stroke is written on the
 * line with its stem up, down, or both ways, as the printed scores do; the meaning of each (덩·쿵·덕…) is not named
 * here. Strokes are stored as fixed pitches so ties, graces, copy and paste work unchanged; they are never played,
 * transposed, or counted in ranges and tunings.
 */
export type JangguStroke = "up" | "down" | "both";

export const JANGGU_STROKE_PITCH: Readonly<Record<JangguStroke, Pitch>> = {
  up: createPitch("C", 0, 5), down: createPitch("A", 0, 4), both: createPitch("B", 0, 4),
};

export function jangguStrokeOf(pitch: Pitch): JangguStroke | undefined {
  return (Object.keys(JANGGU_STROKE_PITCH) as JangguStroke[]).find((stroke) => JANGGU_STROKE_PITCH[stroke].midi === pitch.midi
    && JANGGU_STROKE_PITCH[stroke].step === pitch.step);
}

export function isJangguPart(part: Pick<Part, "instrument">): boolean {
  return part.instrument === "janggu";
}

/** The parts that sound at a pitch: everything but the janggu line. */
export function pitchedParts(score: Score): Part[] {
  return score.parts.filter((part) => !isJangguPart(part));
}

/** The score with the janggu line under its first part, or without it. Its measures follow the first part's. */
export function withJangguLine(score: Score, on: boolean): Score {
  const rest = score.parts.filter((part) => !isJangguPart(part));
  if (!on) return { ...score, parts: rest };
  if (score.parts.some(isJangguPart)) return score;
  const first = rest[0]!;
  const id = `${score.id}:janggu`;
  const line: Part = { id, name: "장구", instrument: "janggu", clef: "treble", keySignature: { ...first.keySignature },
    timeSignature: { ...first.timeSignature }, ties: [],
    measures: first.measures.map((measure) => ({ id: `${id}:m:${measure.index}`, index: measure.index, events: [] })) };
  return { ...score, parts: [...rest, line] };
}

/** Every part as long as the longest (a measure added on one line is added on the other, empty); the janggu line in the score's meter. */
export function withEqualMeasures(score: Score): Score {
  if (!score.parts.some(isJangguPart)) return score;
  const count = Math.max(...score.parts.map((part) => part.measures.length));
  const meter = score.parts[0]!.timeSignature;
  return { ...score, parts: score.parts.map((candidate) => {
    // The janggu line keeps the score's meter too.
    const part = isJangguPart(candidate) && (candidate.timeSignature.numerator !== meter.numerator || candidate.timeSignature.denominator !== meter.denominator)
      ? { ...candidate, timeSignature: { ...meter } } : candidate;
    if (part.measures.length === count) return part;
    const taken = new Set(part.measures.map((measure) => measure.id));
    const added = Array.from({ length: count - part.measures.length }, (_, offset) => {
      const index = part.measures.length + offset;
      let id = `${part.id}:m:${index}`;
      while (taken.has(id)) id += "+";
      taken.add(id);
      return { id, index, events: [] };
    });
    return { ...part, measures: [...part.measures, ...added] };
  }) };
}
