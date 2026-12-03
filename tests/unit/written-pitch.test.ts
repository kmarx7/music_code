import { describe, expect, it } from "vitest";
import {
  analyzeInstrumentFit, createEmptyScore, createNoteEvent, getInstrumentProfile, isTransposingInstrument, selectableInstruments,
  writtenKeySignature, writtenPitchSummary, writtenScore, type InstrumentId, type KeySignature, type Score, type ScoreEvent,
} from "@/domain/score";
import { KEY_SIGNATURE_OPTIONS } from "@/domain/music-theory/key-signatures";

/* Phase 8 step 4 (spec 2026-11-20-transposing-instruments-design.md §3): the Score keeps sounding pitch; written pitch is derived. */

const at = "2026-11-20T00:00:00.000Z";
const key = (label: string): KeySignature => {
  const option = KEY_SIGNATURE_OPTIONS.find((entry) => entry.label === label);
  if (!option) throw new Error(label);
  return option.key;
};
function score(instrument: InstrumentId, events: ScoreEvent[], keySignature = key("C 장조"), ties: { from: string; to: string }[] = []): Score {
  const base = createEmptyScore({ id: "s", createdAt: at, measureCount: 2 });
  const part = base.parts[0];
  return { ...base, parts: [{ ...part, instrument, keySignature, ties,
    measures: part.measures.map((measure, index) => ({ ...measure, events: events.filter((event) => Math.floor(event.startTick / 3840) === index) })) }] };
}
const c4 = () => createNoteEvent({ id: "n1", step: "C", octave: 4, startTick: 0, durationTicks: 960 });
const firstPitch = (s: Score) => {
  const event = s.parts[0].measures[0].events[0];
  if (event.kind !== "note") throw new Error("rest");
  return { step: event.pitch.step, alter: event.pitch.alter, octave: event.pitch.octave, midi: event.pitch.midi };
};

describe("이조악기 기보음 (Phase 8 step 4)", () => {
  it.each([
    ["trumpet-bb", "D", 0, 4, "D 장조"],
    ["clarinet-bb", "D", 0, 4, "D 장조"],
    ["sax-soprano", "D", 0, 4, "D 장조"],
    ["sax-tenor", "D", 0, 5, "D 장조"],
    ["sax-alto", "A", 0, 4, "A 장조"],
    ["sax-baritone", "A", 0, 5, "A 장조"],
    ["horn-f", "G", 0, 4, "G 장조"],
    ["clarinet-a", "E", -1, 4, "Eb 장조"],
    ["flute", "C", 0, 4, "C 장조"],
    ["violin", "C", 0, 4, "C 장조"],
  ] as const)("%s writes sounding C4 in C major as %s%s%s in %s", (instrument, step, alter, octave, keyLabel) => {
    const result = writtenScore(score(instrument, [c4()]));
    expect(result.failedPartIds).toEqual([]);
    expect(firstPitch(result.score)).toMatchObject({ step, alter, octave });
    expect(result.score.parts[0].keySignature).toEqual(key(keyLabel));
    const written = writtenKeySignature(key("C 장조"), instrument);
    expect(written.ok && written.value).toEqual(key(keyLabel));
  });

  it("marks which instruments transpose and how far, with the interval's Korean name", () => {
    expect(isTransposingInstrument("trumpet-bb")).toBe(true);
    expect(isTransposingInstrument("flute")).toBe(false);
    expect(isTransposingInstrument("piano")).toBe(false);
    expect(getInstrumentProfile("sax-tenor").transposition).toEqual({ semitones: 14, diatonicSteps: 8, label: "장9도" });
    expect(getInstrumentProfile("sax-baritone").transposition).toEqual({ semitones: 21, diatonicSteps: 12, label: "장6도 + 한 옥타브" });
    expect(getInstrumentProfile("gayageum-25").transposition).toEqual({ semitones: 0, diatonicSteps: 0, label: null });
  });

  it("enharmonic key when the written key needs seven accidentals: sounding B major → D-flat major for B♭ trumpet", () => {
    const b4 = createNoteEvent({ id: "n1", step: "B", octave: 4, startTick: 0, durationTicks: 960 });
    const result = writtenScore(score("trumpet-bb", [b4], key("B 장조")));
    expect(result.score.parts[0].keySignature).toEqual(key("Db 장조"));
    expect(firstPitch(result.score)).toMatchObject({ step: "D", alter: -1, octave: 5, midi: 73 });
  });

  it("keeps the mode: sounding A minor → F-sharp minor for the alto sax", () => {
    const result = writtenScore(score("sax-alto", [], key("A 단조")));
    expect(result.score.parts[0].keySignature).toEqual(key("F# 단조"));
  });

  it("writtenScore leaves the stored score untouched", () => {
    const tied = [createNoteEvent({ id: "a", step: "G", octave: 4, startTick: 2880, durationTicks: 960 }),
      createNoteEvent({ id: "b", step: "G", octave: 4, startTick: 3840, durationTicks: 960 })];
    const stored = score("trumpet-bb", [c4(), ...tied], key("C 장조"), [{ from: "a", to: "b" }]);
    const before = structuredClone(stored);
    const result = writtenScore(stored);
    expect(stored).toEqual(before);
    expect(result.score.parts[0].ties).toEqual([{ from: "a", to: "b" }]);
    expect(result.score.parts[0].measures.flatMap((measure) => measure.events.map((event) => event.id))).toEqual(["n1", "a", "b"]);
    // Back on the piano the stored score is drawn as it is.
    const piano = { ...stored, parts: [{ ...stored.parts[0], instrument: "piano" as const }] };
    expect(writtenScore(piano).score).toBe(piano);
  });

  it("draws a part it cannot spell at sounding pitch and names it", () => {
    // B##4 + major second = C###5: no spelling within alter -2..2.
    const bx = createNoteEvent({ id: "n1", step: "B", alter: 2, octave: 4, startTick: 0, durationTicks: 960 });
    const stored = score("trumpet-bb", [bx]);
    const result = writtenScore(stored);
    expect(result.failedPartIds).toEqual([stored.parts[0].id]);
    expect(result.score.parts[0]).toBe(stored.parts[0]);
  });

  it("draws the one-clef instruments on their clef even when the stored part is in bass clef", () => {
    const stored = score("sax-tenor", [c4()]);
    const bass = { ...stored, parts: [{ ...stored.parts[0], clef: "bass" as const }] };
    expect(writtenScore(bass).score.parts[0].clef).toBe("treble");
  });

  it("tenor and baritone sax suggest treble even though they sound low", () => {
    const low = createNoteEvent({ id: "n1", step: "C", octave: 3, startTick: 0, durationTicks: 960 });
    expect(analyzeInstrumentFit(score("sax-baritone", [low]), "sax-baritone").suggestedClef).toBe("treble");
    expect(analyzeInstrumentFit(score("sax-tenor", [low]), "sax-tenor").suggestedClef).toBe("treble");
  });

  it("carries the sounding range from the written range of the reference table", () => {
    // orchestralibrary.com "Ranges of Orchestral Instruments", read 2026-11-20 (docs/INSTRUMENTS.md §6).
    expect(getInstrumentProfile("trumpet-bb").range).toEqual({ lowMidi: 52, highMidi: 84, label: "F#3–D6 (기보음)" });
    expect(getInstrumentProfile("sax-baritone").range).toEqual({ lowMidi: 37, highMidi: 70, label: "Bb3–G6 (기보음)" });
    expect(getInstrumentProfile("horn-f").range).toEqual({ lowMidi: 35, highMidi: 77, label: "F#2–C6 (기보음)" });
    // A concert-pitch instrument's written range is its sound: no marker.
    expect(getInstrumentProfile("flute").range?.label).toBe("C4–D7");
    expect(selectableInstruments().map((profile) => profile.id)).toEqual(["piano", "gayageum-25", "gayageum-12-sanjo",
      "trumpet-bb", "clarinet-bb", "sax-soprano", "sax-alto", "sax-tenor", "sax-baritone", "horn-f", "clarinet-a", "flute", "violin"]);
  });

  it("summarises the written pitch for the screen: interval, written key and sounding key", () => {
    expect(writtenPitchSummary(score("trumpet-bb", [c4()]).parts[0])).toEqual({
      instrument: "B♭ 트럼펫", spellable: true, interval: "장2도", writtenKey: "D 장조", soundingKey: "C 장조" });
    const bx = createNoteEvent({ id: "n1", step: "B", alter: 2, octave: 4, startTick: 0, durationTicks: 960 });
    expect(writtenPitchSummary(score("trumpet-bb", [bx]).parts[0])).toMatchObject({ spellable: false });
    expect(writtenPitchSummary(score("trumpet-bb", [], key("B 장조")).parts[0])).toMatchObject({ writtenKey: "Db 장조" });
    expect(writtenPitchSummary(score("flute", [c4()]).parts[0])).toBeNull();
    expect(writtenPitchSummary(score("piano", [c4()]).parts[0])).toBeNull();
  });
});
