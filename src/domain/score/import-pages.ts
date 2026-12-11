import { TICKS_PER_QUARTER } from "./constants";
import { fitBarsToMeter } from "./import-bars";
import type { ImportedKey, ImportedMeasure, ImportedNote, ImportedPart, ImportedScore, ImportedTimeSignature } from "./import-model";

/*
 * Photo/PDF recognition reads each page as its own score (Phase 8 step 5). joinImportedPages puts the pages
 * back together in the order given, as one ImportedScore for extractMelody:
 * - a measure read too long or too short is fitted to its time signature (import-bars) and listed in fixedMeasures;
 * - measures with nothing in them (no note, no rest, in any part) are dropped and counted — the recognizer
 *   leaves one where a repeat sign was;
 * - measures are renumbered from "1" and each page is shifted by the length of the pages before it;
 * - a key or time signature equal to the one already in force is dropped (pages repeat them at the top);
 *   a different one stays at its tick, so extractMelody reports the change;
 * - the recognizer writes "<bar length>/4" when a page prints no time signature: at the top of a later page a
 *   signature of the same bar length is dropped, and a first 6/4 whose notes fall in dotted quarters becomes 12/8;
 * - parts are matched by position; a page without a part gives it empty measures of that page's length;
 * - line breaks of the original stay, one is added where a later page starts;
 * - the title is left to the caller (recognized titles are unreliable) and tempos come from page 1 only.
 */

interface PageLayout {
  /** The page's measures that stay, in order, with their new numbers and start ticks. */
  kept: { measure: ImportedMeasure; number: string; startTick: number }[];
  removed: ImportedMeasure[];
  length: number;
  numberMap: Map<string, string>;
}

function layoutPage(page: ImportedScore, offset: number, firstNumber: number): PageLayout {
  const skeleton = page.parts[0]?.measures ?? [];
  const used = new Set(page.parts.flatMap((part) => part.notes.map((note) => note.measureNumber)));
  const kept: PageLayout["kept"] = [];
  const removed: ImportedMeasure[] = [];
  const numberMap = new Map<string, string>();
  let tick = offset;
  // A later page always starts a new line; the line break of a removed measure moves to the next one kept.
  let breaks = offset > 0;
  for (const measure of skeleton) {
    breaks ||= measure.newSystem === true;
    if (!used.has(measure.number)) {
      removed.push(measure);
      continue;
    }
    const number = String(firstNumber + kept.length);
    if (!numberMap.has(measure.number)) numberMap.set(measure.number, number);
    kept.push({ measure: breaks ? { ...measure, newSystem: true } : measure, number, startTick: tick });
    breaks = false;
    tick += measure.lengthTicks;
  }
  return { kept, removed, length: tick - offset, numberMap };
}

/** Moves a tick from page coordinates to joined coordinates, closing the gaps left by removed measures. */
function shifter(layout: PageLayout, offset: number): (tick: number) => number {
  return (tick) => {
    let gap = 0;
    for (const measure of layout.removed) {
      const end = measure.startTick + measure.lengthTicks;
      if (tick >= end) gap += measure.lengthTicks;
      else if (tick > measure.startTick) gap += tick - measure.startTick;
    }
    return offset + tick - gap;
  };
}

function dedupe<T extends { tick: number }>(items: T[], same: (a: T, b: T) => boolean): T[] {
  const sorted = [...items].sort((a, b) => a.tick - b.tick);
  const out: T[] = [];
  for (const item of sorted) {
    const previous = out.at(-1);
    if (previous && previous.tick === item.tick) out[out.length - 1] = item;
    else if (!previous || !same(previous, item)) out.push(item);
  }
  return out;
}

const sameKey = (a: ImportedKey, b: ImportedKey) => a.fifths === b.fifths && a.mode === b.mode && a.nonStandard === b.nonStandard;
const sameTime = (a: ImportedTimeSignature, b: ImportedTimeSignature) => a.numerator === b.numerator && a.denominator === b.denominator;

const barQuarters = (time: ImportedTimeSignature) => (time.numerator * 4) / time.denominator;

/** True when most measures start a note on every dotted quarter (12/8) rather than on the quarters (6/4). */
function fallsInDottedQuarters(part: ImportedPart): boolean {
  const onsets = new Set(part.notes.filter((note) => !note.grace).map((note) => Math.round(note.startTick)));
  const hasAll = (start: number, quarters: readonly number[]) => quarters.every((quarter) => onsets.has(Math.round(start + quarter * TICKS_PER_QUARTER)));
  let dotted = 0;
  let plain = 0;
  for (const { startTick } of part.measures) {
    const inThrees = hasAll(startTick, [1.5, 3, 4.5]);
    const inTwos = hasAll(startTick, [1, 2, 3, 4, 5]);
    if (inThrees && !inTwos) dotted += 1;
    else if (!inThrees) plain += 1;
  }
  return dotted > plain;
}

export function joinImportedPages(pages: readonly ImportedScore[]): ImportedScore {
  const partCount = Math.max(0, ...pages.map((page) => page.parts.length));
  const parts: ImportedPart[] = Array.from({ length: partCount }, (_, index) => {
    const model = pages.find((page) => page.parts[index])!.parts[index]!;
    return { id: model.id, name: model.name, staves: model.staves, notes: [], measures: [], timeSignatures: [], keys: [] };
  });
  let offset = 0;
  let nextNumber = 1;
  let emptyMeasures = 0;
  const fixedMeasures: string[] = [];
  for (const [pageIndex, recognized] of pages.entries()) {
    const { page, fixed } = fitBarsToMeter(recognized, pageIndex === 0);
    const layout = layoutPage(page, offset, nextNumber);
    fixedMeasures.push(...[...fixed].flatMap((number) => layout.numberMap.get(number) ?? []));
    const shift = shifter(layout, offset);
    emptyMeasures += layout.removed.length;
    parts.forEach((target, index) => {
      target.measures.push(...layout.kept.map(({ measure, number, startTick }) => ({ ...measure, number, startTick })));
      const source = page.parts[index];
      if (!source) return;
      target.staves = Math.max(target.staves, source.staves);
      if (source.readAsConcert) target.readAsConcert = true;
      target.notes.push(...source.notes.map((note): ImportedNote => ({
        ...note,
        startTick: shift(note.startTick),
        measureNumber: layout.numberMap.get(note.measureNumber) ?? note.measureNumber,
      })));
      target.keys.push(...source.keys.map((key) => ({ ...key, tick: shift(key.tick) })));
      const inForce = target.timeSignatures.at(-1);
      target.timeSignatures.push(...source.timeSignatures
        .map((time) => ({ ...time, tick: shift(time.tick) }))
        .filter((time) => !(pageIndex > 0 && inForce && time.tick === offset && time.denominator === 4 && barQuarters(time) === barQuarters(inForce))));
    });
    offset += layout.length;
    nextNumber += layout.kept.length;
  }
  for (const part of parts) {
    part.keys = dedupe(part.keys, sameKey);
    part.timeSignatures = dedupe(part.timeSignatures, sameTime);
    const [first, ...rest] = part.timeSignatures;
    if (first && first.numerator === 6 && first.denominator === 4 && fallsInDottedQuarters(part)) {
      part.timeSignatures = [{ ...first, numerator: 12, denominator: 8 }, ...rest];
    }
  }
  const ignored = pages.reduce(
    (sum, page) => ({
      repeats: sum.repeats + page.ignored.repeats,
      lyrics: sum.lyrics + page.ignored.lyrics,
      directions: sum.directions + page.ignored.directions,
      drums: (sum.drums ?? 0) + (page.ignored.drums ?? 0),
      emptyMeasures: (sum.emptyMeasures ?? 0) + (page.ignored.emptyMeasures ?? 0),
    }),
    { repeats: 0, lyrics: 0, directions: 0, drums: 0, emptyMeasures } as ImportedScore["ignored"],
  );
  return { title: null, tempos: pages[0]?.tempos ?? [], parts, ignored, ...(fixedMeasures.length > 0 ? { fixedMeasures } : {}) };
}
