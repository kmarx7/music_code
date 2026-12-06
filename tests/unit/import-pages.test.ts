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
