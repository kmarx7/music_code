import type { NOTE_MARKS } from "./constants";
import type { InstrumentId } from "@/domain/score/constants";

export type DiatonicStep = "C" | "D" | "E" | "F" | "G" | "A" | "B";

export type Clef = "treble" | "bass";

export type Mode = "major" | "minor";

export interface Pitch {
  midi: number;
  step: DiatonicStep;
  alter: number;
  octave: number;
}

export interface KeySignature {
  tonic: DiatonicStep;
  alter: number;
  mode: Mode;
  fifths: number;
}

export interface TimeSignature {
  numerator: number;
  denominator: number;
}

export type EventSource = "piano" | "transcription" | "import" | "system";

export interface EventProvenance {
  source: EventSource;
  confidence?: number;
}

/** Small notes just before a note (v4). They have no length of their own: the note they lead to gives them its first moments. */
export interface GraceNotes {
  pitches: Pitch[];
  /** A slur from the first grace note to the main note. */
  slur: boolean;
}

export type NoteMark = (typeof NOTE_MARKS)[number];

export interface NoteEvent {
  kind: "note";
  id: string;
  pitch: Pitch;
  startTick: number;
  durationTicks: number;
  velocity: number;
  provenance?: EventProvenance;
  graces?: GraceNotes;
  /** Marks printed on the note in the original, each once. Not played. */
  marks?: NoteMark[];
}

export interface RestEvent {
  kind: "rest";
  id: string;
  startTick: number;
  durationTicks: number;
}

export type ScoreEvent = NoteEvent | RestEvent;

/**
 * 붙임줄 연결: `from` 음표가 끝나는 지점에서 `to` 음표가 이어진다.
 * 음표마다 불리언 플래그를 두지 않고 연결 관계 자체를 한 곳(Part.ties)에 저장한다.
 */
export interface TieLink {
  from: string;
  to: string;
}

/** A slur (이음줄) over the notes from `from` to `to`, by note id (v4). Drawn and exported; it changes no sound. */
export interface SlurLink {
  from: string;
  to: string;
}

export interface Measure {
  id: string;
  index: number;
  /** The original started a new staff line here (v4). */
  newSystem?: true;
  events: ScoreEvent[];
}

export interface Part {
  id: string;
  name: string;
  /** v3 (Phase 7 decision 6). Absent means the piano; v1/v2 documents get "piano" when read. */
  instrument?: InstrumentId;
  clef: Clef;
  keySignature: KeySignature;
  timeSignature: TimeSignature;
  measures: Measure[];
  ties: TieLink[];
  /** v4. Absent means none. */
  slurs?: SlurLink[];
  /** v4. "single": one staff although the instrument's convention is a grand staff. */
  staffLayout?: "single";
}

export interface Score {
  id: string;
  schemaVersion: number;
  title: string;
  tempoBpm: number;
  parts: Part[];
  createdAt: string;
  updatedAt: string;
}
