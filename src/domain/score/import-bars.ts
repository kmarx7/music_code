import { TICKS_PER_QUARTER } from "./constants";
import type { ImportedMeasure, ImportedNote, ImportedPart, ImportedScore } from "./import-model";

/*
 * Photo recognition sometimes reads one note or rest too long or too short. The measure then has the wrong length and
 * every note after it lands beside its beat. fitBarsToMeter puts each bar of one recognized page back on the length
 * its time signature gives, so a misread stays inside its own bar.
 */

function barTicksAt(part: ImportedPart, tick: number): number {
  const time = part.timeSignatures.filter((entry) => entry.tick <= tick).at(-1) ?? { numerator: 4, denominator: 4 };
  return (time.numerator * 4 * TICKS_PER_QUARTER) / time.denominator;
}

/**
 * One staff and voice of one bar, with ticks counted from the bar line: rests give way first (the last one first),
 * then whatever still passes the bar line is cut there.
 */
function fitStream(notes: readonly ImportedNote[], barTicks: number): ImportedNote[] {
  const fitted = notes.map((note) => ({ ...note }));
  let excess = Math.max(0, ...fitted.map((note) => note.startTick + note.durationTicks)) - barTicks;
  const rests = fitted.filter((note) => note.pitch === null).sort((a, b) => b.startTick - a.startTick);
  for (const rest of rests) {
    if (excess <= 0) break;
    const cut = Math.min(excess, rest.durationTicks);
    const end = rest.startTick + rest.durationTicks;
    for (const note of fitted) if (note !== rest && note.startTick >= end) note.startTick -= cut;
    rest.durationTicks -= cut;
    excess -= cut;
  }
  return fitted
    .filter((note) => note.startTick < barTicks && (note.pitch !== null || note.durationTicks > 0))
    .map((note) => ({ ...note, durationTicks: Math.min(note.durationTicks, barTicks - note.startTick) }));
}

function fitBar(notes: readonly ImportedNote[], barTicks: number): ImportedNote[] {
  const streams = new Map<string, ImportedNote[]>();
  for (const note of notes) {
    const key = `${note.staff}:${note.voice}`;
    streams.set(key, [...(streams.get(key) ?? []), note]);
  }
  return [...streams.values()].flatMap((stream) => fitStream(stream, barTicks));
}

/**
 * Returns the page with its misread bars fitted and their numbers (as on the page). A first bar shorter than its meter
 * by a beat or more is a pickup on the first page; on a later page it is filled up. When most bars are too long the
 * time signature itself was misread, and the page is returned as it is.
 */
export function fitBarsToMeter(page: ImportedScore, isFirstPage: boolean): { page: ImportedScore; fixed: Set<string> } {
  const skeleton = page.parts[0];
  const fixed = new Set<string>();
  if (!skeleton) return { page, fixed };
  const bars = skeleton.measures.map((measure) => barTicksAt(skeleton, measure.startTick));
  const lengthsAt = (index: number) => page.parts.flatMap((part) => part.measures[index]?.lengthTicks ?? []);
  const tooLong = skeleton.measures.filter((_, index) => Math.max(...lengthsAt(index)) > bars[index]!).length;
  if (tooLong * 2 > skeleton.measures.length) return { page, fixed };

  const lengths = skeleton.measures.map((measure, index) => {
    const bar = bars[index]!;
    const read = Math.max(...lengthsAt(index));
    if (read === bar) return bar;
    const isPickup = index === 0 && isFirstPage && read < bar && (measure.implicit || bar - read >= TICKS_PER_QUARTER);
    if (isPickup) return read;
    fixed.add(measure.number);
    return bar;
  });
  if (fixed.size === 0) return { page, fixed };

  let next = 0;
  const starts = lengths.map((length) => { const start = next; next += length; return start; });
  const parts = page.parts.map((part): ImportedPart => {
    const move = (tick: number) => {
      const index = Math.max(0, part.measures.findLastIndex((measure) => measure.startTick <= tick));
      return starts[index]! + Math.min(tick - (part.measures[index]?.startTick ?? 0), lengths[index]!);
    };
    const notes = part.measures.flatMap((measure, index) => {
      const own = part.notes.filter((note) => note.measureNumber === measure.number)
        .map((note) => ({ ...note, startTick: note.startTick - measure.startTick }));
      const fitted = fixed.has(measure.number) ? fitBar(own, lengths[index]!) : own;
      return fitted.map((note) => ({ ...note, startTick: note.startTick + starts[index]! }));
    });
    const measures = part.measures.map((measure, index): ImportedMeasure => ({ ...measure, startTick: starts[index]!, lengthTicks: lengths[index]! }));
    return { ...part, notes, measures,
      keys: part.keys.map((key) => ({ ...key, tick: move(key.tick) })),
      timeSignatures: part.timeSignatures.map((time) => ({ ...time, tick: move(time.tick) })) };
  });
  return { page: { ...page, parts }, fixed };
}
