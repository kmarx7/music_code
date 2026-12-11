import { describe, expect, it } from "vitest";
import { applyEditCommand, type EditCommand } from "@/domain/commands";
import {
  analyzeInstrumentFit, analyzeScoreRange, createEmptyScore, createNoteEvent, deserializeScore, isJangguPart, JANGGU_STROKE_PITCH, jangguStrokeOf,
  serializeScore, transposeScore, validateScore, type NoteEvent, type Score,
} from "@/domain/score";
import { planAppendNote } from "@/application";
import { createPitch } from "@/domain/music-theory";
import { FIXTURE_CREATED_AT } from "../fixtures/scores";
import { writeMusicXml } from "@/adapters/musicxml";
import { validateMusicXml, xpath } from "../fixtures/xmllint";

const Q = 960;
function run(source: Score, command: EditCommand): Score {
  const result = applyEditCommand(source, command);
  if (!result.ok) throw new Error(result.error.message);
  return result.score;
}
function gayageum(): Score {
  const base = createEmptyScore({ id: "g", measureCount: 2, createdAt: FIXTURE_CREATED_AT, instrument: "gayageum-25",
    timeSignature: { numerator: 12, denominator: 8 } });
  const part = base.parts[0]!;
  return { ...base, parts: [{ ...part, measures: part.measures.map((measure, index) => (index === 0
    ? { ...measure, events: [createNoteEvent({ id: "a", step: "E", octave: 3, startTick: 0, durationTicks: Q })] } : measure)) }] };
}
const withLine = () => run(gayageum(), { type: "SetJangguLine", on: true, updatedAt: FIXTURE_CREATED_AT });
const janggu = (score: Score) => score.parts.find(isJangguPart)!;
const stroke = (id: string, kind: keyof typeof JANGGU_STROKE_PITCH, startTick: number): NoteEvent => {
  const pitch = JANGGU_STROKE_PITCH[kind];
  return createNoteEvent({ id, step: pitch.step, octave: pitch.octave, startTick, durationTicks: Q });
};

describe("janggu line", () => {
  it("is added under the score with the same meter and measures, saved, and taken away again", () => {
    const score = withLine();
    expect(score.parts).toHaveLength(2);
    expect(janggu(score)).toMatchObject({ instrument: "janggu", timeSignature: { numerator: 12, denominator: 8 } });
    expect(janggu(score).measures).toHaveLength(2);
    expect(validateScore(score)).toEqual([]);
    expect(deserializeScore(serializeScore(score))).toEqual({ ok: true, score, migrated: false });
    expect(run(score, { type: "SetJangguLine", on: false, updatedAt: FIXTURE_CREATED_AT }).parts).toHaveLength(1);
  });
  it("keeps strokes as one of three places; anything else is refused", () => {
    expect(jangguStrokeOf(JANGGU_STROKE_PITCH.both)).toBe("both");
    const score = withLine();
    const measureId = janggu(score).measures[0]!.id;
    const added = run(score, { type: "AddNote", partId: janggu(score).id, measureId, note: stroke("s1", "up", 0) });
    expect(janggu(added).measures[0]!.events).toHaveLength(1);
    const wrong = applyEditCommand(score, { type: "AddNote", partId: janggu(score).id, measureId,
      note: createNoteEvent({ id: "x", step: "D", octave: 4, startTick: 0, durationTicks: Q }) });
    expect(wrong.ok).toBe(false);
  });
  it("grows with the score: a measure added to either line is added to the other", () => {
    const score = withLine();
    const longer = run(score, { type: "AddMeasure", partId: score.parts[0]!.id, measureId: "new" });
    expect(longer.parts.map((part) => part.measures.length)).toEqual([3, 3]);
    const plan = planAppendNote(longer, { ...{ pitch: JANGGU_STROKE_PITCH.down, durationTicks: 12 * Q / 2 }, id: "s", partId: janggu(longer).id,
      nextMeasureId: () => "jm" });
    if (!plan.ok) throw new Error(plan.message);
    expect(run(longer, plan.command).parts.map((part) => part.measures.length)).toEqual([3, 3]);
  });
  it("is left alone by transposition, range and instrument fit", () => {
    const score = withLine();
    const measureId = janggu(score).measures[0]!.id;
    const added = run(score, { type: "AddNote", partId: janggu(score).id, measureId, note: stroke("s1", "up", 0) });
    const moved = transposeScore(added, { kind: "semitones", semitones: 2 });
    if (!moved.ok) throw new Error(moved.error.message);
    expect(janggu(moved.value.score).measures[0]!.events).toEqual(janggu(added).measures[0]!.events);
    expect(analyzeScoreRange(added).noteEventCount).toBe(1);
    expect(analyzeInstrumentFit(added, "gayageum-25").logicalNoteCount).toBe(1);
    expect(createPitch("E", 0, 3).midi).toBe(52);
  });
  it("is written to MusicXML as a one-line percussion staff, the stroke as its stem", () => {
    const score = withLine();
    const part = janggu(score);
    const measureId = part.measures[0]!.id;
    let next = run(score, { type: "AddNote", partId: part.id, measureId, note: stroke("s1", "up", 0) });
    next = run(next, { type: "AddNote", partId: part.id, measureId, note: stroke("s2", "down", Q) });
    next = run(next, { type: "AddNote", partId: part.id, measureId, note: stroke("s3", "both", 2 * Q) });
    const written = writeMusicXml(next);
    if (!written.ok) throw new Error(written.issue.message);
    const xml = String(written.data);
    expect(validateMusicXml(xml).ok).toBe(true);
    const p2 = "//part[@id='P2']";
    expect(xpath(xml, `string(${p2}/measure[1]/attributes/clef/sign)`)).toBe("percussion");
    expect(xpath(xml, `string(${p2}/measure[1]/attributes/staff-details/staff-lines)`)).toBe("1");
    expect(xpath(xml, `count(${p2}//note/pitch)`)).toBe("0");
    expect(xpath(xml, `count(${p2}//note/unpitched)`)).toBe("3");
    expect(["up", "down", "double"].map((stem) => xpath(xml, `count(${p2}//note[stem='${stem}'])`))).toEqual(["1", "1", "1"]);
    expect(xpath(xml, "count(//part[@id='P1']//note/unpitched)")).toBe("0");
  });
});
