import { join } from "node:path";
import { expect, test, type Download } from "@playwright/test";
import { openMode } from "./editor-modes";
import { storedScore } from "./storage";
import { xpath } from "../fixtures/xmllint";

/* Phase 8 step 4 (spec 2026-11-20-transposing-instruments-design.md): the Score keeps the sound; the staff shows written pitch. */

const fixture = (name: string) => join(__dirname, "../fixtures/musicxml-import", name);
async function text(download: Promise<Download>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
type StoredNote = { kind: string; pitch?: { midi: number } };
const notesOf = (score: { parts: { measures: { events: StoredNote[] }[] }[] }) =>
  score.parts[0].measures.flatMap((measure) => measure.events).filter((event) => event.kind === "note").map((event) => event.pitch!.midi);

test("피아노 MusicXML → B♭ 트럼펫 악보: 화면·인쇄·MusicXML은 기보음, 저장·입력은 실제 소리", async ({ page }) => {
  await page.goto("/import");
  // simple-melody: G major, first note G4 (sounding).
  await page.getByLabel("악보 파일").setInputFiles(fixture("simple-melody.musicxml"));
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByLabel("목표 악기").selectOption("trumpet-bb");
  await expect(page.getByTestId("import-written-pitch")).toContainText("B♭ 트럼펫 · 실제 소리보다 장2도 높게 적음 · 악보 조 A 장조 (실제 소리 G 장조)");
  await page.getByRole("button", { name: "악보 만들기" }).click();
  await expect(page).toHaveURL(/\/editor\//);
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/").pop()!);

  const staff = page.getByTestId("staff").first();
  await expect(staff).toHaveAttribute("data-pitch", "written");
  await expect(page.getByTestId("written-pitch-note")).toContainText("악보 조 A 장조 (실제 소리 G 장조)");
  const stored = await storedScore(page, id);
  expect(stored.parts[0].instrument).toBe("trumpet-bb");
  expect(stored.parts[0].keySignature.fifths).toBe(1);
  expect(notesOf(stored)[0]).toBe(67);

  // "실제 소리로 보기" is a view choice: it redraws, never saves, and is off again after a reload.
  await page.getByLabel("실제 소리로 보기").check();
  await expect(staff).toHaveAttribute("data-pitch", "sounding");
  expect(JSON.stringify(await storedScore(page, id))).toBe(JSON.stringify(stored));
  await page.reload();
  await expect(page.getByLabel("실제 소리로 보기")).not.toBeChecked();
  await expect(page.getByTestId("staff").first()).toHaveAttribute("data-pitch", "written");

  // Keys enter at sounding pitch: MIDI 60 is stored as 60 while the staff writes it a tone higher.
  await expect(page.getByTestId("sounding-input-note")).toContainText("건반은 실제 소리입니다.");
  await page.getByRole("button", { name: "MIDI 60", exact: true }).click();
  await expect.poll(async () => notesOf(await storedScore(page, id))).toContain(60);

  // MusicXML: written pitch, written key and <transpose> for other programs.
  await openMode(page, "내보내기");
  const xml = await text((async () => {
    const wait = page.waitForEvent("download");
    await page.getByRole("button", { name: "MusicXML", exact: true }).click();
    return wait;
  })());
  expect(xpath(xml, "string(//attributes/transpose/chromatic)")).toBe("-2");
  expect(xpath(xml, "string(//attributes/key/fifths)")).toBe("3");
  expect(xpath(xml, "string((//note[pitch])[1]/pitch/step)")).toBe("A");

  // The printed page goes to the player: always written pitch.
  await page.goto(`/print/${id}`);
  await expect(page.getByTestId("print-view")).toHaveAttribute("data-state", "ready");
  await expect(page.getByTestId("print-instrument")).toContainText("B♭ 트럼펫 · 실제 소리보다 장2도 높게 적음");
  await expect(page.getByTestId("print-meta")).toContainText("A 장조");
});

test("이조악기 MusicXML(트럼펫 파트)을 올리면 실제 소리로 읽고 알린다", async ({ page }) => {
  await page.goto("/import");
  await page.getByLabel("악보 파일").setInputFiles(fixture("trumpet-transposed.musicxml"));
  await expect(page.getByTestId("import-notices")).toContainText("이조악기 파트라 실제 소리로 바꿔 읽었습니다");
  await expect(page.getByTestId("import-summary")).toContainText("C 장조");
});
