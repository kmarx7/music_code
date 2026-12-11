import type { Score } from "@/domain/score/types";
import {
  MIGRATABLE_SCHEMA_VERSIONS,
  SCORE_SCHEMA_VERSION,
} from "@/domain/score/constants";
import { validateScore } from "@/domain/score/validate";

export type DeserializeErrorCode =
  | "INVALID_JSON"
  | "INVALID_SHAPE"
  | "UNSUPPORTED_SCHEMA"
  | "INVALID_SCORE";

export type DeserializeResult =
  | { ok: true; score: Score; migrated: boolean }
  | { ok: false; code: DeserializeErrorCode; message: string };

export function serializeScore(score: Score): string {
  return JSON.stringify(score);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasScoreShape(value: unknown): value is Score {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.schemaVersion === "number" &&
    typeof value.title === "string" &&
    typeof value.tempoBpm === "number" &&
    Array.isArray(value.parts) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

/** 외부 JSON은 중첩 필드까지 확인한 뒤에만 typed 도메인 검증에 전달한다. */
function hasNestedScoreShape(score: Score): boolean {
  return score.parts.every((part: unknown) => {
    if (!isRecord(part) || typeof part.id !== "string" ||
        typeof part.name !== "string" || typeof part.clef !== "string" ||
        !isRecord(part.timeSignature) || !isRecord(part.keySignature) ||
        !Array.isArray(part.measures) || !Array.isArray(part.ties) ||
        (part.instrument !== undefined && typeof part.instrument !== "string") ||
        (part.staffLayout !== undefined && part.staffLayout !== "single") ||
        (part.slurs !== undefined && !(Array.isArray(part.slurs) && part.slurs.every((slur: unknown) => isRecord(slur) &&
          typeof slur.from === "string" && typeof slur.to === "string")))) return false;
    const time = part.timeSignature;
    const key = part.keySignature;
    return typeof time.numerator === "number" && typeof time.denominator === "number" &&
      typeof key.tonic === "string" && typeof key.mode === "string" &&
      typeof key.alter === "number" && typeof key.fifths === "number" &&
      part.ties.every((tie: unknown) => isRecord(tie) &&
        typeof tie.from === "string" && typeof tie.to === "string") &&
      part.measures.every((measure: unknown) => isRecord(measure) &&
        typeof measure.id === "string" && typeof measure.index === "number" &&
        (measure.newSystem === undefined || measure.newSystem === true) &&
        Array.isArray(measure.events) && measure.events.every(hasEventShape));
  });
}

function hasPitchShape(pitch: unknown): boolean {
  return isRecord(pitch) && typeof pitch.midi === "number" && typeof pitch.step === "string" &&
    typeof pitch.alter === "number" && typeof pitch.octave === "number";
}

function hasEventShape(event: unknown): boolean {
  if (!isRecord(event) || typeof event.id !== "string" ||
      typeof event.startTick !== "number" || typeof event.durationTicks !== "number") return false;
  if (event.kind === "rest") return true;
  if (event.kind !== "note" || !isRecord(event.pitch) || typeof event.velocity !== "number") return false;
  if (!hasPitchShape(event.pitch)) return false;
  if (event.graces !== undefined && !(isRecord(event.graces) && typeof event.graces.slur === "boolean" &&
      Array.isArray(event.graces.pitches) && event.graces.pitches.every(hasPitchShape))) return false;
  if (event.marks !== undefined && !(Array.isArray(event.marks) && event.marks.every((mark) => typeof mark === "string"))) return false;
  if (event.provenance !== undefined) {
    const provenance = event.provenance;
    if (!isRecord(provenance) || typeof provenance.source !== "string" ||
        !["piano", "transcription", "import", "system"].includes(provenance.source) ||
        (provenance.confidence !== undefined &&
          (typeof provenance.confidence !== "number" || provenance.confidence < 0 || provenance.confidence > 1))) return false;
  }
  return true;
}

/**
 * v1 → v2: 각 part에 `ties: []`를 추가한다.
 * v1에는 연결 정보가 존재하지 않으므로 빈 배열이 정보 손실 없는 정확한 변환이다(ADR-009).
 * v3 → v4: 새 필드가 모두 선택이라 번호만 올린다(없음 = 꾸밈음·이음줄·원본 줄 배치 없음).
 * v2 → v3: 각 part에 `instrument: "piano"`를 넣는다. v2까지는 피아노 악보뿐이었다(Phase 7 결정 6).
 */
function migrateToCurrentVersion(
  score: Record<string, unknown>,
): Record<string, unknown> {
  const parts = Array.isArray(score.parts)
    ? score.parts.map((part) => {
        if (!isRecord(part)) return part;
        return { ...part, ties: Array.isArray(part.ties) ? part.ties : [], instrument: part.instrument ?? "piano" };
      })
    : score.parts;

  return { ...score, schemaVersion: SCORE_SCHEMA_VERSION, parts };
}

/**
 * 저장/불러오기·import 경계의 검증 진입점.
 * 구버전은 마이그레이션하고, 손상 데이터나 미지원 버전은 거부한다(원본 문자열 보존).
 */
export function deserializeScore(raw: string): DeserializeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      code: "INVALID_JSON",
      message: "JSON 파싱에 실패했습니다.",
    };
  }

  if (!hasScoreShape(parsed)) {
    return {
      ok: false,
      code: "INVALID_SHAPE",
      message: "Score 구조가 아닙니다.",
    };
  }

  const persistedVersion = parsed.schemaVersion;
  const migrated = (
    MIGRATABLE_SCHEMA_VERSIONS as readonly number[]
  ).includes(persistedVersion);
  const candidate = migrated
    ? migrateToCurrentVersion(parsed as unknown as Record<string, unknown>)
    : parsed;

  if (candidate.schemaVersion !== SCORE_SCHEMA_VERSION) {
    return {
      ok: false,
      code: "UNSUPPORTED_SCHEMA",
      message: `지원하지 않는 schemaVersion 입니다 (${persistedVersion}, 지원 ${SCORE_SCHEMA_VERSION}).`,
    };
  }

  const score = candidate as Score;
  if (!hasNestedScoreShape(score)) {
    return { ok: false, code: "INVALID_SHAPE", message: "악보의 파트·마디·음표·붙임줄 구조가 올바르지 않습니다." };
  }
  const issues = validateScore(score);
  if (issues.length > 0) {
    return {
      ok: false,
      code: "INVALID_SCORE",
      message: issues.map((issue) => issue.code).join(","),
    };
  }

  return { ok: true, score, migrated };
}
