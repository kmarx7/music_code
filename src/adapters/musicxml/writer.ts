import type { ExportPort, ExportWriteResult } from "@/application/ports";
import {
  assignGrandStaves, exportPartName, getInstrumentProfile, instrumentOf, isJangguPart, jangguStrokeOf, measureStartTick, measureTicks,
  planPartNotation, usesGrandStaff, writtenScore,
} from "@/domain/score";
import type { GrandStaffNumber, NotatableDuration, NotationFragment, NoteEvent, NoteMark, Part, Pitch, Score } from "@/domain/score";

/*
 * MusicXML 4.0 partwise writer (D-03 #5, #6): uncompressed, divisions 960 (= Score PPQ), key/time/clef in each
 * part's first measure, score tempo as <sound tempo> on the first part. Glyphs come from the same exact
 * decomposition as the editor (H-02); an event split into several glyphs and Part.ties both become <tie>/<tied>.
 * Gaps between events advance with <forward> (no invented rests). Labels and velocity are not written.
 * Implementation defaults: one voice, no <accidental> (readers derive it from <alter>), part ids P1..Pn,
 * empty measures stay empty, a measure with events is filled to its end with <forward>.
 * A 25현 가야금 part is one voice on a grand staff: <staves>2</staves>, G and F clefs, and <staff> on every note.
 * Grace notes come before their main note as <grace>: one slashed eighth, or plain 16ths, slurs as <slur>, original line breaks as <print>.
 * A transposing instrument's part (Phase 8 step 4) is written at its written pitch and key, with <transpose> in the
 * first <attributes> giving the written → sounding interval, so other programs play it at the stored sound.
 * The janggu line is a one-line percussion staff: every stroke <unpitched> on its line (E4 is the bottom line, the only
 * one), the stroke told by <stem> up, down or double.
 */

const TYPE_NAMES: Readonly<Record<NotatableDuration["base"], string>> = {
  1: "whole", 2: "half", 4: "quarter", 8: "eighth", 16: "16th", 32: "32nd",
};

export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!)
    // Control characters other than tab/newline/carriage return are not allowed in XML 1.0.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "");
}

type SlurMark = { type: "start" | "stop"; number: number };
const slurXml = (marks: readonly SlurMark[]) => marks.map(({ type, number }) => `<slur type="${type}" number="${number}"/>`).join("");
/** Number for the little slur of grace notes; slurs between main notes use 1–5. */
const GRACE_SLUR = 6;

/** Slur numbers are only names for pairs that overlap: each slur takes the lowest one free while it lasts. */
function slurMarks(part: Part): Map<string, SlurMark[]> {
  const starts = new Map(part.measures.flatMap((measure) => measure.events).map((event) => [event.id, event.startTick]));
  const marks = new Map<string, SlurMark[]>();
  const add = (id: string, mark: SlurMark) => marks.set(id, [...(marks.get(id) ?? []), mark]);
  const busyUntil: number[] = [];
  for (const slur of [...(part.slurs ?? [])].sort((a, b) => starts.get(a.from)! - starts.get(b.from)!)) {
    const start = starts.get(slur.from)!;
    let slot = busyUntil.findIndex((end) => end < start);
    if (slot < 0) slot = busyUntil.length;
    if (slot >= GRACE_SLUR - 1) continue; // MusicXML allows six levels; no real score nests this deep.
    busyUntil[slot] = starts.get(slur.to)!;
    add(slur.from, { type: "start", number: slot + 1 });
    add(slur.to, { type: "stop", number: slot + 1 });
  }
  return marks;
}

const ARTICULATIONS: Partial<Record<NoteMark, string>> = { staccato: "staccato", staccatissimo: "staccatissimo", accent: "accent", "strong-accent": "strong-accent", tenuto: "tenuto" };
const ORNAMENTS: Partial<Record<NoteMark, string>> = { trill: "trill-mark", turn: "turn", "inverted-turn": "inverted-turn", mordent: "mordent", "inverted-mordent": "inverted-mordent" };
function markXml(marks: readonly NoteMark[]): string {
  const group = (name: string, names: Partial<Record<NoteMark, string>>) => {
    const inner = marks.flatMap((mark) => (names[mark] ? [`<${names[mark]}/>`] : [])).join("");
    return inner ? `<${name}>${inner}</${name}>` : "";
  };
  const gayageum = marks.filter((mark) => mark.startsWith("gy-")).map((mark) => `<other-technical>${mark}</other-technical>`).join("");
  return group("ornaments", ORNAMENTS) + group("articulations", ARTICULATIONS) + (gayageum ? `<technical>${gayageum}</technical>` : "")
    + (marks.includes("fermata") ? "<fermata/>" : "");
}

const STEMS = { up: "up", down: "down", both: "double" } as const;
/** The janggu stroke a pitch stands for, or none on a pitched part. */
type Head = { stroke?: keyof typeof STEMS };
const headXml = (pitch: Pitch, head: Head) => (head.stroke ? "  <unpitched><display-step>E</display-step><display-octave>4</display-octave></unpitched>" : pitchXml(pitch));
const strokeOf = (pitch: Pitch, janggu: boolean): Head => (janggu ? { stroke: jangguStrokeOf(pitch) ?? "up" } : {});

function graceXml(event: NoteEvent, janggu: boolean, staff?: GrandStaffNumber): string[] {
  if (!event.graces) return [];
  const { pitches, slur } = event.graces;
  return pitches.flatMap((pitch, index) => ["<note>", pitches.length === 1 ? '  <grace slash="yes"/>' : "  <grace/>", headXml(pitch, strokeOf(pitch, janggu)), "  <voice>1</voice>",
    `  <type>${pitches.length === 1 ? "eighth" : "16th"}</type>`, ...(janggu ? [`  <stem>${STEMS[strokeOf(pitch, janggu).stroke!]}</stem>`] : []),
    ...(staff !== undefined ? [`  <staff>${staff}</staff>`] : []),
    ...(slur && index === 0 ? [`  <notations>${slurXml([{ type: "start", number: GRACE_SLUR }])}</notations>`] : []), "</note>"]);
}

const pitchXml = ({ step, alter, octave }: Pitch) =>
  `  <pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${octave}</octave></pitch>`;

function fragmentXml(fragment: NotationFragment, tiedFrom: ReadonlySet<string>, tiedTo: ReadonlySet<string>,
  slurs: ReadonlyMap<string, readonly SlurMark[]>, janggu: boolean, staff?: GrandStaffNumber): string[] {
  const { event, duration, index, count } = fragment;
  const lines = [...(event.kind === "note" && index === 0 ? graceXml(event, janggu, staff) : []), "<note>"];
  const head = event.kind === "note" ? strokeOf(event.pitch, janggu) : {};
  if (event.kind === "rest") {
    lines.push("  <rest/>");
  } else {
    lines.push(headXml(event.pitch, head));
  }
  lines.push(`  <duration>${duration.ticks}</duration>`);
  const ties: ("stop" | "start")[] = [];
  if (event.kind === "note") {
    if (index > 0 || (index === 0 && tiedTo.has(event.id))) ties.push("stop");
    if (index < count - 1 || (index === count - 1 && tiedFrom.has(event.id))) ties.push("start");
  }
  for (const type of ties) lines.push(`  <tie type="${type}"/>`);
  lines.push("  <voice>1</voice>", `  <type>${TYPE_NAMES[duration.base]}</type>`);
  for (let dot = 0; dot < duration.dots; dot++) lines.push("  <dot/>");
  if (head.stroke) lines.push(`  <stem>${STEMS[head.stroke]}</stem>`);
  if (staff !== undefined) lines.push(`  <staff>${staff}</staff>`);
  const marks = (slurs.get(event.id) ?? []).filter(({ type }) => (type === "start" ? index === 0 : index === count - 1));
  const graceStop: SlurMark[] = event.kind === "note" && event.graces?.slur && index === 0 ? [{ type: "stop", number: GRACE_SLUR }] : [];
  const notations = ties.map((type) => `<tied type="${type}"/>`).join("") + slurXml([...graceStop, ...marks])
    + (event.kind === "note" && index === 0 ? markXml(event.marks ?? []) : "");
  if (notations) lines.push(`  <notations>${notations}</notations>`);
  lines.push("</note>");
  return lines;
}

const forward = (ticks: number) => [`<forward><duration>${ticks}</duration></forward>`];

/** `<transpose>` lines for a part written `semitones`/`diatonicSteps` above its sound; none at sounding pitch. */
function transposeXml(semitones: number, diatonicSteps: number): string[] {
  if (semitones === 0 && diatonicSteps === 0) return [];
  const octaves = Math.trunc(diatonicSteps / 7);
  const octaveChange = octaves === 0 ? "" : `<octave-change>${-octaves}</octave-change>`;
  return [`  <transpose><diatonic>${-(diatonicSteps - 7 * octaves)}</diatonic><chromatic>${-(semitones - 12 * octaves)}</chromatic>${octaveChange}</transpose>`];
}

function partXml(part: Part, measures: readonly (readonly NotationFragment[])[], tempoBpm: number | undefined,
  transpose: readonly string[]): string[] {
  const tiedFrom = new Set(part.ties.map((tie) => tie.from));
  const tiedTo = new Set(part.ties.map((tie) => tie.to));
  const slurs = slurMarks(part);
  const length = measureTicks(part.timeSignature);
  const staves = usesGrandStaff(part) ? assignGrandStaves(measures) : null;
  const janggu = isJangguPart(part);
  const lines: string[] = [];
  part.measures.forEach((measure, m) => {
    lines.push(`<measure number="${m + 1}">`);
    const body: string[] = measure.newSystem && m > 0 ? ['<print new-system="yes"/>'] : [];
    if (m === 0) {
      const { fifths, mode } = part.keySignature;
      const { numerator, denominator } = part.timeSignature;
      const clef = part.clef === "bass" ? "<sign>F</sign><line>4</line>" : "<sign>G</sign><line>2</line>";
      const clefs = janggu ? ["  <clef><sign>percussion</sign></clef>", "  <staff-details><staff-lines>1</staff-lines></staff-details>"] : staves
        ? ["  <staves>2</staves>", '  <clef number="1"><sign>G</sign><line>2</line></clef>', '  <clef number="2"><sign>F</sign><line>4</line></clef>']
        : [`  <clef>${clef}</clef>`];
      body.push("<attributes>", "  <divisions>960</divisions>", `  <key><fifths>${fifths}</fifths><mode>${mode}</mode></key>`,
        `  <time><beats>${numerator}</beats><beat-type>${denominator}</beat-type></time>`, ...clefs, ...transpose, "</attributes>");
      if (tempoBpm !== undefined) {
        body.push('<direction placement="above">',
          `  <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempoBpm}</per-minute></metronome></direction-type>`,
          `  <sound tempo="${tempoBpm}"/>`, "</direction>");
      }
    }
    const start = measureStartTick(measure.index, part.timeSignature);
    let cursor = start;
    (measures[m] ?? []).forEach((fragment, position) => {
      if (fragment.startTick > cursor) body.push(...forward(fragment.startTick - cursor));
      body.push(...fragmentXml(fragment, tiedFrom, tiedTo, slurs, janggu, staves?.[m][position]));
      cursor = fragment.startTick + fragment.duration.ticks;
    });
    if ((measures[m]?.length ?? 0) > 0 && cursor < start + length) body.push(...forward(start + length - cursor));
    lines.push(...body.map((line) => `  ${line}`), "</measure>");
  });
  return lines;
}

export function writeMusicXml(stored: Readonly<Score>): ExportWriteResult {
  // Written pitch for the players; a part that cannot be spelled so stays at sounding pitch with no <transpose>.
  const { score, failedPartIds } = writtenScore(stored);
  const transposes = score.parts.map((part) => {
    if (failedPartIds.includes(part.id)) return [];
    const { semitones, diatonicSteps } = getInstrumentProfile(instrumentOf(part)).transposition;
    return transposeXml(semitones, diatonicSteps);
  });
  const plans: (readonly (readonly NotationFragment[])[])[] = [];
  for (const part of score.parts) {
    const plan = planPartNotation(part);
    if (!plan.ok) {
      const { code, message, measureNumber, eventId } = plan.issue;
      return { ok: false, issue: { code, message: `MusicXML로 내보낼 수 없습니다. ${message}`, measureNumber, eventId } };
    }
    plans.push(plan.measures);
  }
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    `  <work><work-title>${escapeXml(score.title)}</work-title></work>`,
    "  <identification><encoding><software>허밍버드</software></encoding></identification>",
    "  <part-list>",
    // Decision 9: the instrument's name in <part-name> and <score-instrument> (one instrument per part).
    ...score.parts.map((part, p) => `    <score-part id="P${p + 1}"><part-name>${escapeXml(exportPartName(part))}</part-name>`
      + `<score-instrument id="P${p + 1}-I1"><instrument-name>${escapeXml(getInstrumentProfile(instrumentOf(part)).name)}</instrument-name></score-instrument></score-part>`),
    "  </part-list>",
  ];
  score.parts.forEach((part, p) => {
    lines.push(`  <part id="P${p + 1}">`, ...partXml(part, plans[p], p === 0 ? score.tempoBpm : undefined, transposes[p]).map((line) => `    ${line}`), "  </part>");
  });
  lines.push("</score-partwise>", "");
  return { ok: true, data: lines.join("\n") };
}

export const musicXmlExport: ExportPort = {
  format: "musicxml",
  mimeType: "application/vnd.recordare.musicxml+xml",
  write: writeMusicXml,
};
