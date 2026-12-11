import type { NotationFragment } from "@/domain/score";

export const MEASURES_PER_ROW = 4;
export const MEASURE_WIDTH = 220;
/** Room one glyph needs: notehead, flag or beam gap, and what hangs on it. */
const NOTE_WIDTH = 24;
const LABELLED_NOTE_WIDTH = 34;
const DOT_WIDTH = 6;
const ACCIDENTAL_WIDTH = 10;
const GRACE_WIDTH = 28;
const MEASURE_PADDING = 24;
/** Least room of a measure in a row that follows the original, which may hold more than MEASURES_PER_ROW. */
const MIN_ORIGINAL_MEASURE_WIDTH = 90;
/** What stands in front of the first note of a row: clef, each sharp or flat, and the time signature on row one. */
const CLEF_WIDTH = 45;
const KEY_ACCIDENTAL_WIDTH = 11;
const TIME_SIGNATURE_WIDTH = 35;

/** The smallest scale a score is shrunk to so that its original lines fit. */
export const MIN_SCALE = 0.65;

/** One staff row: its first measure and the planned width of each of its measures. */
export interface StaffRowPlan { readonly from: number; readonly widths: readonly number[] }

export interface StaffRowOptions {
  labelled: boolean;
  width?: number;
  /** Room taken from the default row by what stands left of the staves (the grand staff's brace). */
  braceWidth?: number;
  /** Sharps or flats in the key signature. */
  keyAccidentals?: number;
  /** Notes with a "누름" mark, which is as wide as a label. */
  marked?: ReadonlySet<string>;
  /** Measures that start a new line in the original (Measure.newSystem), as positions in `measures`. */
  breaks?: ReadonlySet<number>;
}

function contentWidth(fragments: readonly NotationFragment[], { labelled, marked }: StaffRowOptions): number {
  return fragments.reduce((sum, { event, duration, index }) => sum + (labelled || marked?.has(event.id) ? LABELLED_NOTE_WIDTH : NOTE_WIDTH) + duration.dots * DOT_WIDTH
    + (event.kind === "note" && event.pitch.alter !== 0 ? ACCIDENTAL_WIDTH : 0)
    + (event.kind === "note" && index === 0 ? (event.graces?.pitches ?? []).reduce((room, pitch) => room + GRACE_WIDTH + (pitch.alter !== 0 ? ACCIDENTAL_WIDTH : 0), 0) : 0), MEASURE_PADDING);
}

const sumOf = (widths: readonly number[]) => widths.reduce((sum, value) => sum + value, 0);
const rowStartWidth = (index: number, keyAccidentals: number) => CLEF_WIDTH + keyAccidentals * KEY_ACCIDENTAL_WIDTH + (index === 0 ? TIME_SIGNATURE_WIDTH : 0);

function stretch(row: StaffRowPlan, room: number): StaffRowPlan {
  const total = sumOf(row.widths);
  const widths = row.widths.map((value) => Math.floor((value * room) / total));
  widths[widths.length - 1] += room - sumOf(widths);
  return { from: row.from, widths };
}

/** Rows that follow the original's lines, or null when they do not fit even at MIN_SCALE. */
function planOriginalRows(measures: readonly (readonly NotationFragment[])[], options: StaffRowOptions, room: number): StaffRowPlan[] | null {
  const limit = room / MIN_SCALE;
  const natural = (index: number) => Math.max(MIN_ORIGINAL_MEASURE_WIDTH, contentWidth(measures[index], options));
  const starting = (index: number) => natural(index) + rowStartWidth(index, options.keyAccidentals ?? 0);
  const rows: { from: number; widths: number[] }[] = [];
  measures.forEach((_, index) => {
    if (index === 0 || options.breaks?.has(index)) rows.push({ from: index, widths: [starting(index)] });
    else rows.at(-1)!.widths.push(natural(index));
  });
  const last = rows.at(-1);
  // Measures added after the original's last line make that line long; only it wraps.
  if (last && rows.length > 1 && sumOf(last.widths) > limit) {
    rows.pop();
    const target = Math.max(room, ...rows.map((row) => sumOf(row.widths)));
    last.widths.forEach((width, offset) => {
      const row = rows.at(-1)!;
      if (offset > 0 && sumOf(row.widths) + width <= target) row.widths.push(width);
      else rows.push({ from: last.from + offset, widths: [starting(last.from + offset)] });
    });
  }
  const widest = Math.max(room, ...rows.map((row) => sumOf(row.widths)));
  if (widest > limit) return null;
  return rows.map((row, index) => (index === rows.length - 1 && sumOf(row.widths) < widest / 2 ? row : stretch(row, widest)));
}

/**
 * Splits a part into staff rows before anything is drawn. A measure is at least MEASURE_WIDTH wide and grows with its
 * glyphs; a row takes up to MEASURES_PER_ROW measures while they fit. `width` is the room for one row (default: four
 * plain measures). Every full row is stretched to that width; the last row keeps its natural width unless `width` is
 * given and it is already more than two thirds full.
 *
 * With `breaks` the rows are the lines of the original. Rows may then be wider than the room, all alike, and the caller
 * shrinks the drawing; if that would go below MIN_SCALE the breaks are ignored and the rows wrap as above.
 */
export function planStaffRows(measures: readonly (readonly NotationFragment[])[], options: StaffRowOptions): StaffRowPlan[] {
  const { width, keyAccidentals = 0, braceWidth = 0 } = options;
  const room = width ?? MEASURES_PER_ROW * MEASURE_WIDTH - braceWidth;
  // Four plain measures always share a default row, with or without a brace.
  const plain = width === undefined ? room / MEASURES_PER_ROW : MEASURE_WIDTH;
  const original = options.breaks?.size ? planOriginalRows(measures, options, room) : null;
  if (original) return original;
  const rows: { from: number; widths: number[] }[] = [];
  let used = 0;
  measures.forEach((fragments, index) => {
    const content = contentWidth(fragments, options);
    const natural = Math.max(plain, content);
    const row = rows.at(-1);
    if (row && row.widths.length < MEASURES_PER_ROW && used + natural <= room) { row.widths.push(natural); used += natural; return; }
    const first = Math.max(plain, content + rowStartWidth(index, keyAccidentals));
    rows.push({ from: index, widths: [first] });
    used = first;
  });
  return rows.map((row, index) => {
    const total = sumOf(row.widths);
    const isLast = index === rows.length - 1;
    if (total >= room || (isLast && (width === undefined || total < (room * 2) / 3))) return row;
    return stretch(row, room);
  });
}
