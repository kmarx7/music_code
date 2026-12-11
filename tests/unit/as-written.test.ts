import { describe, expect, it } from "vitest";
import { applyEditCommand, type EditCommand } from "@/domain/commands";
import {
  copyScoreRange, createEmptyScore, createNoteEvent, deserializeScore, performedNotes, SCORE_SCHEMA_VERSION, serializeScore, transposeScore,
  usesGrandStaff, validateScore, writtenScore, type NoteEvent, type Score,
} from "@/domain/score";
import { createPitch } from "@/domain/music-theory";
import { planPaste } from "@/application";
import { FIXTURE_CREATED_AT } from "../fixtures/scores";

const Q = 960;
/** C4 D4 E4 F4; D4 carries two graces (B3 C4), C4–E4 slurred. */
function score(): Score {
  const base = createEmptyScore({ id: "w", measureCount: 2, createdAt: FIXTURE_CREATED_AT });
  const steps = ["C", "D", "E", "F"] as const;
  const events = steps.map((step, index): NoteEvent => ({
    ...createNoteEvent({ id: step, step, octave: 4, startTick: index * Q, durationTicks: Q }),
    ...(step === "D" ? { graces: { pitches: [createPitch("B", 0, 3), createPitch("C", 0, 4)], slur: true } } : {}),
  }));
  const part = base.parts[0]!;
  return { ...base, parts: [{ ...part, slurs: [{ from: "C", to: "E" }], measures: part.measures.map((measure, index) =>
    (index === 0 ? { ...measure, events } : { ...measure, newSystem: true as const })) }] };
}
function run(source: Score, command: EditCommand): Score {
  const result = applyEditCommand(source, command);
  if (!result.ok) throw new Error(result.error.message);
  return result.score;
}
const note = (value: Score, id: string) => value.parts[0]!.measures.flatMap((measure) => measure.events).find((event) => event.id === id) as NoteEvent;
const partId = "w:part:1";

describe("schemaVersion 4: graces, slurs, line breaks, single staff", () => {
  it("round-trips, and a v3 score opens unchanged", () => {
    expect(SCORE_SCHEMA_VERSION).toBe(4);
    const source = score();
    expect(validateScore(source)).toEqual([]);
    expect(deserializeScore(serializeScore(source))).toEqual({ ok: true, score: source, migrated: false });
    const v3 = { ...createEmptyScore({ id: "old", createdAt: FIXTURE_CREATED_AT }), schemaVersion: 3 };
    expect(deserializeScore(JSON.stringify(v3))).toEqual({ ok: true, migrated: true, score: { ...v3, schemaVersion: 4 } });
  });
  it("rejects broken graces and slurs", () => {
    const source = score();
    const withPart = (patch: object) => ({ ...source, parts: [{ ...source.parts[0]!, ...patch }] }) as Score;
    expect(validateScore(withPart({ slurs: [{ from: "C", to: "nope" }] })).map((issue) => issue.code)).toEqual(["INVALID_SLUR"]);
    expect(validateScore(withPart({ slurs: [{ from: "E", to: "C" }] })).map((issue) => issue.code)).toEqual(["INVALID_SLUR"]);
    const empty = structuredClone(source); note(empty, "D").graces = { pitches: [], slur: false };
    expect(validateScore(empty).map((issue) => issue.code)).toEqual(["INVALID_GRACES"]);
    const text = serializeScore(source).replace('"slur":true', '"slur":"yes"');
    expect(deserializeScore(text)).toMatchObject({ ok: false, code: "INVALID_SHAPE" });
  });
  it("moves graces with the key, and for a transposing instrument's written part", () => {
    const moved = transposeScore(score(), { kind: "semitones", semitones: 2 });
    expect(moved.ok && note(moved.value.score, "D").graces!.pitches.map((pitch) => pitch.midi)).toEqual([61, 62]);
    const source = score(); source.parts[0]!.instrument = "trumpet-bb";
    expect(note(writtenScore(source).score, "D").graces!.pitches.map((pitch) => pitch.midi)).toEqual([61, 62]);
  });
  it("keeps graces on the first segment when a note is resized over the bar line", () => {
    const next = run(score(), { type: "ResizeNote", partId, noteId: "D", durationTicks: 2 * Q });
    expect(note(next, "D").graces!.pitches).toHaveLength(2);
    const long = run(score(), { type: "ResizeNote", partId, noteId: "F", durationTicks: 2 * Q });
    expect(note(long, "F:tie1").graces).toBeUndefined();
  });
  it("drops the slurs of a deleted note, and only those", () => {
    expect(run(score(), { type: "DeleteEvent", partId, eventId: "D" }).parts[0]!.slurs).toEqual([{ from: "C", to: "E" }]);
    expect(run(score(), { type: "DeleteEvent", partId, eventId: "E" }).parts[0]!.slurs).toEqual([]);
  });
  it("removes graces or slurs on request", () => {
    expect(note(run(score(), { type: "RemoveGraces", partId, noteId: "D" }), "D")).not.toHaveProperty("graces");
    expect(run(score(), { type: "RemoveSlurs", partId, noteId: "E" }).parts[0]!.slurs).toEqual([]);
  });
  it("copies and pastes graces and inner slurs with fresh ids", () => {
    const copied = copyScoreRange(score(), { startTick: 0, endTick: 4 * Q });
    if (!copied.ok) throw new Error(copied.message);
    let id = 0;
    const plan = planPaste(score(), copied.clipboard, { startTick: 4 * Q, createId: () => `new${++id}` });
    if (!plan.ok) throw new Error(plan.message);
    const next = run(score(), plan.command);
    expect(next.parts[0]!.slurs).toEqual([{ from: "C", to: "E" }, { from: "new1", to: "new3" }]);
    expect(note(next, "new2").graces).toEqual(note(next, "D").graces);
    expect(note(next, "new2").graces).not.toBe(copied.clipboard.events[1]);
  });
  it("draws 25현 on one staff when the part says so", () => {
    const grand = run(score(), { type: "SetInstrument", partId, instrument: "gayageum-25", updatedAt: "t" });
    expect(usesGrandStaff(grand.parts[0]!)).toBe(true);
    const single = run(grand, { type: "SetStaffLayout", partId, layout: "single", updatedAt: "t" });
    expect(usesGrandStaff(single.parts[0]!)).toBe(false);
    expect(run(single, { type: "SetStaffLayout", partId, layout: "instrument", updatedAt: "t" }).parts[0]).not.toHaveProperty("staffLayout");
  });
  it("performs graces out of the main note's own time", () => {
    const heard = performedNotes(score().parts[0]!).map((item) => [item.pitch.midi, item.startTick, item.durationTicks]);
    expect(heard).toEqual([[60, 0, Q], [59, Q, 120], [60, Q + 120, 120], [62, Q + 240, Q - 240], [64, 2 * Q, Q], [65, 3 * Q, Q]]);
  });
});
