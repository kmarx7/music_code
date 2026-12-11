import { describe, expect, it } from "vitest";
import { readMusicXml, writeMusicXml } from "@/adapters/musicxml";
import { applyEditCommand } from "@/domain/commands";
import {
  asGayageumMarks, copyScoreRange, createEmptyScore, createNoteEvent, deserializeScore, extractMelody, serializeScore, validateScore, type NoteEvent, type Score,
} from "@/domain/score";
import { planPaste } from "@/application";
import { FIXTURE_CREATED_AT } from "../fixtures/scores";
import { parseXmlLite } from "../fixtures/xml-lite";
import { validateMusicXml } from "../fixtures/xmllint";

const Q = 960;
const partId = "m:part:1";
function score(marks: NoteEvent["marks"] = ["staccato", "fermata"]): Score {
  const base = createEmptyScore({ id: "m", measureCount: 2, createdAt: FIXTURE_CREATED_AT });
  const part = base.parts[0]!;
  const events = ["C", "D"].map((step, index): NoteEvent => ({
    ...createNoteEvent({ id: step, step: step as "C" | "D", octave: 4, startTick: index * Q, durationTicks: Q }),
    ...(index === 0 ? { marks } : {}),
  }));
  return { ...base, parts: [{ ...part, measures: part.measures.map((measure, index) => (index === 0 ? { ...measure, events } : measure)) }] };
}
const notes = (value: Score) => value.parts[0]!.measures.flatMap((measure) => measure.events).filter((event): event is NoteEvent => event.kind === "note");

describe("marks the original prints on a note", () => {
  it("are saved and checked", () => {
    const source = score();
    expect(validateScore(source)).toEqual([]);
    expect(deserializeScore(serializeScore(source))).toEqual({ ok: true, score: source, migrated: false });
    expect(validateScore(score(["staccato", "staccato"])).map((issue) => issue.code)).toEqual(["INVALID_MARKS"]);
    expect(validateScore(score([] as never)).map((issue) => issue.code)).toEqual(["INVALID_MARKS"]);
    expect(deserializeScore(serializeScore(score(["wobble" as never]))).ok).toBe(false);
  });
  it("can be removed in one step, follow the first segment of a split note, and are copied", () => {
    const removed = applyEditCommand(score(), { type: "RemoveMarks", partId, noteId: "C" });
    expect(removed.ok && notes(removed.score)[0]).not.toHaveProperty("marks");
    const longer = applyEditCommand(score(), { type: "ResizeNote", partId, noteId: "C", durationTicks: 4 * Q + Q });
    expect(longer.ok).toBe(true);
    const copied = copyScoreRange(score(), { startTick: 0, endTick: 2 * Q });
    if (!copied.ok) throw new Error(copied.message);
    let id = 0;
    const plan = planPaste(score(), copied.clipboard, { startTick: 4 * Q, createId: () => `p${++id}` });
    if (!plan.ok) throw new Error(plan.message);
    const pasted = applyEditCommand(score(), plan.command);
    expect(pasted.ok && notes(pasted.score).find((event) => event.id === "p1")?.marks).toEqual(["staccato", "fermata"]);
  });
  it("come in from MusicXML, are no longer counted as ignored, and go back out valid", () => {
    const note = (step: string, notations: string) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type>${notations ? `<notations>${notations}</notations>` : ""}</note>`;
    const xml = `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>V</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${
      note("C", "<articulations><staccato/><accent/></articulations>") + note("D", "<fermata/>") + note("E", "<ornaments><trill-mark/></ornaments>") + note("F", "<technical><fingering>1</fingering></technical>")}</measure></part></score-partwise>`;
    const read = readMusicXml(parseXmlLite(xml));
    if (!read.ok) throw new Error(read.message);
    const melody = extractMelody(read.score);
    if (!melody.ok) throw new Error(melody.message);
    expect(melody.clipboard.events.map((event) => (event as NoteEvent).marks)).toEqual([["staccato", "accent"], ["fermata"], ["trill"], undefined]);
    expect(melody.notices.find((notice) => notice.code === "DIRECTIONS_IGNORED")).toMatchObject({ count: 1 });
    const written = writeMusicXml(score(["staccato", "accent", "fermata", "trill"]));
    if (!written.ok) throw new Error(written.issue.message);
    expect(validateMusicXml(String(written.data))).toMatchObject({ ok: true });
    const again = readMusicXml(parseXmlLite(String(written.data)));
    const back = again.ok ? extractMelody(again.score) : null;
    expect(back?.ok && (back.clipboard.events[0] as NoteEvent).marks).toEqual(["staccato", "accent", "fermata", "trill"]);
  });
});

describe("gayageum marks", () => {
  it("are kept, set or cleared on the first note of a tie chain in one step, and survive MusicXML", () => {
    const source = score(["gy-cup-stem", "gy-arch-stem", "gy-chi", "gy-circle-stem", "gy-cross", "gy-wave"]);
    expect(validateScore(source)).toEqual([]);
    const set = applyEditCommand(score(), { type: "SetMarks", partId, noteId: "D", marks: ["gy-cup-stem", "staccato"] });
    expect(set.ok && notes(set.score)[1]!.marks).toEqual(["staccato", "gy-cup-stem"]);
    const cleared = applyEditCommand(score(), { type: "SetMarks", partId, noteId: "C", marks: [] });
    expect(cleared.ok && notes(cleared.score)[0]).not.toHaveProperty("marks");
    const written = writeMusicXml(source);
    if (!written.ok) throw new Error(written.issue.message);
    expect(validateMusicXml(String(written.data))).toMatchObject({ ok: true });
    const again = readMusicXml(parseXmlLite(String(written.data)));
    const back = again.ok ? extractMelody(again.score) : null;
    expect(back?.ok && (back.clipboard.events[0] as NoteEvent).marks).toEqual(source.parts[0]!.measures[0]!.events[0]!.kind === "note"
      && (source.parts[0]!.measures[0]!.events[0] as NoteEvent).marks);
  });
  it("leave a place to choose where a recognizer read a mark in a gayageum score; the staccato dot stays", () => {
    const events = [{ ...createNoteEvent({ id: "a", step: "C", octave: 4, startTick: 0, durationTicks: Q }), marks: ["fermata", "staccato"] },
      { ...createNoteEvent({ id: "b", step: "D", octave: 4, startTick: Q, durationTicks: Q }), marks: ["accent", "inverted-turn"] },
      createNoteEvent({ id: "c", step: "E", octave: 4, startTick: 2 * Q, durationTicks: Q })] as NoteEvent[];
    const mapped = asGayageumMarks({ lengthTicks: 4 * Q, events, ties: [] });
    expect(mapped.events.map((event) => (event as NoteEvent).marks)).toEqual([["staccato", "gy-pending"], ["gy-pending"], undefined]);
  });
});

describe("slur from the chosen note", () => {
  it("is set to a later note or removed, keeping slurs that end on the note", () => {
    const base = score();
    const withEnd: Score = { ...base, parts: [{ ...base.parts[0]!, slurs: [{ from: "C", to: "D" }] }] };
    const set = applyEditCommand(withEnd, { type: "SetSlurFrom", partId, noteId: "D", to: "C" });
    expect(set.ok).toBe(false);
    const three: Score = { ...base, parts: [{ ...base.parts[0]!, measures: base.parts[0]!.measures.map((measure, index) => (index === 0
      ? { ...measure, events: [...measure.events, createNoteEvent({ id: "E", step: "E", octave: 4, startTick: 2 * Q, durationTicks: Q })] } : measure)) }] };
    const added = applyEditCommand(three, { type: "SetSlurFrom", partId, noteId: "D", to: "E" });
    expect(added.ok && added.score.parts[0]!.slurs).toEqual([{ from: "D", to: "E" }]);
    const kept: Score = { ...three, parts: [{ ...three.parts[0]!, slurs: [{ from: "C", to: "D" }, { from: "D", to: "E" }] }] };
    const removed = applyEditCommand(kept, { type: "SetSlurFrom", partId, noteId: "D", to: null });
    expect(removed.ok && removed.score.parts[0]!.slurs).toEqual([{ from: "C", to: "D" }]);
  });
});
