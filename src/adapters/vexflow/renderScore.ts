import type { NoteMark, Part, Pitch, Score } from "@/domain/score/types";
import { assignGrandStaves, beamGroups, isJangguPart, jangguStrokeOf, planPartNotation, usesGrandStaff } from "@/domain/score";
import type { NotationIssue } from "@/domain/score";
import type { NotatableDuration } from "@/domain/score/tie";
import { measureStartTick, measureTicks, TICKS_PER_QUARTER } from "@/domain/score";

import { formatNoteLabel, type NoteLabelMode } from "@/domain/music-theory";
import { GAYAGEUM_MARKS, PENDING_MARK } from "@/shared/gayageum-marks";
import { MEASURE_WIDTH, MEASURES_PER_ROW, MIN_SCALE, planStaffRows } from "./staffLayout";

const DURATION_ALIAS: Record<number, string> = {
  1: "w",
  2: "h",
  4: "q",
  8: "8",
  16: "16",
  32: "32",
};

const KEY_SPEC_BY_FIFTHS: Record<number, string> = {
  [-7]: "Cb",
  [-6]: "Gb",
  [-5]: "Db",
  [-4]: "Ab",
  [-3]: "Eb",
  [-2]: "Bb",
  [-1]: "F",
  0: "C",
  1: "G",
  2: "D",
  3: "A",
  4: "E",
  5: "B",
  6: "F#",
  7: "C#",
};

const ROW_HEIGHT = 130;
const LABELLED_ROW_HEIGHT = 180;
const STAVE_TOP = 40;
/** Distance from the treble stave to the bass stave of a grand staff (25현 가야금), without and with labels. */
const GRAND_BASS_OFFSET = 100;
const GRAND_LABELLED_BASS_OFFSET = 150;
/** Distance from the lowest pitched stave to the janggu line's stave, without and with labels. */
const JANGGU_GAP = 90;
const JANGGU_LABELLED_GAP = 140;
/** Every janggu stroke sits on the one line (the top line of a stave is f/5 on a treble clef). */
const JANGGU_KEY = "f/5";
const STEM_LENGTH = 35;
const JANGGU_BAR_HALF = 10;
/** Row geometry shared with the print layout (P5-06). */
export const STAFF_ROW_LAYOUT = { rowHeight: ROW_HEIGHT, labelledRowHeight: LABELLED_ROW_HEIGHT, staveTop: STAVE_TOP, measuresPerRow: MEASURES_PER_ROW } as const;

/**
 * Height of one staff row for this part and label mode. A grand-staff part adds the bass stave below the treble one
 * (`bassOffset` is the distance between them, 0 on a single staff); a score with the janggu line adds its one-line
 * stave below that (`jangguOffset` from the top stave, 0 without the line).
 */
export function staffRowGeometry(part: Part, labelMode: NoteLabelMode, janggu = false): { rowHeight: number; bassOffset: number; jangguOffset: number } {
  const labelled = labelMode !== "none";
  const bassOffset = usesGrandStaff(part) ? (labelled ? GRAND_LABELLED_BASS_OFFSET : GRAND_BASS_OFFSET) : 0;
  const gap = janggu ? (labelled ? JANGGU_LABELLED_GAP : JANGGU_GAP) : 0;
  return { rowHeight: (labelled ? LABELLED_ROW_HEIGHT : ROW_HEIGHT) + bassOffset + gap, bassOffset, jangguOffset: janggu ? bassOffset + gap : 0 };
}

function keySpecOf(part: Part): string {
  return KEY_SPEC_BY_FIFTHS[part.keySignature.fifths] ?? "C";
}

/** This accepts only a proven exact notation specification, never an arbitrary duration. */
function vexDurationOf(spec: Readonly<NotatableDuration>, isRest: boolean): string {
  return `${DURATION_ALIAS[spec.base]}${"d".repeat(spec.dots)}${isRest ? "r" : ""}`;
}

export class NotationRenderError extends Error {
  constructor(public readonly issue: NotationIssue) { super(issue.message); this.name = "NotationRenderError"; }
}
const renderRequests = new WeakMap<HTMLDivElement, number>();

/** One drawn staff row (up to MEASURES_PER_ROW measures) and what is needed to reuse it without redrawing. */
interface RowLayout {
  /** Everything that decides the row's pixels. Equal signature => the old `<g>` is still exact. */
  signature: string;
  group: SVGGElement | null;
  /** Right edge of the row, for the canvas width. */
  endX: number;
  /** True when a measure of this row used the expanded (label / split-note) spacing. */
  spaced: boolean;
  /** Cursor anchors per measure: measure start, every tickable, measure end. */
  measures: { start: number; points: { tick: number; x: number }[] }[];
}
/**
 * Row cache (H-03). Holds only the SVG and row groups that are on screen for a staff element — no history,
 * at most one entry per staff row — and dies with the element (WeakMap). While it is valid the next
 * render keeps that SVG in place and swaps only the rows whose signature changed.
 * It is dropped on any failure and ignored once its SVG left the element, so a stale row is never shown.
 */
interface StaffCache { svg: SVGSVGElement; rows: RowLayout[]; cursor: SVGElement | null }
const rowCaches = new WeakMap<HTMLDivElement, StaffCache>();
/** The cache of `element`, only while its SVG is still the element's own child. */
function liveCache(element: HTMLDivElement): StaffCache | undefined {
  const cache = rowCaches.get(element);
  return cache && cache.svg.parentNode === element ? cache : undefined;
}

/**
 * Holds the staff's height while the first drawing is still loading, so the controls below it
 * (piano keys) do not jump under a press that is already in progress. Cleared once the SVG owns the height.
 */
function reserveHeight(element: HTMLDivElement, height: number | null): void {
  if (element.style) element.style.minHeight = height === null ? "" : `${height}px`;
}

function vexKeyOf({ step, alter, octave }: Pitch): string {
  return `${step.toLowerCase()}${alter > 0 ? "#".repeat(alter) : "b".repeat(-alter)}/${octave}`;
}

/** What a slur needs to know about a drawn note. */
interface SlurNote { getStemDirection(): number; getStemExtents(): { topY: number; baseY: number } }
/** VexFlow's names for the marks: articulations, or ornaments (drawn above). */
const ARTICULATION_CODE: Partial<Record<NoteMark, string>> = { staccato: "a.", staccatissimo: "av", accent: "a>", "strong-accent": "a^", tenuto: "a-", fermata: "a@a" };
const ORNAMENT_CODE: Partial<Record<NoteMark, string>> = { trill: "tr", turn: "turn", "inverted-turn": "turnInverted", mordent: "mordent", "inverted-mordent": "mordentInverted" };
/** Drawn size of a gayageum mark in px (its 16-unit box scaled). */
const MARK_SIZE = 13;
type DrawContext = Parameters<InstanceType<typeof import("vexflow").Annotation>["renderText"]>[0];
/** One gayageum mark at (x, y) top left: an SVG path when the context is SVG, nothing on other contexts. */
function drawMarkShape(context: DrawContext, path: string, x: number, y: number, pending = false): void {
  const svg = context as unknown as { create?: (tag: string) => SVGElement; add?: (element: SVGElement) => void };
  if (!svg.create || !svg.add) return;
  const element = svg.create("path");
  const scale = MARK_SIZE / 16;
  for (const [name, value] of Object.entries({ d: path, transform: `translate(${x} ${y}) scale(${scale})`, fill: "none", stroke: "currentColor",
    "stroke-width": String(1.4 / scale), "stroke-linecap": "round", "stroke-linejoin": "round", "class": "hb-mark" })) element.setAttribute(name, value);
  svg.add(element);
  if (!pending) return;
  // A place still to choose: the question mark in a dashed ring, in the caution colour.
  element.setAttribute("stroke", "#b45309");
  element.setAttribute("class", "hb-mark hb-mark-pending");
  const ring = svg.create("circle");
  for (const [name, value] of Object.entries({ cx: String(x + MARK_SIZE / 2), cy: String(y + MARK_SIZE / 2), r: String(MARK_SIZE / 2 + 1),
    fill: "none", stroke: "#b45309", "stroke-width": "1", "stroke-dasharray": "2 2", "class": "hb-mark hb-mark-pending" })) ring.setAttribute(name, value);
  svg.add(ring);
}
const GRACE_LEFT_ROOM = 9;
const SLUR_GAP = 8;
/**
 * Slurs go below when every stem points up, otherwise above (the engraving rule), and bend far enough to clear the
 * notes between their ends. A missing end is the edge of the row.
 */
function slurShape(from: SlurNote | undefined, to: SlurNote | undefined, between: readonly SlurNote[]) {
  const all = [from, ...between, to].filter((note): note is SlurNote => note !== undefined);
  const below = all.every((note) => note.getStemDirection() > 0);
  // The outermost y of a note on the slur's side: its head, or the tip of a stem that points there.
  const edge = (note: SlurNote) => { const { topY, baseY } = note.getStemExtents(); return below ? Math.max(topY, baseY) : Math.min(topY, baseY); };
  const side = below ? 1 : -1;
  const ends = [from, to].filter((note): note is SlurNote => note !== undefined).map(edge);
  const inner = ends.length === 2 ? (ends[0] + ends[1]) / 2 : ends[0];
  const reach = Math.max(0, ...between.map((note) => (edge(note) - inner) * side));
  // A cubic curve reaches three quarters of its control points' height.
  const bend = Math.min(60, Math.max(10, (reach + 4) / 0.75));
  return { below, bend };
}

/**
 * VexFlow 5 어댑터. 렌더링 결과는 DOM에만 존재하며 canonical Score를 대체하지 않는다.
 * 타이(Part.ties)는 `StaveTie`로 그리며, 줄(행) 경계를 넘으면 부분 타이 두 개로 나눠 그린다.
 * 브라우저에서만 호출한다(동적 import로 SSR 번들 제외).
 */
export async function renderScoreInto(
  element: HTMLDivElement,
  score: Score,
  options?: {
    cursorTick?: number | null; labelMode?: NoteLabelMode; signal?: AbortSignal;
    /** Attacks drawn with a "누름" mark above the note (B-4). Display only; the caller computes it from a tuning. */
    pressedEventIds?: ReadonlySet<string>;
    /** Room for the drawing in px: rows wrap to it. Without it a row is as wide as four plain measures. */
    availableWidth?: number;
  },
): Promise<void> {
  if (options?.signal?.aborted) return;
  const request = (renderRequests.get(element) ?? 0) + 1;
  renderRequests.set(element, request);
  const playingIds = new Set(Array.from(element.querySelectorAll?.('[data-event-id][data-playing="true"]') ?? [])
    .map((note) => note.getAttribute("data-event-id")));
  // A live cache keeps the current SVG on screen until the changed rows are swapped in; otherwise start empty.
  if (!liveCache(element)) { rowCaches.delete(element); element.innerHTML = ""; }
  const part = score.parts[0];
  if (!part) { rowCaches.delete(element); element.innerHTML = ""; reserveHeight(element, null); return; }
  const plan = planPartNotation(part);
  // The janggu line (2026-12-09) is drawn under the first part, measure by measure, on its own one-line stave.
  const jangguPart = score.parts.find((candidate, index) => index > 0 && isJangguPart(candidate));
  const jangguPlan = jangguPart ? planPartNotation(jangguPart) : null;
  for (const checked of [plan, jangguPlan]) {
    if (checked && !checked.ok) {
      rowCaches.delete(element); element.innerHTML = ""; reserveHeight(element, null);
      throw new NotationRenderError(checked.issue);
    }
  }
  if (!plan.ok) return;
  const jangguMeasures = jangguPlan?.ok ? jangguPlan.measures : null;
  const rowStartX = usesGrandStaff(part) ? 30 : 10; // room for the grand staff's brace
  const breaks = new Set(part.measures.flatMap((measure, index) => (measure.newSystem && index > 0 ? [index] : [])));
  const rowPlan = planStaffRows(plan.measures, { labelled: (options?.labelMode ?? "none") !== "none",
    breaks,
    braceWidth: rowStartX - 10, keyAccidentals: Math.abs(part.keySignature.fifths), marked: options?.pressedEventIds,
    width: options?.availableWidth === undefined ? undefined : Math.max(1, Math.floor(options.availableWidth) - rowStartX - 10) });
  /** The rows are the original's lines (the plan gives them up when they would not fit). */
  const original = breaks.size > 0 && [...breaks].every((index) => rowPlan.some((row) => row.from === index));
  const rowOfMeasure = rowPlan.flatMap((row, index) => row.widths.map(() => index));
  if (!liveCache(element)) {
    reserveHeight(element, Math.max(1, rowPlan.length) * staffRowGeometry(part, options?.labelMode ?? "none", Boolean(jangguMeasures)).rowHeight + STAVE_TOP);
  }
  const vexflow = await import("vexflow");
  // VexFlow starts loading its music font on import but does not wait for it. Glyph widths measured before
  // Bravura is ready come from a fallback font, which drew stems and ledger lines away from their noteheads
  // (UAT, 2026-11-15). Browser only; a failed load still renders, as before.
  const fonts = element.ownerDocument?.fonts;
  if (fonts?.load) await fonts.load("30pt Bravura").catch(() => undefined);
  if (options?.signal?.aborted || renderRequests.get(element) !== request) return;
  try {
    const {
      Renderer,
      Stave,
      StaveNote,
      StaveTie,
      Curve,
      GraceNote,
      GraceNoteGroup,
      Articulation,
      Ornament,
      Modifier,
      Voice,
      Formatter,
      Accidental,
      GhostNote,
      Dot,
      Annotation,
      SVGContext,
      StaveConnector,
      Beam,
    } = vexflow;


    const labelMode = options?.labelMode ?? "none";
    const labelled = labelMode !== "none";
    let expandedLayout = labelled;
    const allTies = [...part.ties, ...(jangguPart?.ties ?? [])];
    const continuation = new Set(allTies.map((tie) => tie.to));
    const annotations = new Map<InstanceType<typeof StaveNote>, InstanceType<typeof Annotation>>();
    const pressed = options?.pressedEventIds;
    const pressMarks = new Map<InstanceType<typeof StaveNote>, InstanceType<typeof Annotation>>();
    // 25현 가야금: a grand staff (treble over bass) per row; each glyph goes on the staff assignGrandStaves gives it.
    const { rowHeight, bassOffset, jangguOffset } = staffRowGeometry(part, labelMode, Boolean(jangguMeasures));
    const grandStaves = bassOffset > 0 ? assignGrandStaves(plan.measures) : null;
    let rowX = rowStartX;
    let rowY = STAVE_TOP;

    const rows = Math.max(1, rowPlan.length);
    const width = (options?.availableWidth === undefined ? MEASURES_PER_ROW * MEASURE_WIDTH + 20 : rowStartX + 10);
    let canvasWidth = width;
    const height = rows * rowHeight + STAVE_TOP;

    const kept = liveCache(element);
    if (!kept) { rowCaches.delete(element); element.innerHTML = ""; }
    // With a kept SVG this renderer is only a scratch surface: changed rows are drawn here and moved over.
    const renderer = new Renderer(element, Renderer.Backends.SVG);
    renderer.resize(width, height);
    const context = renderer.getContext();
    const keySpec = keySpecOf(part);
    let cursorPoint: { x: number; y: number } | undefined;
    const cursorTick = options?.cursorTick;
    const length = measureTicks(part.timeSignature);

    const rendered = new Map<
      string,
      { first: InstanceType<typeof StaveNote>; last: InstanceType<typeof StaveNote>; row: number }
    >();
    const visualTies: { from: InstanceType<typeof StaveNote>; to: InstanceType<typeof StaveNote>; row: number }[] = [];

    // Rows are independent: a row is redrawn only when its own signature changed (H-03).
    // Without a real SVG context (unit-test doubles) every row is drawn and nothing is cached.
    const svgContext = context instanceof SVGContext ? context : null;
    const previousRows = svgContext ? kept?.rows : undefined;
    const layouts: RowLayout[] = [];
    const planned = plan.measures;
    const rowOfEvent = new Map<string, number>();
    for (const measures of [plan.measures, jangguMeasures ?? []]) {
      measures.forEach((fragments, index) => {
        for (const fragment of fragments) rowOfEvent.set(fragment.event.id, rowOfMeasure[index]);
      });
    }
    const linkSignatures = (links: readonly { from: string; to: string }[]) => {
      const signatures: string[][] = [];
      for (const link of links) {
        const fromRow = rowOfEvent.get(link.from);
        const toRow = rowOfEvent.get(link.to);
        if (fromRow === undefined || toRow === undefined) continue;
        const entry = `${link.from}>${link.to}>${fromRow === toRow ? "same" : "cross"}`;
        (signatures[fromRow] ??= []).push(entry);
        if (toRow !== fromRow) (signatures[toRow] ??= []).push(entry);
      }
      return signatures;
    };
    const tieSignatures = linkSignatures(allTies);
    const slurSignatures = linkSignatures(part.slurs ?? []);
    function signatureOf(row: number): string {
      const { from, widths } = rowPlan[row];
      return JSON.stringify([row, widths, labelMode, part.clef, bassOffset, keySpec, part.timeSignature.numerator, part.timeSignature.denominator,
        part.measures.slice(from, from + widths.length).map((measure, offset) => [measure.index, measure.events.length,
          planned[from + offset].map((fragment) => [fragment.event.id, fragment.event.kind,
            fragment.event.kind === "note" ? [vexKeyOf(fragment.event.pitch), fragment.index === 0 && fragment.event.graces
              ? [fragment.event.graces.slur, ...fragment.event.graces.pitches.map(vexKeyOf)] : 0,
              fragment.index === 0 ? fragment.event.marks ?? 0 : 0] : "", fragment.startTick, fragment.duration.base,
            fragment.duration.dots, fragment.duration.ticks, fragment.index, fragment.count,
            continuation.has(fragment.event.id) ? 1 : 0, pressed?.has(fragment.event.id) ? 1 : 0])]),
        tieSignatures[row] ?? [], slurSignatures[row] ?? [],
        jangguMeasures?.slice(from, from + widths.length).map((fragments) => fragments.map((fragment) => [fragment.event.id, fragment.event.kind,
          fragment.event.kind === "note" ? [vexKeyOf(fragment.event.pitch), fragment.index === 0 ? fragment.event.graces?.pitches.map(vexKeyOf) ?? 0 : 0] : "",
          fragment.startTick, fragment.duration.base, fragment.duration.dots, fragment.duration.ticks, fragment.index, fragment.count,
          continuation.has(fragment.event.id) ? 1 : 0])) ?? 0]);
    }
    let layout: RowLayout = { signature: "", group: null, endX: 0, spaced: false, measures: [] };
    let reused = false;

    part.measures.forEach((measure, index) => {
      const fragments = plan.measures[index];
      const spaced = labelled || fragments.some((fragment) => fragment.count > 1);
      const row = rowOfMeasure[index];
      const column = index - rowPlan[row].from;
      const plannedWidth = rowPlan[row].widths[column];
      if (column === 0) {
        rowX = rowStartX; rowY = row * rowHeight + STAVE_TOP;
        const signature = svgContext ? signatureOf(row) : "";
        const previous = previousRows?.[row];
        reused = Boolean(svgContext && previous?.group && previous.signature === signature);
        if (reused && previous) {
          layout = previous; // stays where it is in the kept SVG
        } else {
          const group: SVGGElement | null = svgContext ? svgContext.openGroup("staff-row") : null;
          group?.setAttribute("data-staff-row", String(row));
          layout = { signature, group, endX: rowX, spaced: false, measures: [] };
        }
        layouts.push(layout);
      }
      if (reused) return;
      layout.spaced ||= spaced;
      const staveX = rowX;
      const closeRow = () => {
        layout.endX = rowX;
        if (svgContext && column === rowPlan[row].widths.length - 1) svgContext.closeGroup();
      };
      const stave = new Stave(
        rowX,
        rowY,
        plannedWidth,
      );
      const bassStave = grandStaves ? new Stave(rowX, rowY + bassOffset, plannedWidth) : null;
      const jangguFragments = jangguMeasures?.[index] ?? [];
      const jangguStave = jangguMeasures ? new Stave(rowX, rowY + jangguOffset, plannedWidth, { numLines: 1 }) : null;

      if (column === 0) {
        stave.addClef(grandStaves ? "treble" : part.clef);
        stave.addKeySignature(keySpec);
        bassStave?.addClef("bass").addKeySignature(keySpec);
      }

      if (index === 0) {
        stave.addTimeSignature(
          `${part.timeSignature.numerator}/${part.timeSignature.denominator}`,
        );
        bassStave?.addTimeSignature(`${part.timeSignature.numerator}/${part.timeSignature.denominator}`);
      }

      // Every stave of the row (grand staff, janggu line) starts its notes at the same x.
      const staves = [stave, bassStave, jangguStave].filter((item): item is InstanceType<typeof Stave> => item !== null);
      if (staves.length > 1) Stave.formatBegModifiers(staves);
      for (const item of staves) item.setContext(context);
      const drawStaves = () => {
        for (const item of staves) item.draw();
        // A one-line stave's own bar line has no height: the janggu line gets a short one across its line.
        if (jangguStave) {
          const barX = jangguStave.getX() + jangguStave.getWidth();
          const lineY = jangguStave.getYForLine(0);
          context.beginPath(); context.moveTo(barX, lineY - JANGGU_BAR_HALF); context.lineTo(barX, lineY + JANGGU_BAR_HALF); context.stroke();
        }
        // The janggu line's sign at the start of the score, as the printed scores have it.
        if (jangguStave && index === 0) {
          context.save();
          context.setFont("system-ui, sans-serif", 14);
          context.fillText("◎", jangguStave.getX() + 6, jangguStave.getYForLine(0) + 5);
          context.restore();
        }
      };
      // Brace and bar lines joining the two staves of a grand staff; the system line down to the janggu line.
      const drawConnectors = () => {
        if (bassStave) {
          const types = column === 0 ? (["brace", "singleRight"] as const) : (["singleRight"] as const);
          for (const type of types) new StaveConnector(stave, bassStave).setType(type).setContext(context).draw();
        }
        const lowest = jangguStave ?? bassStave;
        if (column === 0 && lowest) new StaveConnector(stave, lowest).setType("singleLeft").setContext(context).draw();
      };
      const empty = measure.events.length === 0 && jangguFragments.length === 0;
      if (empty) drawStaves();
      const start = measureStartTick(measure.index, part.timeSignature);
      // A cached row keeps every anchor for later cursor moves; otherwise only the cursor's own measure is measured.
      const anchored = svgContext !== null ||
        (cursorTick !== null && cursorTick !== undefined && cursorTick >= start && cursorTick <= start + length);
      function recordAnchors(anchors: () => { tick: number; x: number }[] = () => []) {
        layout.measures.push({ start, points: anchored ? [{ tick: start, x: stave.getNoteStartX() }, ...anchors(),
          { tick: start + length, x: stave.getNoteEndX() }] : [] });
      }
      if (empty) { drawConnectors(); recordAnchors(); rowX += plannedWidth; closeRow(); return; }

      const events = fragments.map((fragment) => fragment.event);
      const staffOf = grandStaves?.[index];
      const graceGroups: InstanceType<typeof GraceNoteGroup>[] = [];
      const notes = fragments.map((fragment, position) => {
        const event = fragment.event;
        const clef = staffOf ? (staffOf[position] === 1 ? "treble" : "bass") : part.clef;
        let note: InstanceType<typeof StaveNote>;
        if (event.kind === "rest") {
          note = new StaveNote({ keys: [clef === "bass" ? "d/3" : "b/4"],
            duration: vexDurationOf(fragment.duration, true), clef });
        } else {
          note = new StaveNote({ keys: [vexKeyOf(event.pitch)],
            duration: vexDurationOf(fragment.duration, false), clef, autoStem: true });
          // Marks of the original: on the first glyph of the note. Fermata and ornaments above; the others by the head.
          for (const mark of fragment.index === 0 ? event.marks ?? [] : []) {
            const shape = mark === PENDING_MARK.id ? PENDING_MARK : GAYAGEUM_MARKS.find((item) => item.id === mark);
            if (shape) {
              // A gayageum mark takes a text line above the note like a label (so marks and "누름" stack, never overlap),
              // and is drawn as its own shape in place of the placeholder text.
              const holder = new Annotation("MM").setFont("system-ui, sans-serif", MARK_SIZE).setVerticalJustification(Annotation.VerticalJustify.TOP);
              holder.renderText = (context) => drawMarkShape(context, shape.path, holder.getX() + (holder.getWidth() - MARK_SIZE) / 2, holder.getY() - MARK_SIZE,
                "ring" in shape);
              note.addModifier(holder, 0);
              continue;
            }
            const ornament = ORNAMENT_CODE[mark];
            if (ornament) { note.addModifier(new Ornament(ornament), 0); continue; }
            const articulation = new Articulation(ARTICULATION_CODE[mark]!);
            if (mark !== "fermata") articulation.setPosition(note.getStemDirection() > 0 ? Modifier.Position.BELOW : Modifier.Position.ABOVE);
            note.addModifier(articulation, 0);
          }
          if (event.graces && fragment.index === 0) {
            const single = event.graces.pitches.length === 1;
            const small = event.graces.pitches.map((pitch) => new GraceNote({ keys: [vexKeyOf(pitch)], duration: single ? "8" : "16", slash: single, clef, stemDirection: 1 }));
            const group = new GraceNoteGroup(small, event.graces.slur).beamNotes();
            graceGroups.push(group);
            // VexFlow has no box for a grace group (it reports 0,0), which stretched the main note's transparent click area to
            // the corner of the score and over every other note. Grace notes bring their own click areas.
            const main = note;
            group.getBoundingBox = () => main.noteHeads[0].getBoundingBox();
            note.addModifier(group, 0);
          }
        }
        for (let dot = 0; dot < fragment.duration.dots; dot++) Dot.buildAndAttach([note], { all: true });
        const label = event.kind !== "note" || fragment.index !== 0 || continuation.has(event.id)
          ? null : formatNoteLabel(event.pitch, labelMode);
        if (label) {
          const annotation = new Annotation(label).setFont("system-ui, sans-serif", 11)
            .setVerticalJustification(Annotation.VerticalJustify.BOTTOM);
          annotation.setYShift(12);
          note.addModifier(annotation, 0);
          annotations.set(note, annotation);
        }
        // Above the note, so it never meets a label (labels sit below the staff).
        if (event.kind === "note" && fragment.index === 0 && pressed?.has(event.id)) {
          const mark = new Annotation("누름").setFont("system-ui, sans-serif", 10)
            .setVerticalJustification(Annotation.VerticalJustify.TOP);
          note.addModifier(mark, 0);
          pressMarks.set(note, mark);
        }
        return note;
      });
      // Janggu strokes: all on the line, the stroke told by the stem (both ways: a second stem drawn after the voice).
      const strokeOf = (pitch: Pitch) => jangguStrokeOf(pitch) ?? "up";
      const jangguNotes = jangguFragments.map((fragment) => {
        const event = fragment.event;
        const note = new StaveNote({ keys: [JANGGU_KEY], duration: vexDurationOf(fragment.duration, event.kind === "rest"), clef: "treble",
          stemDirection: event.kind === "note" && strokeOf(event.pitch) === "down" ? -1 : 1 });
        if (event.kind === "note" && event.graces && fragment.index === 0) {
          const single = event.graces.pitches.length === 1;
          const small = event.graces.pitches.map((pitch) => new GraceNote({ keys: [JANGGU_KEY], duration: single ? "8" : "16", slash: single, clef: "treble",
            stemDirection: strokeOf(pitch) === "down" ? -1 : 1 }));
          const group = new GraceNoteGroup(small, event.graces.slur);
          graceGroups.push(group);
          const main = note;
          group.getBoundingBox = () => main.noteHeads[0].getBoundingBox();
          note.addModifier(group, 0);
        }
        for (let dot = 0; dot < fragment.duration.dots; dot++) Dot.buildAndAttach([note], { all: true });
        return note;
      });

      // 쉼표 이동/삭제로 생긴 빈 구간도 절대 tick 위치대로 간격을 유지한다.
      // GhostNote는 렌더 전용이며 canonical Score에는 추가하지 않는다.
      function ghost(durationTicks: number) {
        const gap = new GhostNote({ duration: "q" });
        // Rational tick multiplication, rather than overriding a visible note's glyph duration.
        gap.applyTickMultiplier(durationTicks, TICKS_PER_QUARTER);
        return gap;
      }
      function timeline(items: typeof fragments, glyphs: readonly InstanceType<typeof StaveNote>[]) {
        const tickables: InstanceType<typeof StaveNote | typeof GhostNote>[] = [];
        const ticks: number[] = [];
        let cursor = start;
        const addGap = (tick: number, durationTicks: number) => { tickables.push(ghost(durationTicks)); ticks.push(tick); };
        items.forEach((fragment, position) => {
          if (fragment.startTick > cursor) addGap(cursor, fragment.startTick - cursor);
          tickables.push(glyphs[position]); ticks.push(fragment.startTick);
          cursor = fragment.startTick + fragment.duration.ticks;
          if (fragment.index > 0 && fragment.event.kind === "note") {
            visualTies.push({ from: glyphs[position - 1], to: glyphs[position], row });
          }
        });
        if (cursor < start + length) addGap(cursor, start + length - cursor);
        return { tickables, ticks };
      }
      const { tickables, ticks } = timeline(fragments, notes);
      const jangguLine = jangguStave ? timeline(jangguFragments, jangguNotes) : null;

      const voiceOf = (items: typeof tickables) => new Voice({
        numBeats: part.timeSignature.numerator,
        beatValue: part.timeSignature.denominator,
      })
        .addTickables(items)
        .setStrict(true);
      // Beams are made before formatting: a beamed note has no flag and takes its stem direction from the group.
      const beams = beamGroups(fragments, part.timeSignature, start, staffOf)
        .map((group) => new Beam(group.map((position) => notes[position]), true));
      const voice = voiceOf(tickables);
      const jangguVoice = jangguLine ? voiceOf(jangguLine.tickables) : null;
      const voices = jangguVoice ? [voice, jangguVoice] : [voice];
      Accidental.applyAccidentals([voice], keySpec);
      // VexFlow gives a grace note no room on its left and moves it left again by the main note's dot, so it touched the
      // note before: take more room here and, after formatting, put the group at the right end of it.
      for (const group of graceGroups) { group.preFormat(); group.setWidth(group.getWidth() + GRACE_LEFT_ROOM); }
      // Formatted together, a beat of the janggu line falls under the same beat of the melody.
      const formatter = new Formatter().joinVoices([voice]);
      if (jangguVoice) formatter.joinVoices([jangguVoice]);
      // Annotation-aware VexFlow spacing, expanding dense measures rather than overlapping labels.
      // The clef, key and time signature at the start of a row take room from the notes, spaced or not
      // (UAT: the last note of the first measure used to land past its bar line).
      const inset = stave.getNoteStartX() - staveX;
      // The plan is an estimate; what VexFlow says the glyphs need decides, or the last notes land past the bar line.
      const measureWidth = Math.max(plannedWidth, Math.ceil(formatter.preCalculateMinTotalWidth(voices)) + inset + 40);
      for (const item of staves) item.setWidth(measureWidth);
      // setWidth makes each stave lay itself out again, which loses the shared start: the janggu line, with no clef,
      // would start its notes under the melody's clef (60 px early in a browser). Give every stave the same start again.
      if (staves.length > 1) {
        const noteStart = Math.max(...staves.map((item) => item.getNoteStartX()));
        for (const item of staves) item.setNoteStartX(noteStart);
      }
      formatter.format(voices, Math.min(measureWidth - inset - 30, measureWidth - 40));
      for (const group of graceGroups) {
        group.setSpacingFromNextModifier(group.getSpacingFromNextModifier() + GRACE_LEFT_ROOM + group.getNote().checkTickContext().getMetrics().modRightPx);
      }
      rowX += measureWidth;
      drawStaves();
      // Grand staff: the melody stays one voice (one x per beat); each glyph is drawn on its own stave
      // (cross-staff notes). Staves are given after formatting, as for the single staff, and draw() without a
      // stave argument keeps them.
      if (staffOf && bassStave) {
        tickables.forEach((tickable) => tickable.setStave(stave));
        notes.forEach((note, position) => { if (staffOf[position] === 2) note.setStave(bassStave); });
        voice.draw(context);
      } else voice.draw(context, stave);
      if (jangguVoice && jangguStave) {
        jangguVoice.draw(context, jangguStave);
        jangguFragments.forEach((fragment, position) => {
          if (fragment.event.kind !== "note" || strokeOf(fragment.event.pitch) !== "both") return;
          const note = jangguNotes[position];
          const x = note.getNoteHeadBeginX() + 0.5;
          const y = note.getYs()[0];
          context.beginPath(); context.moveTo(x, y); context.lineTo(x, y + STEM_LENGTH); context.stroke();
        });
      }
      beams.forEach((beam) => beam.setContext(context).draw());
      // After the notes: the brace glyph's font must not leak into note metrics.
      drawConnectors();
      recordAnchors(() => tickables.map((note, index) => ({ tick: ticks[index], x: note.getAbsoluteX() })));

      const drawnEvents: (readonly [typeof events[number], InstanceType<typeof StaveNote>, typeof fragments[number]])[] = [
        ...events.map((event, position) => [event, notes[position], fragments[position]] as const),
        ...jangguFragments.map((fragment, position) => [fragment.event, jangguNotes[position], fragment] as const),
      ];
      drawnEvents.forEach(([event, note, fragment]) => {
        const noteElement = note.getSVGElement();
        noteElement?.setAttribute("data-event-id", event.id);
        // VexFlow disables pointer events on the SVG root. Enable only event glyphs
        // so StaffView can delegate real fragment clicks to the original event.
        noteElement?.setAttribute("pointer-events", "visiblePainted");
        if (playingIds.has(event.id)) noteElement?.setAttribute("data-playing", "true");
        // VexFlow draws articulations as bare glyphs; this names them for tests and assistive checks.
        if (event.kind === "note" && event.marks && fragment.index === 0) noteElement?.setAttribute("data-marks", event.marks.join(" "));
        // Where this glyph's own bar lines are, in SVG units: lets a browser test prove nothing is drawn past them.
        if (svgContext) noteElement?.setAttribute("data-bar", `${staveX} ${rowX}`);
        if (fragment.count > 1) {
          noteElement?.setAttribute("data-notation-start", String(fragment.startTick));
          noteElement?.setAttribute("data-notation-duration", String(fragment.duration.ticks));
        }
        const label = annotations.get(note)?.getSVGElement();
        if (label) {
          label.setAttribute("data-testid", "note-label");
          label.setAttribute("data-label-event-id", event.id);
          label.setAttribute("aria-label", annotations.get(note)!.getText());
          label.setAttribute("style", "pointer-events: none; user-select: none");
        }
        const mark = pressMarks.get(note)?.getSVGElement();
        if (mark) {
          mark.setAttribute("data-testid", "press-mark");
          mark.setAttribute("data-press-event-id", event.id);
          mark.setAttribute("style", "pointer-events: none; user-select: none");
        }
        const previous = rendered.get(event.id);
        rendered.set(event.id, { first: previous?.first ?? note, last: note, row });
      });
      closeRow();
    });

    for (const row of layouts) {
      canvasWidth = Math.max(canvasWidth, row.endX + 10);
      expandedLayout ||= row.spaced;
    }
    // Rows wrapped to a given width, or a measure too dense for a row, decide the canvas themselves.
    expandedLayout ||= canvasWidth > width;

    // Ties keep their original draw order, but each one lands inside the group of the row it belongs to,
    // so a reused row already carries its ties and a redrawn row gets all of them back.
    function drawTie(row: number, tie: InstanceType<typeof StaveTie> | InstanceType<typeof Curve>) {
      const group = layouts[row]?.group;
      if (!svgContext || !group) { tie.setContext(context).draw(); return; }
      const parent = svgContext.parent;
      svgContext.parent = group;
      try { tie.setContext(context).draw(); } finally { svgContext.parent = parent; }
    }
    for (const tie of visualTies) {
      drawTie(tie.row, new StaveTie({ firstNote: tie.from, lastNote: tie.to, firstIndexes: [0], lastIndexes: [0] }));
    }
    for (const tie of allTies) {
      const fromRow = rowOfEvent.get(tie.from);
      const toRow = rowOfEvent.get(tie.to);
      if (fromRow === undefined || toRow === undefined) continue;
      // An end inside a reused row is absent here: that row's group already contains its part of the tie.
      const first = rendered.get(tie.from);
      const last = rendered.get(tie.to);
      const indexes = { firstIndexes: [0], lastIndexes: [0] };

      if (fromRow === toRow) {
        if (first && last) drawTie(fromRow, new StaveTie({ firstNote: first.last, lastNote: last.first, ...indexes }));
        continue;
      }

      // 줄이 바뀌면 VexFlow는 양끝을 한 번에 그릴 수 없다 → 부분 타이로 나눠 그린다.
      if (first) drawTie(fromRow, new StaveTie({ firstNote: first.last, ...indexes }));
      if (last) drawTie(toRow, new StaveTie({ lastNote: last.first, ...indexes }));
    }
    // Slurs follow the same row rule as ties: one curve, or one half in each of the two rows.
    if (part.slurs?.length) {
      const drawn = [...rendered.entries()];
      const placeOf = new Map(drawn.map(([id], index) => [id, index]));
      const drawSlur = (row: number, fromId: string | undefined, toId: string | undefined) => {
        const first = fromId === undefined ? undefined : rendered.get(fromId)?.first;
        const last = toId === undefined ? undefined : rendered.get(toId)?.last;
        if (!first && !last) return; // that half is already in its reused row
        const left = fromId === undefined ? -1 : placeOf.get(fromId) ?? -1;
        const right = toId === undefined ? drawn.length : placeOf.get(toId) ?? drawn.length;
        const between = drawn.slice(left + 1, right).filter(([, item]) => item.row === row && !item.last.isRest()).map(([, item]) => item.last);
        const { below, bend } = slurShape(first, last, between);
        const near = (note: SlurNote | undefined) => (note && !below && note.getStemDirection() > 0 ? Curve.Position.NEAR_TOP : Curve.Position.NEAR_HEAD);
        drawTie(row, new Curve(first, last, { openingDirection: below ? "up" : "down", position: near(first ?? last), positionEnd: near(last ?? first),
          thickness: 1.5, yShift: SLUR_GAP, cps: [{ x: 0, y: bend }, { x: 0, y: bend }] }));
      };
      for (const slur of part.slurs) {
        const fromRow = rowOfEvent.get(slur.from);
        const toRow = rowOfEvent.get(slur.to);
        if (fromRow === undefined || toRow === undefined) continue;
        if (fromRow === toRow) { if (rendered.has(slur.from)) drawSlur(fromRow, slur.from, slur.to); continue; }
        drawSlur(fromRow, slur.from, undefined);
        drawSlur(toRow, undefined, slur.to);
      }
    }
    if (cursorTick !== null && cursorTick !== undefined && Number.isSafeInteger(cursorTick)) {
      layouts.forEach((row, rowIndex) => row.measures.forEach((measure, column) => {
        const isLast = rowPlan[rowIndex].from + column === part.measures.length - 1;
        if (!measure.points.length || cursorTick < measure.start || !(cursorTick < measure.start + length || (isLast && cursorTick === measure.start + length))) return;
        const right = measure.points.findIndex((point) => point.tick > cursorTick);
        const left = right < 0 ? measure.points.at(-1)! : measure.points[Math.max(0, right - 1)];
        const next = right < 0 ? left : measure.points[right];
        const ratio = next.tick === left.tick ? 0 : (cursorTick - left.tick) / (next.tick - left.tick);
        cursorPoint = { x: left.x + ratio * (next.x - left.x), y: rowIndex * rowHeight + STAVE_TOP + 10 };
      }));
    }
    // Move the redrawn rows into the kept SVG (same position), drop rows that no longer exist and the scratch SVG.
    const staffSvg = svgContext && kept && previousRows ? kept.svg : null;
    if (svgContext && kept && staffSvg) {
      kept.cursor?.remove();
      layouts.forEach((row, index) => {
        const previous = previousRows?.[index];
        if (!row.group || row === previous) return;
        if (previous?.group) previous.group.replaceWith(row.group); else staffSvg.appendChild(row.group);
      });
      previousRows?.slice(layouts.length).forEach((row) => row.group?.remove());
      svgContext.svg.remove();
    }
    let cursorLine: SVGElement | null = null;
    if (cursorPoint) {
      const svg = staffSvg ?? element.querySelector("svg");
      if (svg) {
        const line = element.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "line");
        for (const [key, value] of Object.entries({ x1: cursorPoint.x, x2: cursorPoint.x,
          y1: cursorPoint.y, y2: cursorPoint.y + 75 + Math.max(bassOffset, jangguOffset), stroke: "#2563eb", "stroke-width": 2,
          "pointer-events": "none", "data-testid": "staff-edit-cursor", "data-tick": cursorTick,
          "aria-label": "편집 커서" })) line.setAttribute(key, String(value));
        svg.appendChild(line);
        cursorLine = line;
      }
    }
    // The scratch SVG carries the size the renderer computed; the kept one takes it over.
    const syncSize = () => {
      if (!svgContext || !staffSvg) return;
      for (const attribute of Array.from(svgContext.svg.attributes)) staffSvg.setAttribute(attribute.name, attribute.value);
    };
    syncSize();
    if (expandedLayout) {
      const svg = staffSvg ?? element.querySelector?.("svg");
      const bounds = svg?.getBBox?.();
      const x = Math.min(0, (bounds?.x ?? 8) - 8);
      const y = Math.min(0, (bounds?.y ?? 8) - 8);
      const right = Math.max(canvasWidth, bounds ? bounds.x + bounds.width + 8 : canvasWidth);
      const bottom = Math.max(height, bounds ? bounds.y + bounds.height + 8 : height);
      // Original lines wider than the room: the whole drawing shrinks to it. Wrapped rows keep their size and scroll.
      const room = options?.availableWidth;
      const scale = original && room !== undefined ? Math.max(MIN_SCALE, Math.min(1, room / (right - x))) : 1;
      renderer.resize((right - x) * scale, (bottom - y) * scale);
      syncSize();
      svg?.setAttribute("viewBox", `${x} ${y} ${right - x} ${bottom - y}`);
    }
    if (svgContext) {
      rowCaches.set(element, { svg: staffSvg ?? svgContext.svg, rows: layouts, cursor: cursorLine });
    }
    reserveHeight(element, null);

  } catch (error) {
    rowCaches.delete(element);
    if (renderRequests.get(element) === request && !options?.signal?.aborted) { element.innerHTML = ""; reserveHeight(element, null); }
    throw error;
  }

}
