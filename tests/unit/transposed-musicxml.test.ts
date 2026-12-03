import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMusicXml, writeMusicXml } from "@/adapters/musicxml";
import { writeMidi } from "@/adapters/midi";
import { createNoteEvent, extractMelody, type InstrumentId, type ImportedScore, type Score } from "@/domain/score";
import { fourNoteScore } from "../fixtures/scores";
import { readSmf } from "../fixtures/smf-reader";
import { xpath } from "../fixtures/xmllint";
import { parseXmlLite } from "../fixtures/xml-lite";

/* Phase 8 step 4 (spec 2026-11-20 §3.5–3.6): MusicXML carries written pitch and <transpose>; MIDI stays sounding. */

const as = (instrument: InstrumentId, score: Score = fourNoteScore()): Score =>
  ({ ...score, parts: score.parts.map((part) => ({ ...part, instrument })) });
const xml = (score: Score) => {
  const result = writeMusicXml(score);
  if (!result.ok || typeof result.data !== "string") throw new Error("export failed");
  return result.data;
};
const str = (text: string, path: string) => xpath(text, `string(${path})`);
const count = (text: string, path: string) => Number(xpath(text, `count(${path})`));
const read = (text: string): ImportedScore => {
  const result = readMusicXml(parseXmlLite(text));
  if (!result.ok) throw new Error(result.message);
  return result.score;
};
const fixture = (name: string) => readFileSync(join(__dirname, "../fixtures/musicxml-import", name), "utf8");
const midiOf = (note: { pitch: { step: string; alter: number; octave: number } | null }) => {
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  return note.pitch ? 12 * (note.pitch.octave + 1) + base[note.pitch.step]! + note.pitch.alter : null;
};

describe("이조악기 MusicXML·MIDI (Phase 8 step 4)", () => {
  it("writes a B♭ trumpet part at written pitch with <transpose>", () => {
    const stored = fourNoteScore();
    const text = xml(as("trumpet-bb", stored));
    expect(str(text, "//part[1]/measure[1]/attributes/transpose/diatonic")).toBe("-1");
    expect(str(text, "//part[1]/measure[1]/attributes/transpose/chromatic")).toBe("-2");
    expect(count(text, "//part[1]/measure[1]/attributes/transpose/octave-change")).toBe(0);
    expect(str(text, "//part[1]/measure[1]/attributes/key/fifths")).toBe(String(stored.parts[0].keySignature.fifths + 2));
    const firstSounding = stored.parts[0].measures[0].events.find((event) => event.kind === "note");
    if (firstSounding?.kind !== "note") throw new Error("no note");
    const step = str(text, "(//part[1]//note[pitch])[1]/pitch/step");
    const octave = Number(str(text, "(//part[1]//note[pitch])[1]/pitch/octave"));
    const alter = Number(str(text, "(//part[1]//note[pitch])[1]/pitch/alter") || 0);
    expect(midiOf({ pitch: { step, alter, octave } })).toBe(firstSounding.pitch.midi + 2);
  });

  it("writes the octave for the tenor and baritone saxophones", () => {
    const tenor = xml(as("sax-tenor"));
    expect([str(tenor, "//transpose/diatonic"), str(tenor, "//transpose/chromatic"), str(tenor, "//transpose/octave-change")]).toEqual(["-1", "-2", "-1"]);
    const baritone = xml(as("sax-baritone"));
    expect([str(baritone, "//transpose/diatonic"), str(baritone, "//transpose/chromatic"), str(baritone, "//transpose/octave-change")]).toEqual(["-5", "-9", "-1"]);
  });

  it("leaves concert instruments and the piano without <transpose>", () => {
    expect(count(xml(as("flute")), "//transpose")).toBe(0);
    expect(xml(as("piano"))).toBe(xml(fourNoteScore()));
  });

  it("writes an unspellable part at sounding pitch without <transpose>", () => {
    const stored = as("trumpet-bb");
    const bx = createNoteEvent({ id: "bx", step: "B", alter: 2, octave: 4, startTick: 0, durationTicks: 960 });
    const broken: Score = { ...stored, parts: stored.parts.map((part) => ({ ...part, ties: [],
      measures: part.measures.map((measure, index) => ({ ...measure, events: index === 0 ? [bx] : [] })) })) };
    const text = xml(broken);
    expect(count(text, "//transpose")).toBe(0);
    expect(str(text, "(//note[pitch])[1]/pitch/step")).toBe("B");
  });

  it("MIDI stays at sounding pitch", () => {
    const notes = (score: Score) => readSmf(writeMidi(score)).notes.map(({ midi, startTick, durationTicks }) => [midi, startTick, durationTicks]);
    expect(notes(as("trumpet-bb"))).toEqual(notes(fourNoteScore()));
    expect(notes(as("sax-baritone"))).toEqual(notes(fourNoteScore()));
  });

  it("reads a transposed part back at sounding pitch and says so", () => {
    const score = read(fixture("trumpet-transposed.musicxml"));
    const part = score.parts[0]!;
    expect(part.readAsConcert).toBe(true);
    expect(part.keys[0]).toMatchObject({ fifths: 0 });
    expect(part.notes.map(midiOf)).toEqual([60, 62, 64, 67, 72]);
    expect(part.notes[2]!.pitch).toEqual({ step: "E", alter: 0, octave: 4 });
    const melody = extractMelody(score);
    if (!melody.ok) throw new Error(melody.message);
    expect(melody.notices.map((notice) => notice.code)).toContain("TRANSPOSED_PART_READ");
  });

  it("reads octave-change: the tenor sax written D5 sounds C4", () => {
    const part = read(fixture("tenor-sax-transposed.musicxml")).parts[0]!;
    expect(part.notes.map(midiOf)).toEqual([60]);
    expect(part.keys[0]).toMatchObject({ fifths: 0 });
  });

  it("round trip of a B♭ trumpet part: exported written pitch reads back as the stored sound", () => {
    const stored = as("trumpet-bb");
    const part = read(xml(stored)).parts[0]!;
    const sounding = stored.parts[0].measures.flatMap((measure) => measure.events).filter((event) => event.kind === "note")
      .map((event) => (event.kind === "note" ? event.pitch.midi : 0));
    expect(part.notes.filter((note) => note.pitch).map(midiOf)).toEqual(sounding);
    expect(part.keys[0]!.fifths).toBe(stored.parts[0].keySignature.fifths);
  });

  it("does not report a plain part as transposed", () => {
    const score = read(fixture("simple-melody.musicxml"));
    expect(score.parts[0]!.readAsConcert).toBeFalsy();
    const melody = extractMelody(score);
    if (!melody.ok) throw new Error(melody.message);
    expect(melody.notices.map((notice) => notice.code)).not.toContain("TRANSPOSED_PART_READ");
  });
});
