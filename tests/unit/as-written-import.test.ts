import { describe, expect, it } from "vitest";
import { readMusicXml, writeMusicXml } from "@/adapters/musicxml";
import { buildImportedScore } from "@/application";
import { extractMelody, joinImportedPages, type ImportedScore, type NoteEvent, type Score } from "@/domain/score";
import { parseXmlLite } from "../fixtures/xml-lite";
import { validateMusicXml } from "../fixtures/xmllint";

const note = (pitch: string, type: "quarter" | "eighth" | "grace", notations = "") => `<note>${type === "grace" ? '<grace slash="yes"/>' : ""}`
  + `<pitch><step>${pitch[0]}</step><octave>${pitch[1]}</octave></pitch>${type === "grace" ? "" : `<duration>${type === "quarter" ? 2 : 1}</duration>`}`
  + `<voice>1</voice><type>${type === "grace" ? "eighth" : type}</type><staff>1</staff>${notations ? `<notations>${notations}</notations>` : ""}</note>`;
const slur = (type: "start" | "stop", number = 1) => `<slur type="${type}" number="${number}"/>`;
const rest = '<note><rest/><duration>2</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>';
const page = (bars: string[], breaks: number[] = []) => `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>V</part-name></score-part></part-list><part id="P1">${
  bars.map((bar, index) => `<measure number="${index + 1}">${breaks.includes(index + 1) ? '<print new-system="yes"/>' : ""}${index === 0
    ? "<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>" : ""}${bar}</measure>`).join("")}</part></score-partwise>`;
function read(xml: string): ImportedScore {
  const result = readMusicXml(parseXmlLite(xml));
  if (!result.ok) throw new Error(result.message);
  return result.score;
}
const PLAIN = note("C4", "quarter").repeat(4);
const FIRST = [
  note("B3", "grace", slur("start")), note("C4", "quarter", slur("stop") + slur("start", 2)), note("D4", "quarter"),
  note("E4", "quarter", slur("stop", 2)), rest,
].join("");

function build(xml: string, options: { instrument?: "piano" | "gayageum-25"; singleStaff?: boolean } = {}): Score {
  const melody = extractMelody(joinImportedPages([read(xml)]), { asWritten: true });
  if (!melody.ok) throw new Error(melody.message);
  let id = 0;
  const built = buildImportedScore({ id: "s", createdAt: "2026-12-08T00:00:00.000Z", settings: melody.settings, clipboard: melody.clipboard,
    instrument: options.instrument ?? "piano", transpose: null, nextId: () => `m${++id}`, systemStarts: melody.systemStarts, singleStaff: options.singleStaff });
  if (!built.ok) throw new Error(built.message);
  return built.score;
}
const notes = (score: Score) => score.parts[0]!.measures.flatMap((measure) => measure.events).filter((event): event is NoteEvent => event.kind === "note");

describe("importing a score as it is written", () => {
  it("keeps grace notes on their main note and slurs between main notes; nothing is reported as dropped", () => {
    const melody = extractMelody(read(page([FIRST, PLAIN])));
    if (!melody.ok) throw new Error(melody.message);
    const [first, , third] = melody.clipboard.events as NoteEvent[];
    expect(first!.graces).toMatchObject({ slur: true, pitches: [{ step: "B", octave: 3, midi: 59 }] });
    expect(melody.clipboard.slurs).toEqual([{ from: first!.id, to: third!.id }]);
    expect(melody.notices).toEqual([]);
  });
  it("reports a grace note or slur it cannot place", () => {
    const melody = extractMelody(read(page([note("C4", "quarter", slur("start")) + note("D4", "quarter").repeat(3) + note("B3", "grace")])));
    expect(melody.ok && melody.notices.map((notice) => [notice.code, notice.count])).toEqual([["GRACE_DROPPED", 1], ["SLUR_DROPPED", 1]]);
  });
  it("as written keeps printed rests; otherwise rests stay gaps as before", () => {
    const source = read(page([FIRST, PLAIN]));
    const written = extractMelody(source, { asWritten: true });
    expect(written.ok && written.clipboard.events.filter((event) => event.kind === "rest")).toMatchObject([{ startTick: 2880, durationTicks: 960 }]);
    expect(written.ok && written.noteCount).toBe(7);
    const plain = extractMelody(source);
    expect(plain.ok && plain.clipboard.events.some((event) => event.kind === "rest")).toBe(false);
  });
  it("as written keeps tied notes at their printed lengths; otherwise they join into one", () => {
    const tied = (type: "start" | "stop", extra = "") => note("G4", "eighth", `<tied type="${type}"/>${extra}`).replace("</duration>", `</duration><tie type="${type}"/>`);
    const bar = note("E4", "eighth") + tied("start") + tied("stop", slur("start")) + note("E4", "eighth", slur("stop")) + note("C4", "quarter").repeat(2);
    const written = extractMelody(read(page([bar])), { asWritten: true });
    if (!written.ok) throw new Error(written.message);
    const ids = written.clipboard.events.map((event) => event.id);
    expect(written.clipboard.events.map((event) => event.durationTicks)).toEqual([480, 480, 480, 480, 960, 960]);
    expect(written.clipboard.ties).toEqual([{ from: ids[1], to: ids[2] }]);
    expect(written.clipboard.slurs).toEqual([{ from: ids[2], to: ids[3] }]);
    expect(written.noteCount).toBe(5);
    const joined = extractMelody(read(page([bar])));
    expect(joined.ok && joined.clipboard.events.map((event) => event.durationTicks)).toEqual([480, 960, 480, 960, 960]);
    expect(build(page([bar])).parts[0]!.ties).toHaveLength(1);
  });
  it("keeps the line breaks of the photo, moved past a removed empty measure, and one where the next page starts", () => {
    const one = read(page([PLAIN, PLAIN, "", PLAIN], [3]));
    const joined = joinImportedPages([one, read(page([PLAIN, PLAIN]))]);
    expect(joined.parts[0]!.measures.map((measure) => measure.newSystem ?? false)).toEqual([false, false, true, true, false]);
    const melody = extractMelody(joined, { asWritten: true });
    expect(melody.ok && melody.systemStarts).toEqual([2, 3]);
  });
  it("builds a score with breaks, and 25현 on one staff when asked", () => {
    const score = build(page([FIRST, PLAIN, PLAIN], [2, 3]), { instrument: "gayageum-25", singleStaff: true });
    expect(score.parts[0]!.staffLayout).toBe("single");
    expect(score.parts[0]!.measures.map((measure) => measure.newSystem ?? false)).toEqual([false, true, true]);
    expect(score.parts[0]!.measures).toHaveLength(3);
    expect(build(page([PLAIN]), { instrument: "piano", singleStaff: true }).parts[0]).not.toHaveProperty("staffLayout");
  });
  it("survives MusicXML export and import", () => {
    const score = build(page([FIRST, PLAIN, PLAIN], [2]));
    const written = writeMusicXml(score);
    if (!written.ok) throw new Error(written.issue.message);
    const xml = String(written.data);
    expect(xml).toContain('<grace slash="yes"/>');
    expect(xml).toContain('<print new-system="yes"/>');
    expect(validateMusicXml(xml)).toMatchObject({ ok: true });
    const again = build(xml);
    expect(notes(again).map((event) => [event.pitch.midi, event.startTick, event.graces])).toEqual(notes(score).map((event) => [event.pitch.midi, event.startTick, event.graces]));
    expect(again.parts[0]!.slurs).toHaveLength(1);
    expect(again.parts[0]!.measures.map((measure) => measure.newSystem)).toEqual(score.parts[0]!.measures.map((measure) => measure.newSystem));
  });
});
