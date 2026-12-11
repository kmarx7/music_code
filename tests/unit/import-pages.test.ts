import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMusicXml } from "@/adapters/musicxml";
import { extractMelody, joinImportedPages } from "@/domain/score";
import type { ImportedScore } from "@/domain/score";
import { parseXmlLite } from "../fixtures/xml-lite";

const BAR = 3 * 960;
const fixture = (name: string) => readFileSync(join(__dirname, "../fixtures/omr", name), "utf8");
function read(text: string): ImportedScore {
  const result = readMusicXml(parseXmlLite(text));
  if (!result.ok) throw new Error(result.message);
  return result.score;
}
const page1 = () => read(fixture("page1.musicxml"));
const page2 = () => read(fixture("page2.musicxml"));
const withKey = (score: ImportedScore, fifths: number): ImportedScore => ({
  ...score,
  parts: score.parts.map((part) => ({ ...part, keys: part.keys.map((key) => ({ ...key, fifths })) })),
});

describe("joinImportedPages", () => {
  it("joins two pages: measures renumbered 1..N, second page ticks shifted by first page length", () => {
    const joined = joinImportedPages([page1(), page2()]);
    const part = joined.parts[0]!;
    expect(part.measures.map((m) => m.number)).toEqual(["1", "2", "3", "4"]);
    expect(part.measures.map((m) => m.startTick)).toEqual([0, BAR, 2 * BAR, 3 * BAR]);
    const pitched = part.notes.filter((n) => n.pitch);
    expect(pitched.map((n) => n.startTick)).toEqual([0, 960, 1920, BAR, 2 * BAR, 2 * BAR + 960, 2 * BAR + 1920, 3 * BAR]);
    expect(pitched.map((n) => n.measureNumber)).toEqual(["1", "1", "1", "2", "3", "3", "3", "4"]);
  });

  it("drops an empty measure (no notes, no rests) and counts it in ignored.emptyMeasures", () => {
    const joined = joinImportedPages([page1()]);
    expect(joined.parts[0]!.measures).toHaveLength(2);
    expect(joined.ignored.emptyMeasures).toBe(1);
    expect(joined.parts[0]!.notes.find((n) => n.pitch?.step === "C")!.startTick).toBe(BAR);
  });

  it("keeps the first page key; a repeated identical key on page 2 is not added; a different key stays at its tick", () => {
    const same = joinImportedPages([page1(), page2()]).parts[0]!;
    expect(same.keys.map((k) => [k.tick, k.fifths])).toEqual([[0, -1]]);
    expect(same.timeSignatures.map((t) => [t.tick, t.numerator, t.denominator])).toEqual([[0, 3, 4]]);
    const changed = joinImportedPages([page1(), withKey(page2(), 2)]).parts[0]!;
    expect(changed.keys.map((k) => [k.tick, k.fifths])).toEqual([[0, -1], [2 * BAR, 2]]);
  });

  it("a page without the second part gets empty measures of that page's length", () => {
    const first = page1();
    const twoParts: ImportedScore = { ...first, parts: [first.parts[0]!, { ...first.parts[0]!, id: "P2", name: "Lower" }] };
    const joined = joinImportedPages([twoParts, page2()]);
    expect(joined.parts).toHaveLength(2);
    const lower = joined.parts[1]!;
    expect(lower.name).toBe("Lower");
    expect(lower.measures.map((m) => m.startTick)).toEqual([0, BAR, 2 * BAR, 3 * BAR]);
    expect(lower.notes.every((n) => n.startTick < 2 * BAR)).toBe(true);
  });

  it("title is null and tempos come from page 1 only", () => {
    const a = { ...page1(), title: "()", tempos: [{ tick: 0, bpm: 90 }] };
    const b = { ...page2(), title: "&oz", tempos: [{ tick: 0, bpm: 140 }] };
    const joined = joinImportedPages([a, b]);
    expect(joined.title).toBeNull();
    expect(joined.tempos).toEqual([{ tick: 0, bpm: 90 }]);
  });

  it("sums what each page ignored", () => {
    const a = { ...page1(), ignored: { repeats: 1, lyrics: 2, directions: 3 } };
    const b = { ...page2(), ignored: { repeats: 4, lyrics: 0, directions: 1, drums: 2 } };
    expect(joinImportedPages([a, b]).ignored).toEqual({ repeats: 5, lyrics: 2, directions: 4, drums: 2, emptyMeasures: 1 });
  });

  it("extractMelody reports EMPTY_MEASURES_REMOVED", () => {
    const result = extractMelody(joinImportedPages([page1(), page2()]));
    if (!result.ok) throw new Error(result.message);
    expect(result.notices.find((n) => n.code === "EMPTY_MEASURES_REMOVED")?.count).toBe(1);
  });
});

/*
 * The recognizer writes "<bar length>/4" when a page prints no time signature (homr music_xml_generator), so a
 * 12/8 piece comes back as 6/4 on every page but its first.
 */
describe("joinImportedPages: time signatures the recognizer had to guess", () => {
  const Q = 960;
  const LONG_BAR = 6 * Q;
  function paged(time: [number, number], bars: number[][]): ImportedScore {
    const measures = bars.map((_, index) => ({ number: String(index + 1), startTick: index * LONG_BAR, lengthTicks: LONG_BAR, implicit: false }));
    const notes = bars.flatMap((bar, index) => {
      let tick = index * LONG_BAR;
      return bar.map((quarters) => {
        const note = { measureNumber: String(index + 1), startTick: tick, durationTicks: quarters * Q, pitch: { step: "B" as const, alter: 0, octave: 4 },
          staff: 1, voice: "1", chord: false, grace: false, cue: false, tieStart: false, tieStop: false };
        tick += quarters * Q;
        return note;
      });
    });
    return { title: null, tempos: [], ignored: { repeats: 0, lyrics: 0, directions: 0 },
      parts: [{ id: "P1", name: "", staves: 1, notes, measures, keys: [], timeSignatures: [{ tick: 0, numerator: time[0], denominator: time[1] }] }] };
  }
  const times = (score: ImportedScore) => score.parts[0]!.timeSignatures.map((time) => [time.tick, time.numerator, time.denominator]);
  const threes = [[1.5, 1, 0.5, 1.5, 1.5], [0.5, 0.5, 0.5, 1.5, 1, 0.5, 1.5], [1, 0.5, 1.5, 1.5, 1.5]];
  const twos = [[1, 1, 1, 1, 1, 1], [0.5, 0.5, 1, 1, 1, 2], [1, 1, 1, 1, 0.5, 0.5, 1]];

  it("a later page with the same bar length goes on in the time signature in force", () => {
    expect(times(joinImportedPages([paged([12, 8], threes), paged([6, 4], twos)]))).toEqual([[0, 12, 8]]);
  });
  it("a later page with another bar length keeps its change", () => {
    const other = paged([4, 4], twos);
    expect(times(joinImportedPages([paged([12, 8], threes), other]))).toEqual([[0, 12, 8], [3 * LONG_BAR, 4, 4]]);
  });
  it("6/4 whose notes fall in dotted quarters is read as 12/8; real 6/4 stays", () => {
    expect(times(joinImportedPages([paged([6, 4], threes)]))).toEqual([[0, 12, 8]]);
    expect(times(joinImportedPages([paged([6, 4], twos)]))).toEqual([[0, 6, 4]]);
  });
});

describe("joinImportedPages: a bar the recognizer read too long or too short must not move the rest", () => {
  const Q = 960;
  type Item = [quarters: number, rest?: "rest", staff?: number];
  /** 4/4 page; a measure's length is what was read in it, as readMusicXml gives it. */
  function page(bars: Item[][]): ImportedScore {
    let start = 0;
    const measures: ImportedScore["parts"][0]["measures"] = [];
    const notes: ImportedScore["parts"][0]["notes"] = [];
    bars.forEach((bar, index) => {
      const ticks: Record<number, number> = {};
      for (const [quarters, rest, staff = 1] of bar) {
        const at = ticks[staff] ?? 0;
        notes.push({ measureNumber: String(index + 1), startTick: start + at, durationTicks: quarters * Q,
          pitch: rest ? null : { step: "B", alter: 0, octave: 4 }, staff, voice: "1", chord: false, grace: false, cue: false, tieStart: false, tieStop: false });
        ticks[staff] = at + quarters * Q;
      }
      const used = Math.max(...Object.values(ticks));
      const lengthTicks = index === 0 ? used : Math.max(used, 4 * Q);
      measures.push({ number: String(index + 1), startTick: start, lengthTicks, implicit: false });
      start += lengthTicks;
    });
    return { title: null, tempos: [], ignored: { repeats: 0, lyrics: 0, directions: 0 },
      parts: [{ id: "P1", name: "", staves: 1, notes, measures, keys: [], timeSignatures: [{ tick: 0, numerator: 4, denominator: 4 }] }] };
  }
  const full: Item[] = [[1], [1], [1], [1]];
  const starts = (score: ImportedScore, bar: string, staff = 1) => score.parts[0]!.notes
    .filter((note) => note.pitch && note.measureNumber === bar && note.staff === staff).map((note) => note.startTick / Q);

  it("takes the excess out of the rests, so no note is lost and the next bar starts on its line", () => {
    const joined = joinImportedPages([page([full, [[1], [1, "rest"], [0.25], [1, "rest"], [0.75, "rest"], [0.25]], full])]);
    expect(joined.parts[0]!.measures.map((measure) => measure.startTick / Q)).toEqual([0, 4, 8]);
    expect(starts(joined, "2")).toEqual([4, 6, 7.75]);
    expect(starts(joined, "3")).toEqual([8, 9, 10, 11]);
    expect(joined.fixedMeasures).toEqual(["2"]);
  });
  it("without rests it cuts at the bar line; the other staff is untouched", () => {
    const joined = joinImportedPages([page([full, [[1], [1], [1], [1.5], ...[1, 1, 1, 1].map((q): Item => [q, undefined, 2])], full])]);
    const fourth = joined.parts[0]!.notes.filter((note) => note.measureNumber === "2" && note.staff === 1).at(-1)!;
    expect(fourth.durationTicks / Q).toBe(1);
    expect(starts(joined, "2", 2)).toEqual([4, 5, 6, 7]);
    expect(starts(joined, "3")[0]).toBe(8);
  });
  it("a first bar short by less than a beat is a misread, not a pickup; a real pickup stays short", () => {
    const misread = joinImportedPages([page([[[1], [1], [1], [0.75]], full])]);
    expect(misread.parts[0]!.measures[0]!.lengthTicks / Q).toBe(4);
    expect(starts(misread, "1")).toEqual([0, 1, 2, 3]);
    expect(misread.fixedMeasures).toEqual(["1"]);
    const pickup = joinImportedPages([page([[[1]], full])]);
    expect(pickup.parts[0]!.measures[0]!.lengthTicks / Q).toBe(1);
    expect(pickup.fixedMeasures).toBeUndefined();
  });
  it("a short first bar of a later page is filled up", () => {
    const joined = joinImportedPages([page([full]), page([[[1], [1]], full])]);
    expect(joined.parts[0]!.measures.map((measure) => measure.startTick / Q)).toEqual([0, 4, 8]);
    expect(joined.fixedMeasures).toEqual(["2"]);
  });
  it("leaves the bars alone when most are too long: then the time signature is what was misread", () => {
    const long: Item[] = [[1], [1], [1], [1], [1]];
    const joined = joinImportedPages([page([long, long, long])]);
    expect(joined.parts[0]!.measures.map((measure) => measure.startTick / Q)).toEqual([0, 5, 10]);
    expect(joined.fixedMeasures).toBeUndefined();
  });
  it("is reported with the measure numbers", () => {
    const melody = extractMelody(joinImportedPages([page([full, [[1], [1], [1], [1.5]], full])]));
    expect(melody.ok && melody.notices.find((notice) => notice.code === "MEASURE_LENGTH_FIXED")).toMatchObject({ measures: ["2"] });
  });
});
