"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { NoteLabelMode } from "@/domain/music-theory";
import type { Score } from "@/domain/score/types";
import { measureTicks, writtenScore } from "@/domain/score";
import { NotationRenderError, renderScoreInto, STAFF_ROW_LAYOUT } from "@/adapters/vexflow/renderScore";

const NO_RANGE: readonly string[] = [];
const STAFF_PADDING = 8;
/** Room for the drawing inside the staff element; undefined while it has no size (hidden). */
const innerWidthOf = (element: HTMLElement): number | undefined => (element.clientWidth > 0 ? element.clientWidth - 2 * STAFF_PADDING : undefined);
/** Latest range selection per staff element, so an async redraw can re-apply it without a redraw of its own. */
const rangeByStaff = new WeakMap<HTMLElement, readonly string[]>();

/** DOM-only projection of the range selection onto original event glyphs; the Score is untouched. */
function markRange(root: HTMLElement, eventIds: readonly string[]): void {
  const selected = new Set(eventIds);
  root.querySelectorAll?.("[data-event-id]")?.forEach((element) => {
    if (selected.has(element.getAttribute("data-event-id") ?? "")) element.setAttribute("data-range-selected", "true");
    else element.removeAttribute("data-range-selected");
  });
}

/**
 * The score as drawn on a phone in the 다듬기 mode: whole staff rows after the last row with any event (note or
 * rest) and after the edit cursor's row are left out, so an empty second line does not push the tools down.
 * Display only — the stored Score keeps all its measures. Returns the same object when nothing is dropped.
 */
export function compactStaffScore(score: Score, cursorTick: number | null): Score {
  const part = score.parts[0];
  if (!part) return score;
  const perRow = STAFF_ROW_LAYOUT.measuresPerRow;
  let lastUsed = -1;
  part.measures.forEach((measure, index) => { if (measure.events.length > 0) lastUsed = index; });
  if (cursorTick !== null && Number.isSafeInteger(cursorTick) && cursorTick >= 0) {
    lastUsed = Math.max(lastUsed, Math.min(part.measures.length - 1, Math.floor(cursorTick / measureTicks(part.timeSignature))));
  }
  const keep = Math.min(part.measures.length, (Math.floor(Math.max(lastUsed, 0) / perRow) + 1) * perRow);
  if (keep >= part.measures.length) return score;
  return { ...score, parts: score.parts.map((candidate, index) => (index === 0 ? { ...candidate, measures: candidate.measures.slice(0, keep) } : candidate)) };
}

export function StaffView({ score: stored, cursorTick = null, labelMode = "none", onSelectEvent, rangeEventIds = NO_RANGE, pressedEventIds,
  concertPitch = false, fitWidth = false }: {
  score: Score; cursorTick?: number | null; labelMode?: NoteLabelMode; onSelectEvent?: (eventId: string) => void;
  /**
   * Draw a transposing instrument's part at its sound instead of its written pitch (Phase 8 step 4, "실제 소리로 보기").
   * A UI choice only: the stored Score is always at sounding pitch and is never changed here.
   */
  concertPitch?: boolean;
  /** Wrap the staff rows to this element's width (and again when it changes) instead of scrolling sideways. */
  fitWidth?: boolean;
  /** Attacks marked "누름" in the chosen tuning (B-4). Display only; keep the set's identity stable between renders. */
  pressedEventIds?: ReadonlySet<string>;
  /** Original event IDs of the current range selection. Changing it does not redraw the SVG. */
  rangeEventIds?: readonly string[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Players read their written pitch; event ids are kept, so selection, cursor and playback highlights still match.
  const written = useMemo(() => (concertPitch ? { score: stored, failedPartIds: [] as readonly string[] } : writtenScore(stored)), [stored, concertPitch]);
  const score = written.score;
  const drawnAs = written.score === stored ? "sounding" : "written";

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    rangeByStaff.set(element, rangeEventIds);
    markRange(element, rangeEventIds);
  }, [rangeEventIds]);

  const [availableWidth, setAvailableWidth] = useState<number | undefined>(undefined);
  useEffect(() => {
    const element = ref.current;
    if (!element || !fitWidth) return;
    const observer = new ResizeObserver(() => setAvailableWidth(innerWidthOf(element)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [fitWidth]);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const controller = new AbortController();
    renderScoreInto(element, score, { cursorTick, labelMode, pressedEventIds, signal: controller.signal,
      availableWidth: fitWidth ? availableWidth ?? innerWidthOf(element) : undefined }).then(() => {
      if (!controller.signal.aborted) markRange(element, rangeByStaff.get(element) ?? NO_RANGE);
    // Two-argument form: the failure notice must land in the same microtask turn as before.
    }, (error: unknown) => {
      if (controller.signal.aborted) return;
      // Renderer owns this DOM subtree. Never leave an old or partially drawn SVG on failure.
      const notice = element.ownerDocument.createElement("p");
      notice.setAttribute("role", "alert"); notice.setAttribute("data-testid", "notation-error");
      notice.textContent = error instanceof NotationRenderError ? `정확한 기보를 표시할 수 없습니다. ${error.message}`
        : "악보를 표시하지 못했습니다. 원본 악보·재생·저장·JSON 백업은 유지됩니다.";
      element.replaceChildren(notice);
    });
    return () => controller.abort();
  }, [score, cursorTick, labelMode, pressedEventIds, fitWidth, availableWidth]);

  return (
    <div
      ref={ref}
      data-testid="staff"
      data-pitch={drawnAs}
      // A wide score scrolls sideways; keyboard users scroll it with the arrow keys once it has focus (WCAG 2.1.1).
      role="region"
      aria-label="악보"
      tabIndex={0}
      onClick={(event) => {
        if (!onSelectEvent || !(event.target instanceof Element)) return;
        const id = event.target.closest("[data-event-id]")?.getAttribute("data-event-id");
        // The melody or the janggu line under it: both are drawn, both can be chosen.
        if (id && score.parts.some((part) => part.measures.some((measure) => measure.events.some((item) => item.id === id)))) onSelectEvent(id);
      }}
      style={{
        overflowX: "auto",
        background: "#ffffff",
        border: "1px solid #d9dee8",
        borderRadius: 8,
        padding: STAFF_PADDING,
      }}
    />
  );
}
