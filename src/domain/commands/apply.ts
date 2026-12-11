import type {
  Measure,
  Part,
  Score,
  ScoreEvent,
} from "@/domain/score/types";
import { validateScore } from "@/domain/score/validate";
import { orderedMarks } from "@/domain/score/marks";
import { isJangguPart, withEqualMeasures, withJangguLine } from "@/domain/score/janggu";
import { isInstrumentId } from "@/domain/score/instruments";
import { SUPPORTED_CLEFS } from "@/domain/score/constants";
import { transposeScore } from "@/domain/score/transpose";
import { isSupportedKeySignature } from "@/domain/music-theory";
import { measureStartTick, measureTicks } from "@/domain/score/create";
import {
  chainIdsOf,
  noteById,
  splitNoteIntoMeasures,
  withoutTiesTouching,
  NOTATABLE_DURATIONS,
} from "@/domain/score/tie";
import type { NoteSegment, SplitFailureCode } from "@/domain/score/tie";
import { cloneScoreEvent } from "@/domain/score/clipboard";
import { selectScoreRange } from "@/domain/score/selection";
import type { TieLink } from "@/domain/score/types";
import type {
  CommandErrorCode,
  CommandResult,
  EditCommand,
} from "@/domain/commands/types";

function fail(code: CommandErrorCode, message: string): CommandResult {
  return { ok: false, error: { code, message } };
}

/** A slur lives as long as both its notes: after an edit, the ones whose notes are gone or no longer in order go too. */
function withLiveSlurs(score: Score): Score {
  if (!score.parts.some((part) => part.slurs?.length)) return score;
  return { ...score, parts: score.parts.map((part) => {
    if (!part.slurs?.length) return part;
    const starts = new Map(part.measures.flatMap((measure) => measure.events).map((event) => [event.id, event.startTick]));
    const slurs = part.slurs.filter((slur) => (starts.get(slur.from) ?? Infinity) < (starts.get(slur.to) ?? -Infinity));
    return slurs.length === part.slurs.length ? part : { ...part, slurs };
  }) };
}

function finalize(edited: Score): CommandResult {
  const score = withEqualMeasures(withLiveSlurs(edited));
  const issues = validateScore(score);
  if (issues.length > 0) {
    return fail(
      "INVALID_SCORE",
      issues.map((issue) => `${issue.code}: ${issue.message}`).join(" "),
    );
  }
  return { ok: true, score };
}

function hasEventId(score: Score, id: string): boolean {
  return score.parts.some((part) =>
    part.measures.some((measure) =>
      measure.events.some((event) => event.id === id),
    ),
  );
}

function sortEvents(events: ScoreEvent[]): ScoreEvent[] {
  return [...events].sort(
    (a, b) => a.startTick - b.startTick || a.id.localeCompare(b.id),
  );
}

function partOf(score: Score, partId: string): Part | undefined {
  return score.parts.find((part) => part.id === partId);
}

function findEvent(
  part: Part,
  eventId: string,
): { measure: Measure; event: ScoreEvent } | null {
  for (const measure of part.measures) {
    const event = measure.events.find((candidate) => candidate.id === eventId);
    if (event) return { measure, event };
  }
  return null;
}

function replacePart(
  score: Score,
  partId: string,
  update: (part: Part) => Part,
): Score {
  return {
    ...score,
    parts: score.parts.map((part) => (part.id === partId ? update(part) : part)),
  };
}

interface Placement {
  measureId: string;
  event: ScoreEvent;
}

/** 배치 목록을 마디별로 모아 Part를 재구성한다(기존 이벤트는 대체된다). */
function buildPart(part: Part, placements: Placement[]): Part {
  return {
    ...part,
    measures: part.measures.map((measure) => ({
      ...measure,
      events: sortEvents(
        placements
          .filter((placement) => placement.measureId === measure.id)
          .map((placement) => placement.event),
      ),
    })),
  };
}

/** 새 이벤트를 기존 마디 내용에 추가한다(기존 이벤트 보존). */
function mergePlacements(part: Part, placements: Placement[]): Part {
  return {
    ...part,
    measures: part.measures.map((measure) => {
      const added = placements
        .filter((placement) => placement.measureId === measure.id)
        .map((placement) => placement.event);
      if (added.length === 0) return measure;
      return { ...measure, events: sortEvents([...measure.events, ...added]) };
    }),
  };
}

function flatten(part: Part): { measureId: string; event: ScoreEvent }[] {
  return part.measures
    .flatMap((measure) =>
      measure.events.map((event) => ({ measureId: measure.id, event })),
    )
    .sort(
      (a, b) =>
        a.event.startTick - b.event.startTick ||
        a.event.id.localeCompare(b.event.id),
    );
}

function mapSplitFailure(code: SplitFailureCode): {
  code: CommandErrorCode;
  message: string;
} {
  switch (code) {
    case "INVALID_DURATION":
      return { code: "INVALID_DURATION", message: "음표 길이가 올바르지 않습니다." };
    case "NOT_NOTATABLE":
      return {
        code: "NOT_NOTATABLE",
        message: "음가(점 포함)로 표기할 수 없는 길이입니다.",
      };
    case "TOO_MANY_SEGMENTS":
      return {
        code: "MEASURE_CAPACITY_EXCEEDED",
        message: "분할 세그먼트가 너무 많습니다.",
      };
    case "OUT_OF_MEASURES":
    default:
      return {
        code: "MEASURE_CAPACITY_EXCEEDED",
        message: "마디 공간이 부족합니다. 마디를 추가하거나 길이를 줄여 주세요.",
      };
  }
}

/**
 * 분할된 논리 음표 뒤의 이벤트를 순서대로 재배치한다.
 * 마디를 넘는 단일 이벤트는 만들지 않으므로, 자리가 없으면 다음 마디로 넘긴다.
 */
function arrangeFollowing(
  part: Part,
  before: Placement[],
  segments: NoteSegment[],
  after: ScoreEvent[],
): { ok: true; placements: Placement[] } | { ok: false; code: CommandErrorCode } {
  const ticksPerMeasure = measureTicks(part.timeSignature);
  const placements: Placement[] = [
    ...before,
    ...segments.map((segment) => ({
      measureId: segment.measureId,
      event: segment.event as ScoreEvent,
    })),
  ];

  const last = segments[segments.length - 1];
  let cursor = last.event.startTick + last.event.durationTicks;

  for (const event of after) {
    let placed = false;

    for (
      let measureIndex = Math.floor(cursor / ticksPerMeasure);
      measureIndex < part.measures.length;
      measureIndex += 1
    ) {
      const measureStart = measureIndex * ticksPerMeasure;
      const measureEnd = measureStart + ticksPerMeasure;
      const position = Math.max(cursor, measureStart);

      if (position + event.durationTicks <= measureEnd) {
        placements.push({
          measureId: part.measures[measureIndex].id,
          event: { ...event, startTick: position },
        });
        cursor = position + event.durationTicks;
        placed = true;
        break;
      }
    }

    if (!placed) return { ok: false, code: "MEASURE_CAPACITY_EXCEEDED" };
  }

  return { ok: true, placements };
}

function addNote(
  score: Score,
  command: Extract<EditCommand, { type: "AddNote" }>,
): CommandResult {
  const part = partOf(score, command.partId);
  if (!part) return fail("PART_NOT_FOUND", `part를 찾을 수 없습니다: ${command.partId}`);

  const measure = part.measures.find((candidate) => candidate.id === command.measureId);
  if (!measure) {
    return fail("MEASURE_NOT_FOUND", `마디를 찾을 수 없습니다: ${command.measureId}`);
  }
  if (hasEventId(score, command.note.id)) {
    return fail("DUPLICATE_ID", `이미 존재하는 이벤트 ID입니다: ${command.note.id}`);
  }

  const measureStart = measureStartTick(measure.index, part.timeSignature);
  const measureEnd = measureStart + measureTicks(part.timeSignature);
  const { startTick } = command.note;
  if (startTick < measureStart || startTick >= measureEnd) {
    return fail(
      "MEASURE_NOT_FOUND",
      `시작 위치 ${startTick}가 마디 범위(${measureStart}..${measureEnd}) 밖입니다.`,
    );
  }

  const split = splitNoteIntoMeasures(part, {
    id: command.note.id,
    pitch: command.note.pitch,
    startTick,
    durationTicks: command.note.durationTicks,
    velocity: command.note.velocity,
    provenance: command.note.provenance,
    graces: command.note.graces,
    marks: command.note.marks,
  });
  if (!split.ok) {
    const mapped = mapSplitFailure(split.code);
    return fail(mapped.code, mapped.message);
  }

  for (const segment of split.segments) {
    if (segment.event.id !== command.note.id && hasEventId(score, segment.event.id)) {
      return fail("DUPLICATE_ID", `이미 존재하는 이벤트 ID입니다: ${segment.event.id}`);
    }
  }

  const placed = mergePlacements(part, split.segments);
  const nextPart: Part = { ...placed, ties: [...part.ties, ...split.ties] };

  return finalize(replacePart(score, command.partId, () => nextPart));
}

function addEvent(
  score: Score,
  partId: string,
  measureId: string,
  event: ScoreEvent,
): CommandResult {
  const part = partOf(score, partId);
  if (!part) return fail("PART_NOT_FOUND", `part를 찾을 수 없습니다: ${partId}`);
  if (!part.measures.some((measure) => measure.id === measureId)) {
    return fail("MEASURE_NOT_FOUND", `마디를 찾을 수 없습니다: ${measureId}`);
  }
  if (hasEventId(score, event.id)) {
    return fail("DUPLICATE_ID", `이미 존재하는 이벤트 ID입니다: ${event.id}`);
  }

  if (event.kind === "rest" && !NOTATABLE_DURATIONS.some((spec) => spec.ticks === event.durationTicks)) {
    return fail("NOT_NOTATABLE", "쉼표 길이는 표기 가능한 음가여야 합니다.");
  }

  const nextPart: Part = mergePlacements(part, [{ measureId, event }]);
  return finalize(replacePart(score, partId, () => nextPart));
}

function updateRest(
  score: Score,
  command: Extract<EditCommand, { type: "UpdateRest" }>,
): CommandResult {
  const part = partOf(score, command.partId);
  if (!part) return fail("PART_NOT_FOUND", "파트를 찾을 수 없습니다.");
  const found = findEvent(part, command.restId);
  if (!found || found.event.kind !== "rest") {
    return fail("EVENT_NOT_FOUND", "쉼표를 찾을 수 없습니다.");
  }
  // 허용한 두 필드만 적용한다. ID/kind와 음표·타이 데이터는 수정하지 않는다.
  const rest = {
    ...found.event,
    startTick: command.patch.startTick ?? found.event.startTick,
    durationTicks: command.patch.durationTicks ?? found.event.durationTicks,
  };
  if (!NOTATABLE_DURATIONS.some((spec) => spec.ticks === rest.durationTicks)) {
    return fail("NOT_NOTATABLE", "쉼표 길이는 표기 가능한 음가여야 합니다.");
  }
  if (!Number.isInteger(rest.startTick) || rest.startTick < 0) {
    return fail("INVALID_SCORE", "쉼표 위치는 유효한 박 위치여야 합니다.");
  }
  const target = part.measures.find((measure) => {
    const start = measureStartTick(measure.index, part.timeSignature);
    return rest.startTick >= start && rest.startTick < start + measureTicks(part.timeSignature);
  });
  if (!target) return fail("MEASURE_NOT_FOUND", "쉼표를 놓을 마디가 없습니다.");
  const nextPart: Part = {
    ...part,
    measures: part.measures.map((measure) => ({
      ...measure,
      events: sortEvents([
        ...measure.events.filter((event) => event.id !== rest.id),
        ...(measure.id === target.id ? [rest] : []),
      ]),
    })),
  };
  // 기존 마디 경계·단선율 중첩·타이 검증을 그대로 통과해야 한다.
  return finalize(replacePart(score, part.id, () => nextPart));
}

function updateNote(
  score: Score,
  command: Extract<EditCommand, { type: "UpdateNote" }>,
): CommandResult {
  const part = partOf(score, command.partId);
  if (!part) return fail("PART_NOT_FOUND", `part를 찾을 수 없습니다: ${command.partId}`);

  const found = findEvent(part, command.noteId);
  if (!found) return fail("NOTE_NOT_FOUND", `note를 찾을 수 없습니다: ${command.noteId}`);
  if (found.event.kind !== "note") {
    return fail("NOTE_NOT_FOUND", `해당 ID는 note가 아닙니다: ${command.noteId}`);
  }

  const chain = chainIdsOf(part, command.noteId);
  const chainSet = new Set(chain);
  const { patch } = command;

  if (
    chain.length > 1 &&
    (patch.startTick !== undefined || patch.durationTicks !== undefined)
  ) {
    return fail(
      "TIE_EDIT_UNSUPPORTED",
      "타이로 연결된 음표의 위치·길이는 ResizeNote로 변경해야 합니다.",
    );
  }

  const nextPart: Part = {
    ...part,
    measures: part.measures.map((measure) => ({
      ...measure,
      events: measure.events.map((event) =>
        chainSet.has(event.id) && event.kind === "note"
          ? { ...event, ...patch }
          : event,
      ),
    })),
  };

  return finalize(replacePart(score, command.partId, () => nextPart));
}

function deleteEvent(
  score: Score,
  command: Extract<EditCommand, { type: "DeleteEvent" }>,
): CommandResult {
  const part = partOf(score, command.partId);
  if (!part) return fail("PART_NOT_FOUND", `part를 찾을 수 없습니다: ${command.partId}`);
  if (!findEvent(part, command.eventId)) {
    return fail("EVENT_NOT_FOUND", `이벤트를 찾을 수 없습니다: ${command.eventId}`);
  }

  const removed = new Set([command.eventId]);
  const nextPart: Part = {
    ...part,
    ties: withoutTiesTouching(part.ties, removed),
    measures: part.measures.map((measure) => ({
      ...measure,
      events: measure.events.filter((event) => event.id !== command.eventId),
    })),
  };

  return finalize(replacePart(score, command.partId, () => nextPart));
}

function resizeNote(
  score: Score,
  partId: string,
  noteId: string,
  durationTicks: number,
): CommandResult {
  const part = partOf(score, partId);
  if (!part) return fail("PART_NOT_FOUND", `part를 찾을 수 없습니다: ${partId}`);
  if (!Number.isInteger(durationTicks) || durationTicks <= 0) {
    return fail("INVALID_DURATION", `길이는 1 이상의 정수 tick이어야 합니다 (${durationTicks}).`);
  }

  const chain = chainIdsOf(part, noteId);
  const head = chain.length > 0 ? noteById(part, chain[0]) : undefined;
  if (!head) return fail("NOTE_NOT_FOUND", `note를 찾을 수 없습니다: ${noteId}`);

  const chainSet = new Set(chain);
  const before: Placement[] = [];
  const after: ScoreEvent[] = [];

  for (const item of flatten(part)) {
    if (chainSet.has(item.event.id)) continue;
    if (item.event.startTick < head.startTick) {
      before.push({ measureId: item.measureId, event: item.event });
    } else {
      after.push(item.event);
    }
  }

  const split = splitNoteIntoMeasures(part, {
    id: head.id,
    pitch: head.pitch,
    startTick: head.startTick,
    durationTicks,
    velocity: head.velocity,
    provenance: head.provenance,
    graces: head.graces,
    marks: head.marks,
  });
  if (!split.ok) {
    const mapped = mapSplitFailure(split.code);
    return fail(mapped.code, mapped.message);
  }

  const arranged = arrangeFollowing(part, before, split.segments, after);
  if (!arranged.ok) {
    return fail(
      arranged.code,
      "마디 공간이 부족합니다. 마디를 추가하거나 길이를 줄여 주세요.",
    );
  }

  const placed = buildPart(part, arranged.placements);
  const nextPart: Part = {
    ...placed,
    ties: [...withoutTiesTouching(part.ties, chainSet), ...split.ties],
  };

  return finalize(replacePart(score, partId, () => nextPart));
}

/**
 * Atomic cut (C-08). The range is re-validated against this exact Score, so a stale selection cannot be cut.
 * Only events inside the tie-closed range and their internal ties are removed; nothing else moves.
 */
function cutEvents(
  score: Score,
  command: Extract<EditCommand, { type: "CutEvents" }>,
): CommandResult {
  const part = partOf(score, command.partId);
  // Range selection is defined on the first part only (C-08).
  if (!part || part !== score.parts[0]) {
    return fail("PART_NOT_FOUND", `구간 잘라내기를 적용할 수 없는 part입니다: ${command.partId}`);
  }
  const selected = selectScoreRange(score, { startTick: command.startTick, endTick: command.endTick });
  if (!selected.ok) return fail("INVALID_SELECTION", selected.message);
  if (selected.selection.eventIds.length === 0) return fail("NOTHING_TO_CUT", "잘라낼 음표·쉼표가 없습니다.");

  const removed = new Set(selected.selection.eventIds);
  const nextPart: Part = {
    ...part,
    ties: withoutTiesTouching(part.ties, removed),
    measures: part.measures.map((measure) => measure.events.some((event) => removed.has(event.id))
      ? { ...measure, events: measure.events.filter((event) => !removed.has(event.id)) }
      : measure),
  };
  return finalize(replacePart(score, command.partId, () => nextPart));
}

/**
 * Atomic paste (C-08). Everything is checked against the candidate before one result is returned;
 * the input Score is never mutated and a failure applies nothing.
 */
function pasteEvents(
  score: Score,
  command: Extract<EditCommand, { type: "PasteEvents" }>,
): CommandResult {
  const original = partOf(score, command.partId);
  if (!original) return fail("PART_NOT_FOUND", `part를 찾을 수 없습니다: ${command.partId}`);
  const { clipboard, startTick } = command;
  if (clipboard.events.length === 0) return fail("NOTHING_TO_PASTE", "붙여넣을 내용이 없습니다.");
  if (!Number.isSafeInteger(startTick) || startTick < 0) {
    return fail("INVALID_DURATION", "붙여넣을 위치는 0 이상의 정수 tick이어야 합니다.");
  }
  if (!Number.isSafeInteger(clipboard.lengthTicks) || clipboard.lengthTicks <= 0) {
    return fail("INVALID_DURATION", "클립보드 길이가 올바르지 않습니다.");
  }

  const ticksPerMeasure = measureTicks(original.timeSignature);
  const endTick = startTick + clipboard.lengthTicks;
  let part = original;
  const capacity = original.measures.length * ticksPerMeasure;
  if (endTick > capacity) {
    // Only as many new measures as the paste needs, and only when the caller supplied their IDs.
    const added = (command.newMeasureIds ?? []).slice(0, Math.ceil((endTick - capacity) / ticksPerMeasure));
    if (added.length * ticksPerMeasure < endTick - capacity) {
      return fail("MEASURE_CAPACITY_EXCEEDED", "붙여넣을 마디 공간이 부족합니다. 마디를 추가한 뒤 다시 시도해 주세요.");
    }
    if (new Set(added).size !== added.length || added.some((id) => !id.trim() || original.measures.some((measure) => measure.id === id))) {
      return fail("DUPLICATE_ID", "새 마디 ID가 비었거나 이미 사용 중입니다.");
    }
    part = { ...original, measures: [...original.measures,
      ...added.map((id, offset) => ({ id, index: original.measures.length + offset, events: [] }))] };
  }
  const blocking = flatten(part).find(({ event }) =>
    event.startTick < endTick && event.startTick + event.durationTicks > startTick);
  if (blocking) {
    return fail("PASTE_TARGET_OCCUPIED",
      `붙여넣을 구간이 비어 있지 않습니다(${Math.floor(blocking.event.startTick / ticksPerMeasure) + 1}마디). 빈 구간에만 붙여넣을 수 있습니다.`);
  }

  const placements: Placement[] = [];
  const ties: TieLink[] = [];
  const chainEnds = new Map<string, { first: string; last: string }>();
  const usedIds = new Set<string>();
  const claim = (id: string): boolean => {
    if (!id.trim() || usedIds.has(id) || hasEventId(score, id)) return false;
    usedIds.add(id);
    return true;
  };

  for (const source of clipboard.events) {
    const { durationTicks } = source;
    if (!Number.isSafeInteger(source.startTick) || source.startTick < 0 ||
        !Number.isSafeInteger(durationTicks) || durationTicks <= 0 ||
        source.startTick + durationTicks > clipboard.lengthTicks) {
      return fail("INVALID_DURATION", "클립보드 이벤트의 위치·길이가 올바르지 않습니다.");
    }
    const absolute = startTick + source.startTick;
    const measure = part.measures[Math.floor(absolute / ticksPerMeasure)];
    const crosses = absolute + durationTicks > (measure.index + 1) * ticksPerMeasure;

    if (source.kind === "rest" || !crosses) {
      if (crosses) {
        return fail("NOT_NOTATABLE", "이 위치에서는 쉼표가 마디 경계를 넘습니다. 다른 박 위치에 붙여넣어 주세요.");
      }
      if (!claim(source.id)) return fail("DUPLICATE_ID", `이미 존재하는 이벤트 ID입니다: ${source.id}`);
      placements.push({ measureId: measure.id, event: cloneScoreEvent(source, { startTick: absolute }) });
      if (source.kind === "note") chainEnds.set(source.id, { first: source.id, last: source.id });
      continue;
    }

    // Only a note that now crosses a barline is re-split; every other segment keeps its exact duration.
    const split = splitNoteIntoMeasures(part, {
      id: source.id, pitch: { ...source.pitch }, startTick: absolute, durationTicks,
      velocity: source.velocity, provenance: source.provenance ? { ...source.provenance } : undefined,
      graces: source.graces, marks: source.marks,
    });
    if (!split.ok) {
      const mapped = mapSplitFailure(split.code);
      return fail(mapped.code, mapped.message);
    }
    for (const segment of split.segments) {
      if (!claim(segment.event.id)) return fail("DUPLICATE_ID", `이미 존재하는 이벤트 ID입니다: ${segment.event.id}`);
      placements.push({ measureId: segment.measureId, event: segment.event });
    }
    ties.push(...split.ties);
    chainEnds.set(source.id, { first: split.segments[0].event.id, last: split.segments[split.segments.length - 1].event.id });
  }

  for (const tie of clipboard.ties) {
    const from = chainEnds.get(tie.from);
    const to = chainEnds.get(tie.to);
    if (!from || !to) return fail("INVALID_SCORE", "클립보드의 붙임줄이 payload 안의 음표를 가리키지 않습니다.");
    ties.push({ from: from.last, to: to.first });
  }

  const slurs = (clipboard.slurs ?? []).flatMap((slur) => {
    const from = chainEnds.get(slur.from);
    const to = chainEnds.get(slur.to);
    return from && to ? [{ from: from.first, to: to.last }] : [];
  });
  const nextPart: Part = { ...mergePlacements(part, placements), ties: [...part.ties, ...ties],
    ...(slurs.length ? { slurs: [...(part.slurs ?? []), ...slurs] } : {}) };
  return finalize(replacePart(score, command.partId, () => nextPart));
}

/** Compare only the musical fields owned by transposition, not timestamps or object/key order. */
function sameTransposeContent(before: Score, after: Score): boolean {
  return before.parts.every((part, p) => {
    const next = after.parts[p];
    return (["tonic", "alter", "mode", "fifths"] as const).every((field) => part.keySignature[field] === next.keySignature[field]) &&
      part.measures.every((measure, m) => measure.events.every((event, e) => {
        if (event.kind === "rest") return true;
        const transformed = next.measures[m].events[e];
        return transformed.kind === "note" && (["midi", "step", "alter", "octave"] as const)
          .every((field) => event.pitch[field] === transformed.pitch[field]);
      }));
  });
}

export function applyEditCommand(
  score: Score,
  command: EditCommand,
): CommandResult {
  switch (command.type) {
    case "TransposeScore": {
      const transformed = transposeScore(score, command.spec);
      if (!transformed.ok) return { ok: false, error: transformed.error };
      // A zero sounding interval may still change key/spelling; empty octave shifts may change neither.
      if (sameTransposeContent(score, transformed.value.score)) return { ok: true, score };
      return finalize({ ...transformed.value.score, updatedAt: command.updatedAt });
    }

    case "SetTempo":
      return finalize({ ...score, tempoBpm: command.tempoBpm, updatedAt: command.updatedAt });

    case "SetKeySignature": {
      const part = partOf(score, command.partId);
      if (!part) return fail("PART_NOT_FOUND", "파트를 찾을 수 없습니다.");
      if (!isSupportedKeySignature(command.keySignature)) {
        return fail("INVALID_KEY_SIGNATURE", "으뜸음·장단조·조표가 일치하는 조표를 선택해 주세요.");
      }
      // 조표 변경은 조옮김이 아니다. Pitch/MIDI·음표 위치·타이 링크를 그대로 보존한다.
      return finalize({
        ...replacePart(score, part.id, (current) => ({ ...current, keySignature: { ...command.keySignature } })),
        updatedAt: command.updatedAt,
      });
    }

    case "SetTimeSignature": {
      const part = partOf(score, command.partId);
      if (!part) return fail("PART_NOT_FOUND", "파트를 찾을 수 없습니다.");
      if (score.parts.some((candidate) => candidate.ties.length > 0 || candidate.measures.some((measure) => measure.events.length > 0))) {
        return fail("TIME_SIGNATURE_REQUIRES_EMPTY_SCORE", "박자는 음표·쉼표가 없는 빈 악보에서만 변경할 수 있습니다.");
      }
      return finalize({
        ...replacePart(score, part.id, (current) => ({ ...current, timeSignature: { ...command.timeSignature } })),
        updatedAt: command.updatedAt,
      });
    }

    case "SetInstrument": {
      const part = partOf(score, command.partId);
      if (!part) return fail("PART_NOT_FOUND", "파트를 찾을 수 없습니다.");
      if (!isInstrumentId(command.instrument)) return fail("INVALID_INSTRUMENT", "지원하는 악기를 선택해 주세요.");
      return finalize({
        ...replacePart(score, part.id, (current) => ({ ...current, instrument: command.instrument })),
        updatedAt: command.updatedAt,
      });
    }

    case "SetClef": {
      const part = partOf(score, command.partId);
      if (!part) return fail("PART_NOT_FOUND", "파트를 찾을 수 없습니다.");
      if (!(SUPPORTED_CLEFS as readonly string[]).includes(command.clef)) return fail("INVALID_CLEF", "높은음자리표나 낮은음자리표를 선택해 주세요.");
      return finalize({
        ...replacePart(score, part.id, (current) => ({ ...current, clef: command.clef })),
        updatedAt: command.updatedAt,
      });
    }

    case "SetStaffLayout": {
      const part = partOf(score, command.partId);
      if (!part) return fail("PART_NOT_FOUND", "파트를 찾을 수 없습니다.");
      return finalize({
        ...replacePart(score, part.id, (current) => {
          const next: Part = { ...current, staffLayout: "single" };
          if (command.layout === "instrument") delete next.staffLayout;
          return next;
        }),
        updatedAt: command.updatedAt,
      });
    }

    case "SetJangguLine": {
      if (command.on && !score.parts.some((part) => !isJangguPart(part))) return fail("PART_NOT_FOUND", "장구 줄을 붙일 악보가 없습니다.");
      return finalize({ ...withJangguLine(score, command.on), updatedAt: command.updatedAt });
    }

    case "SetSlurFrom": {
      const part = partOf(score, command.partId);
      if (!part) return fail("PART_NOT_FOUND", "파트를 찾을 수 없습니다.");
      const chain = chainIdsOf(part, command.noteId);
      const notesById = new Map(part.measures.flatMap((measure) => measure.events).flatMap((event) => (event.kind === "note" ? [[event.id, event] as const] : [])));
      const head = notesById.get(chain[0] ?? "");
      if (!head) return fail("NOTE_NOT_FOUND", `note를 찾을 수 없습니다: ${command.noteId}`);
      const target = command.to === null ? null : notesById.get(command.to);
      if (command.to !== null && (!target || target.startTick <= head.startTick || chain.includes(target.id))) {
        return fail("INVALID_SLUR", "이음줄은 뒤에 오는 다른 음까지만 이을 수 있습니다.");
      }
      const others = (part.slurs ?? []).filter((slur) => !chain.includes(slur.from));
      const slurs = target ? [...others, { from: head.id, to: target.id }] : others;
      return finalize(replacePart(score, part.id, (current) => ({ ...current, slurs })));
    }

    case "SetMarks": {
      const part = partOf(score, command.partId);
      if (!part) return fail("PART_NOT_FOUND", "파트를 찾을 수 없습니다.");
      const head = chainIdsOf(part, command.noteId)[0];
      if (head === undefined) return fail("NOTE_NOT_FOUND", `note를 찾을 수 없습니다: ${command.noteId}`);
      const marks = orderedMarks(command.marks);
      return finalize(replacePart(score, part.id, (current) => ({ ...current, measures: current.measures.map((measure) => ({
        ...measure, events: measure.events.map((event) => {
          if (event.kind !== "note" || event.id !== head) return event;
          const next = { ...event, marks };
          if (marks.length === 0) delete (next as Partial<typeof next>).marks;
          return next;
        }) })) })));
    }

    case "RemoveGraces":
    case "RemoveMarks":
    case "RemoveSlurs": {
      const part = partOf(score, command.partId);
      if (!part) return fail("PART_NOT_FOUND", "파트를 찾을 수 없습니다.");
      const chain = new Set(chainIdsOf(part, command.noteId));
      if (chain.size === 0) return fail("NOTE_NOT_FOUND", `note를 찾을 수 없습니다: ${command.noteId}`);
      if (command.type === "RemoveSlurs") {
        return finalize(replacePart(score, part.id, (current) => ({ ...current,
          slurs: (current.slurs ?? []).filter((slur) => !chain.has(slur.from) && !chain.has(slur.to)) })));
      }
      return finalize(replacePart(score, part.id, (current) => ({ ...current, measures: current.measures.map((measure) => ({
        ...measure, events: measure.events.map((event) => {
          const field = command.type === "RemoveMarks" ? "marks" : "graces";
          if (event.kind !== "note" || !chain.has(event.id) || !event[field]) return event;
          const plain = { ...event };
          delete plain[field];
          return plain;
        }) })) })));
    }

    case "RenameScore": {
      const title = command.title.trim();
      if (!title) return fail("INVALID_TITLE", "제목을 입력해 주세요.");
      return finalize({ ...score, title, updatedAt: command.updatedAt });
    }

    case "AddNote":
      return addNote(score, command);

    case "InsertRest":
      return addEvent(score, command.partId, command.measureId, command.rest);

    case "UpdateRest":
      return updateRest(score, command);

    case "AddMeasure": {
      const part = partOf(score, command.partId);
      if (!part) return fail("PART_NOT_FOUND", `part를 찾을 수 없습니다: ${command.partId}`);
      if (part.measures.some((measure) => measure.id === command.measureId)) {
        return fail("DUPLICATE_ID", `이미 존재하는 마디 ID입니다: ${command.measureId}`);
      }

      const nextPart: Part = {
        ...part,
        measures: [
          ...part.measures,
          { id: command.measureId, index: part.measures.length, events: [] },
        ],
      };
      return finalize(replacePart(score, command.partId, () => nextPart));
    }

    case "PasteEvents":
      return pasteEvents(score, command);

    case "ResizeNote":
      return resizeNote(score, command.partId, command.noteId, command.durationTicks);

    case "UpdateNote":
      return updateNote(score, command);

    case "DeleteEvent":
      return deleteEvent(score, command);

    case "CutEvents":
      return cutEvents(score, command);

    default:
      return fail("INVALID_SCORE", "지원하지 않는 command 입니다.");
  }
}
