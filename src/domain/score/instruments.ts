import { INSTRUMENT_IDS, SUPPORTED_CLEFS, type InstrumentId } from "@/domain/score/constants";
import type { Clef, Part } from "@/domain/score/types";

/* Instrument profiles (Phase 7 decision 6). Pure data: no browser, audio or UI. */

/** One open-string tuning of a zither: the sounding MIDI pitch of each string, lowest first. */
export interface InstrumentTuning {
  id: string;
  name: string;
  stringMidis: readonly number[];
  /** Key signature (fifths) this tuning is the scale of, major or its relative minor; null when it follows no key. */
  keyFifths: number | null;
}

export interface InstrumentProfile {
  id: InstrumentId;
  name: string;
  /**
   * False until the values are confirmed by a textbook or a player (B-1, `docs/INSTRUMENTS.md`). Unverified
   * profiles carry no range or tunings: researched-but-unconfirmed numbers are deliberately not shipped (decision 5).
   */
  verified: boolean;
  /** Sounding range, inclusive. `label` spells the ends as the instrument's own scores do (Eb2, not D#2). */
  range: { lowMidi: number; highMidi: number; label: string } | null;
  clefs: readonly Clef[];
  tunings: readonly InstrumentTuning[];
  /** Written on a grand staff (treble and bass together). Display and export only; the Score stays one melody. */
  grandStaff: boolean;
  /** Shown in instrument lists. False for a retired instrument that stored scores may still name (향피리). */
  listed: boolean;
  /**
   * Sounding → written pitch (Phase 8 step 4). The Score keeps sounding pitch; display, print and MusicXML add this.
   * `label` names the interval in Korean ("장2도"), null for an instrument written at sounding pitch.
   */
  transposition: InstrumentTransposition;
}

export interface InstrumentTransposition { semitones: number; diatonicSteps: number; label: string | null }

const CONCERT: InstrumentTransposition = { semitones: 0, diatonicSteps: 0, label: null };
const TREBLE_ONLY: readonly Clef[] = ["treble"];

/**
 * Western instruments (Phase 8 step 4). Written ranges from the Symphony Orchestra Library Center table "Ranges of
 * Orchestral Instruments" (orchestralibrary.com/reftables/rang.html, read 2026-11-20, `docs/INSTRUMENTS.md` §6),
 * stored here at sounding pitch; `label` keeps the written range, as these players read it, marked "(기보음)" when it differs.
 */
function western(id: InstrumentId, name: string, written: { low: number; high: number; label: string },
  transposition: InstrumentTransposition): InstrumentProfile {
  return { id, name, verified: true,
    range: { lowMidi: written.low - transposition.semitones, highMidi: written.high - transposition.semitones,
      // Ranges are read next to sounding ones (가야금); mark a written range so nobody reads it as sound.
      label: transposition.semitones === 0 ? written.label : `${written.label} (기보음)` },
    clefs: TREBLE_ONLY, tunings: [], grandStaff: false, listed: true, transposition };
}
const BB_MAJOR_SECOND: InstrumentTransposition = { semitones: 2, diatonicSteps: 1, label: "장2도" };
const SAX_WRITTEN = { low: 58, high: 91, label: "Bb3–G6" };
const CLARINET_WRITTEN = { low: 52, high: 96, label: "E3–C7" };

/**
 * 25현 가야금 Eb조 (B-1, confirmed by a player on 2026-11-15, `docs/INSTRUMENTS.md`): strings 1–25 lowest first,
 * the E-flat major scale from Eb2 to Ab5, written at sounding pitch. Ab조 lowers the three D strings to D-flat.
 */
const GAYAGEUM_25_EB: readonly number[] = [39, 41, 43, 44, 46, 48, 50, 51, 53, 55, 56, 58, 60, 62, 63, 65, 67, 68, 70, 72, 74, 75, 77, 79, 80];
const GAYAGEUM_25_AB: readonly number[] = GAYAGEUM_25_EB.map((midi) => (midi % 12 === 2 ? midi - 1 : midi));

/**
 * 12현 산조가야금 (국립국악원 국악사전 "가야금", read 2026-11-15, `docs/INSTRUMENTS.md`): open strings 1–12 lowest
 * first, sounding pitch G2 C3 D3 G3 A3 C4 D4 E4 G4 A4 C5 D5. The dictionary notes that 산조 is often written a fifth
 * above the sound and that tunings differ by player; the app writes sounding pitch (decision 9, B-5 revisits it).
 */
const GAYAGEUM_12_SANJO: readonly number[] = [43, 48, 50, 55, 57, 60, 62, 64, 67, 69, 72, 74];

const PROFILES: Record<InstrumentId, InstrumentProfile> = {
  piano: { id: "piano", name: "피아노", verified: true, range: { lowMidi: 21, highMidi: 108, label: "A0–C8" }, clefs: SUPPORTED_CLEFS, tunings: [], grandStaff: false, listed: true, transposition: CONCERT },
  // Retired 2026-11-15 (user: 향피리 대신 산조대금). Kept so a stored part that names it still opens.
  "hyang-piri": { id: "hyang-piri", name: "향피리", verified: false, range: null, clefs: SUPPORTED_CLEFS, tunings: [], grandStaff: false, listed: false, transposition: CONCERT },
  "gayageum-25": {
    id: "gayageum-25", name: "25현 가야금", verified: true, range: { lowMidi: 39, highMidi: 80, label: "Eb2–Ab5" }, clefs: SUPPORTED_CLEFS,
    tunings: [{ id: "eb", name: "Eb조", stringMidis: GAYAGEUM_25_EB, keyFifths: -3 }, { id: "ab", name: "Ab조", stringMidis: GAYAGEUM_25_AB, keyFifths: -4 }],
    // B-1 second answer: 25현 scores use the grand staff.
    grandStaff: true,
    listed: true,
    transposition: CONCERT,
  },
  "gayageum-12-sanjo": {
    id: "gayageum-12-sanjo", name: "12현 산조가야금", verified: true, range: { lowMidi: 43, highMidi: 74, label: "G2–D5" }, clefs: SUPPORTED_CLEFS,
    tunings: [{ id: "sanjo", name: "산조 조율", stringMidis: GAYAGEUM_12_SANJO, keyFifths: null }],
    grandStaff: false,
    listed: true,
    transposition: CONCERT,
  },
  /*
   * 산조대금 (user decision 2026-11-15: replaces 향피리). Waiting for a player's confirmation (user decision
   * 2026-11-16), so it is listed as "준비 중" and carries no range (decision 5). The researched candidate — 6관 본청,
   * C4–F6 (MIDI 60–89), sounding pitch, one treble staff — is recorded in `docs/INSTRUMENTS.md` §2-2 only.
   */
  "daegeum-sanjo": { id: "daegeum-sanjo", name: "산조대금", verified: false, range: null,
    clefs: SUPPORTED_CLEFS, tunings: [], grandStaff: false, listed: true, transposition: CONCERT },
  "trumpet-bb": western("trumpet-bb", "B♭ 트럼펫", { low: 54, high: 86, label: "F#3–D6" }, BB_MAJOR_SECOND),
  "clarinet-bb": western("clarinet-bb", "B♭ 클라리넷", CLARINET_WRITTEN, BB_MAJOR_SECOND),
  "sax-soprano": western("sax-soprano", "소프라노 색소폰", SAX_WRITTEN, BB_MAJOR_SECOND),
  "sax-alto": western("sax-alto", "알토 색소폰", SAX_WRITTEN, { semitones: 9, diatonicSteps: 5, label: "장6도" }),
  "sax-tenor": western("sax-tenor", "테너 색소폰", SAX_WRITTEN, { semitones: 14, diatonicSteps: 8, label: "장9도" }),
  "sax-baritone": western("sax-baritone", "바리톤 색소폰", SAX_WRITTEN, { semitones: 21, diatonicSteps: 12, label: "장6도 + 한 옥타브" }),
  "horn-f": western("horn-f", "F 호른", { low: 42, high: 84, label: "F#2–C6" }, { semitones: 7, diatonicSteps: 4, label: "완전5도" }),
  "clarinet-a": western("clarinet-a", "A 클라리넷", CLARINET_WRITTEN, { semitones: 3, diatonicSteps: 2, label: "단3도" }),
  flute: western("flute", "플루트", { low: 60, high: 98, label: "C4–D7" }, CONCERT),
  violin: western("violin", "바이올린", { low: 55, high: 105, label: "G3–A7" }, CONCERT),
  janggu: { id: "janggu", name: "장구", verified: false, range: null, clefs: ["treble"], tunings: [], grandStaff: false, listed: false, transposition: CONCERT },
};

export const DEFAULT_INSTRUMENT: InstrumentId = "piano";
/** The name every new part gets. Exports replace it with the instrument's name (B-5). */
export const DEFAULT_PART_NAME = "Melody";

export function isInstrumentId(value: unknown): value is InstrumentId {
  return typeof value === "string" && (INSTRUMENT_IDS as readonly string[]).includes(value);
}

export function getInstrumentProfile(id: InstrumentId): InstrumentProfile {
  return PROFILES[id];
}

/** Instruments shown in lists, choosable or "준비 중": confirmed ones first, each group in `INSTRUMENT_IDS` order. */
export function listedInstruments(): readonly InstrumentProfile[] {
  return INSTRUMENT_IDS.map(getInstrumentProfile).filter((profile) => profile.listed)
    .sort((a, b) => Number(b.verified) - Number(a.verified));
}

/** A part without the field (v3 written by hand, or a fixture) is for the piano. */
export function instrumentOf(part: Part): InstrumentId {
  return part.instrument ?? DEFAULT_INSTRUMENT;
}

/**
 * The part's name in exports (B-5, decision 9): the instrument's name for an unnamed part, otherwise the part's own
 * name with the instrument after it, so a name given by hand is never dropped.
 */
export function exportPartName(part: Part): string {
  const instrument = getInstrumentProfile(instrumentOf(part)).name;
  const own = part.name.trim();
  return !own || own === DEFAULT_PART_NAME ? instrument : `${own} (${instrument})`;
}

/** Whether this part is drawn and exported on a grand staff (its instrument's convention, unless the part asks for one staff). */
export function usesGrandStaff(part: Part): boolean {
  return part.staffLayout !== "single" && getInstrumentProfile(instrumentOf(part)).grandStaff;
}

/** Whether the instrument is written at a different pitch than it sounds. */
export function isTransposingInstrument(id: InstrumentId): boolean {
  const { semitones, diatonicSteps } = getInstrumentProfile(id).transposition;
  return semitones !== 0 || diatonicSteps !== 0;
}
