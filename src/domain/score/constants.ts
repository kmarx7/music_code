/** v2: Part.ties(붙임줄 연결) 추가 — ADR-009. v3: Part.instrument 추가 — Phase 7 결정 6. v4: 꾸밈음·이음줄·줄 배치(모두 선택 필드, 2026-12-08) */
export const SCORE_SCHEMA_VERSION = 4;

/** 읽을 때 현재 버전으로 옮기는 이전 버전. */
export const MIGRATABLE_SCHEMA_VERSIONS = [1, 2, 3] as const;

export const TICKS_PER_QUARTER = 960;
/** v4: marks printed on a note, named as MusicXML names them (trill = trill-mark). Display and export only. */
export const NOTE_MARKS = ["staccato", "staccatissimo", "accent", "strong-accent", "tenuto", "fermata",
  "trill", "turn", "inverted-turn", "mordent", "inverted-mordent",
  // Gayageum marks of printed scores, named by their shape (⌣ with a stem, ⌒ with a stem, ち, ○ with a stem, ×, wave).
  "gy-cup-stem", "gy-arch-stem", "gy-chi", "gy-circle-stem", "gy-cross", "gy-wave",
  // A place where the original has a gayageum mark the recognizer could not name: the player chooses it in the editor.
  "gy-pending"] as const;

export const MIDI_MIN = 0;
export const MIDI_MAX = 127;

export const MAX_ALTER = 2;

export const SUPPORTED_CLEFS = ["treble", "bass"] as const;

/** Instruments a part can be written for (v3, Phase 7 decision 6). Profiles live in `instruments.ts`. */
/** "hyang-piri" is retired (replaced by 산조대금, 2026-11-15) but stays readable so stored v3 parts still open. */
export const INSTRUMENT_IDS = ["piano", "hyang-piri", "gayageum-25", "gayageum-12-sanjo", "daegeum-sanjo",
  // Phase 8 step 4 (2026-11-20): Western wind and string instruments, appended so stored ids never move.
  "trumpet-bb", "clarinet-bb", "sax-soprano", "sax-alto", "sax-tenor", "sax-baritone", "horn-f", "clarinet-a", "flute", "violin",
  // 2026-12-09: the janggu line under a gayageum score (never chosen as a score's instrument).
  "janggu"] as const;
export type InstrumentId = (typeof INSTRUMENT_IDS)[number];

export const SUPPORTED_MODES = ["major", "minor"] as const;

export const SUPPORTED_DENOMINATORS = [1, 2, 4, 8, 16, 32] as const;
