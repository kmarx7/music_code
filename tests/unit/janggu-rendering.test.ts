import { mockVexflowCssFont } from "../fixtures/vexflow-font";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Annotation, StaveNote, type Voice } from "vexflow";
import { renderScoreInto, staffRowGeometry } from "@/adapters/vexflow/renderScore";
import {
  createEmptyScore, createNoteEvent, isJangguPart, JANGGU_STROKE_PITCH, withJangguLine, type JangguStroke, type NoteEvent, type Score,
} from "@/domain/score";

const capture = vi.hoisted(() => ({ voices: [] as { voice: Voice; y: number; lines: number }[], connectors: [] as string[],
  segments: [] as { x1: number; y1: number; x2: number; y2: number }[] }));
vi.mock("vexflow", async (original) => {
  const v = await original<typeof import("vexflow")>();
  return { ...v,
    Renderer: class { static Backends = { SVG: 1 }; resize() {} getContext() { let from = { x: 0, y: 0 }; return { beginPath() { return this; },
      moveTo(x: number, y: number) { from = { x, y }; return this; },
      lineTo(x: number, y: number) { capture.segments.push({ x1: from.x, y1: from.y, x2: x, y2: y }); return this; }, stroke() { return this; }, fillText() { return this; }, setFont() { return this; }, save() { return this; }, restore() { return this; } }; } },
    // Like the real draw, it lays out a stave whose layout was cleared (by setWidth) before drawing nothing.
    Stave: class extends v.Stave { draw() { this.getNoteStartX(); } static formatBegModifiers(staves: InstanceType<typeof v.Stave>[]) { v.Stave.formatBegModifiers(staves); } },
    StaveConnector: class { setType(type: string) { capture.connectors.push(type); return this; } setContext() { return this; } draw() {} },
    Voice: class extends v.Voice {
      draw(_context: unknown, stave?: InstanceType<typeof v.Stave>) {
        if (stave) this.getTickables().forEach((note) => note.setStave(stave));
        capture.voices.push({ voice: this, y: stave?.getY() ?? -1, lines: stave?.getNumLines() ?? -1 });
      }
    },
    StaveTie: class { setContext() { return this; } draw() {} },
  };
});
const at = "2026-12-09T00:00:00.000Z";
const Q = 960;
beforeEach(() => {
  mockVexflowCssFont();
  capture.voices.length = 0; capture.connectors.length = 0; capture.segments.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(StaveNote.prototype, "getSVGElement").mockReturnValue(undefined);
  vi.spyOn(Annotation.prototype, "getSVGElement").mockReturnValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

const stroke = (id: string, kind: JangguStroke, startTick: number): NoteEvent => {
  const pitch = JANGGU_STROKE_PITCH[kind];
  return createNoteEvent({ id, step: pitch.step, octave: pitch.octave, startTick, durationTicks: Q });
};
/** Two 4/4 measures: the gayageum plays only in the first, the janggu in both. */
function score(): Score {
  const base = withJangguLine(createEmptyScore({ id: "j", createdAt: at, measureCount: 2, instrument: "gayageum-12-sanjo" }), true);
  const [gayageum, janggu] = base.parts;
  const notes = [0, 1, 2, 3].map((beat) => createNoteEvent({ id: `g${beat}`, step: "A", octave: 4, startTick: beat * Q, durationTicks: Q }));
  return { ...base, parts: [
    { ...gayageum, measures: gayageum.measures.map((measure, index) => (index === 0 ? { ...measure, events: notes } : measure)) },
    { ...janggu, measures: janggu.measures.map((measure, index) => ({ ...measure, events: index === 0
      ? [stroke("up", "up", 0), stroke("down", "down", Q), stroke("both", "both", 2 * Q)]
      : [stroke("later", "down", 4 * Q + Q)] })) },
  ] };
}
const glyphs = (voice: Voice) => voice.getTickables().filter((note): note is StaveNote => note instanceof StaveNote);

describe("renderScoreInto: the janggu line", () => {
  it("draws a one-line staff under each measure, its strokes on the line and at the gayageum's beats", async () => {
    const source = score();
    await renderScoreInto({ innerHTML: "" } as HTMLDivElement, source);
    const pitched = capture.voices.filter((item) => item.lines === 5);
    const janggu = capture.voices.filter((item) => item.lines === 1);
    expect(janggu).toHaveLength(2);
    const { jangguOffset } = staffRowGeometry(source.parts[0], "none", true);
    expect(janggu[0].y - pitched[0].y).toBe(jangguOffset);
    const [up, down, both] = glyphs(janggu[0].voice);
    const stave = up.getStave()!;
    for (const note of [up, down, both]) expect(note.getYs()[0]).toBe(stave.getYForLine(0));
    expect([up.getStemDirection(), down.getStemDirection()]).toEqual([1, -1]);
    // The same beat is the same x on both staves.
    const beats = glyphs(pitched[0].voice).map((note) => note.getAbsoluteX());
    expect([up, down, both].map((note) => note.getAbsoluteX())).toEqual(beats.slice(0, 3));
    // A measure the gayageum leaves empty still draws its strokes.
    expect(glyphs(janggu[1].voice)).toHaveLength(1);
    expect(capture.connectors).toContain("singleLeft");
    // Each janggu measure ends with a short bar line across the line (a one-line stave's own has no height).
    const lineY = stave.getYForLine(0);
    const bars = capture.segments.filter((segment) => segment.x1 === segment.x2 && segment.y1 < lineY && segment.y2 > lineY);
    expect(bars).toHaveLength(2);
    expect(bars[0].x1).toBe(stave.getX() + stave.getWidth());
    // The "both" stroke has its second stem going down from the head.
    expect(capture.segments.filter((segment) => segment.x1 === segment.x2 && segment.y1 === lineY && segment.y2 > lineY)).toHaveLength(1);
  });

  it("makes the row taller only when the score has the janggu line", () => {
    const part = score().parts[0];
    for (const mode of ["none", "letter"] as const) {
      const plain = staffRowGeometry(part, mode);
      const withLine = staffRowGeometry(part, mode, true);
      expect(plain.jangguOffset).toBe(0);
      expect(withLine.jangguOffset).toBeGreaterThan(0);
      expect(withLine.rowHeight).toBeGreaterThan(plain.rowHeight);
    }
    expect(score().parts.some(isJangguPart)).toBe(true);
  });
});
