import { describe, expect, it } from "vitest";
import { beamGroups, createEmptyScore, createNoteEvent, createRestEvent, planPartNotation, type Part, type ScoreEvent, type TimeSignature } from "@/domain/score";
import { planStaffRows } from "@/adapters/vexflow/staffLayout";
import { FIXTURE_CREATED_AT } from "../fixtures/scores";

const Q = 960;
const E = Q / 2;
const S = Q / 4;

/** One measure made of durations; a negative duration is a rest. */
function events(durations: number[], start = 0): ScoreEvent[] {
  let tick = start;
  return durations.map((duration, index) => {
    const length = Math.abs(duration);
    const id = `e${start}-${index}`;
    const event = duration < 0 ? createRestEvent({ id, startTick: tick, durationTicks: length })
      : createNoteEvent({ id, step: "B", octave: 4, startTick: tick, durationTicks: length });
    tick += length;
    return event;
  });
}
function part(measures: number[][], timeSignature: TimeSignature = { numerator: 4, denominator: 4 }): Part {
  const base = createEmptyScore({ id: "layout", measureCount: measures.length, createdAt: FIXTURE_CREATED_AT }).parts[0];
  const bar = (Q * 4 * timeSignature.numerator) / timeSignature.denominator;
  return { ...base, timeSignature, measures: base.measures.map((measure, index) => ({ ...measure, events: events(measures[index], index * bar) })) };
}
function plan(value: Part) {
  const result = planPartNotation(value);
  if (!result.ok) throw new Error(result.issue.message);
  return result.measures;
}
const groups = (durations: number[], time?: TimeSignature, staves?: readonly number[]) => {
  const value = part([durations], time);
  return beamGroups(plan(value)[0], value.timeSignature, 0, staves);
};

describe("beamGroups", () => {
  it("joins eighths and shorter by the quarter in 4/4", () => {
    expect(groups([E, E, E + S, S, Q, E, E])).toEqual([[0, 1], [2, 3], [5, 6]]);
  });
  it("joins by the dotted quarter in 12/8", () => {
    expect(groups([E + S, S, E, E, E, E, Q, E, E, S, S, E], { numerator: 12, denominator: 8 })).toEqual([[0, 1, 2], [3, 4, 5], [8, 9, 10, 11]]);
  });
  it("breaks at rests, quarters and a change of staff, and never beams a single note", () => {
    expect(groups([E, -E, S, S, -S, S, Q, Q])).toEqual([[2, 3]]);
    expect(groups([S, S, S, S, Q, Q, Q], undefined, [1, 1, 2, 2, 1, 1, 1])).toEqual([[0, 1], [2, 3]]);
  });
  it("counts from the measure's own start", () => {
    const value = part([[4 * Q], [E, E, Q, Q, Q]]);
    expect(beamGroups(plan(value)[1], value.timeSignature, 4 * Q)).toEqual([[0, 1]]);
  });
});

describe("planStaffRows", () => {
  const dense = [E, E, E, E, E, E, E, S, E + S, E + S, S, E]; // 6 quarters, 12 notes
  it("keeps four sparse measures of 220 in a row", () => {
    const rows = planStaffRows(plan(part(Array.from({ length: 6 }, () => [Q, Q, Q, Q]))), { labelled: false });
    expect(rows).toEqual([{ from: 0, widths: [220, 220, 220, 220] }, { from: 4, widths: [220, 220] }]);
  });
  it("gives dense measures more room and fewer per row, losing none", () => {
    const measures = plan(part(Array.from({ length: 7 }, () => dense), { numerator: 6, denominator: 4 }));
    const rows = planStaffRows(measures, { labelled: false });
    expect(rows.flatMap((row) => row.widths.map((_, offset) => row.from + offset))).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(rows[0].widths.length).toBeLessThan(4);
    expect(Math.min(...rows.flatMap((row) => row.widths))).toBeGreaterThan(300);
  });
  it("fills the given width and wraps to it", () => {
    const rows = planStaffRows(plan(part(Array.from({ length: 4 }, () => [Q, Q, Q, Q]))), { labelled: false, width: 620 });
    expect(rows.map((row) => row.widths.length)).toEqual([2, 2]);
    expect(rows[0].widths.reduce((sum, width) => sum + width, 0)).toBe(620);
  });
  it("puts a measure wider than the row on its own row", () => {
    const rows = planStaffRows(plan(part([dense, dense], { numerator: 6, denominator: 4 })), { labelled: false, width: 280 });
    expect(rows.map((row) => row.widths.length)).toEqual([1, 1]);
  });
});

describe("planStaffRows with the line breaks of the original", () => {
  const four = (count: number) => plan(part(Array.from({ length: count }, () => [Q, Q, Q, Q])));
  const shape = (rows: ReturnType<typeof planStaffRows>) => rows.map((row) => [row.from, row.widths.length]);
  const total = (widths: readonly number[]) => widths.reduce((sum, width) => sum + width, 0);
  it("starts a row exactly where the original does, also with more than four measures", () => {
    const rows = planStaffRows(four(9), { labelled: false, width: 900, breaks: new Set([2, 7]) });
    expect(shape(rows)).toEqual([[0, 2], [2, 5], [7, 2]]);
    expect(rows.slice(0, 2).map((row) => total(row.widths))).toEqual([900, 900]);
  });
  it("makes every row as wide as the widest one when that is a little more than the room", () => {
    const rows = planStaffRows(four(8), { labelled: false, width: 500, breaks: new Set([4]) });
    expect(shape(rows)).toEqual([[0, 4], [4, 4]]);
    expect(total(rows[0]!.widths)).toBeGreaterThan(500);
    expect(total(rows[1]!.widths)).toBe(total(rows[0]!.widths));
  });
  it("gives the breaks up where the score would have to shrink too much (phone)", () => {
    const measures = four(8);
    expect(planStaffRows(measures, { labelled: false, width: 260, breaks: new Set([4]) })).toEqual(planStaffRows(measures, { labelled: false, width: 260 }));
  });
  it("wraps measures added after the last line instead of giving the breaks up", () => {
    const rows = planStaffRows(four(22), { labelled: false, width: 900, breaks: new Set([2]) });
    expect(shape(rows).slice(0, 1)).toEqual([[0, 2]]);
    expect(rows.length).toBeGreaterThan(2);
    expect(total(rows.map((row) => row.widths.length))).toBe(22);
  });
  it("counts the room grace notes take", () => {
    const value = part([[Q, Q, Q, Q, ], [Q, Q, Q, Q]]);
    const graces = { slur: false, pitches: Array.from({ length: 8 }, () => ({ step: "C" as const, alter: 0 as const, octave: 4, midi: 60 })) };
    const ornate: Part = { ...value, measures: value.measures.map((measure) => ({ ...measure, events: measure.events.map((event) => (event.kind === "note" ? { ...event, graces } : event)) })) };
    expect(planStaffRows(plan(ornate), { labelled: false, width: 700 })).toHaveLength(2);
    expect(planStaffRows(plan(value), { labelled: false, width: 700 })).toHaveLength(1);
  });
});
