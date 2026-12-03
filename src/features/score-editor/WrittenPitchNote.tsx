"use client";

import type { Part } from "@/domain/score/types";
import { writtenPitchSummary } from "@/domain/score";

/**
 * One line under a transposing instrument's part (Phase 8 step 4): how far above the sound it is written and in which
 * key, so a player and the person who made the score agree on what the staff shows. Nothing for other instruments.
 */
export function WrittenPitchNote({ part, testId = "written-pitch-note" }: { part: Part | undefined; testId?: string }) {
  const summary = part ? writtenPitchSummary(part) : null;
  if (!summary) return null;
  if (!summary.spellable) {
    return <p role="status" data-testid={testId} style={{ margin: "6px 0 0", fontSize: 13 }}>
      {summary.instrument} · 일부 음을 기보음으로 적을 수 없어 실제 소리로 표시했습니다.</p>;
  }
  return (
    <p data-testid={testId} style={{ margin: "6px 0 0", fontSize: 13, color: "var(--hb-muted)" }}>
      {summary.instrument} · 실제 소리보다 {summary.interval} 높게 적음 · 악보 조 {summary.writtenKey} (실제 소리 {summary.soundingKey})
    </p>
  );
}
