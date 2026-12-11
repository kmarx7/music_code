import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createEmptyScore, createNoteEvent, type Score, type ScoreEvent } from "../../src/domain/score";
import { openMode, openRefineSection } from "./editor-modes";
import { storedScore } from "./storage";

async function seed(page: Page, score: Score) {
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: "악보함", exact: true })).toBeVisible();
  await page.evaluate(async (score) => {
    const open = indexedDB.open("music-score-platform");
    const db = await new Promise<IDBDatabase>((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    try {
      const tx = db.transaction("scores", "readwrite");
      tx.objectStore("scores").put({ id: score.id, updatedAt: score.updatedAt, revision: 1, json: JSON.stringify(score) });
      await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });
    } finally { db.close(); }
  }, score);
}

/** One 4/4 measure of four quarter notes (A4) for the 12-string sanjo gayageum. */
function score(id: string): Score {
  const base = createEmptyScore({ id, title: "장구 줄", measureCount: 1, createdAt: "2026-12-09T00:00:00.000Z", instrument: "gayageum-12-sanjo" });
  const events = [0, 1, 2, 3].map((beat) => createNoteEvent({ id: `g${beat}`, step: "A", octave: 4, startTick: beat * 960, durationTicks: 960 }));
  return { ...base, parts: [{ ...base.parts[0], measures: [{ ...base.parts[0].measures[0], events }] }] };
}

const centre = (page: Page, id: string) => page.getByTestId("editor-content").getByTestId("staff").locator(`[data-event-id="${id}"] .vf-notehead`).first()
  .evaluate((element) => { const box = element.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });

test("가야금 악보 아래에 장구 줄을 붙이고, 그대로·누르기·튕기기로 장단을 적고 고친다", async ({ page }) => {
  await seed(page, score("e2e-janggu"));
  await page.goto("/editor/e2e-janggu");
  const staff = page.getByTestId("editor-content").getByTestId("staff");
  await expect(staff.locator("[data-event-id]")).toHaveCount(4);
  const before = await storedScore(page, "e2e-janggu");

  await openMode(page, "다듬기");
  await openRefineSection(page, "악보 설정");
  await page.getByLabel(/장구 줄 붙이기/).check();
  await expect.poll(async () => (await storedScore(page, "e2e-janggu"))?.parts.length).toBe(2);

  await openMode(page, "입력");
  const lines = page.getByRole("group", { name: "입력할 줄" });
  await lines.getByRole("button", { name: "장구" }).click();
  await expect(lines.getByRole("button", { name: "장구" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#piano-input")).toHaveCount(0);
  for (const name of ["장구 그대로", "장구 누르기", "장구 튕기기"]) await page.getByRole("button", { name }).click();
  await expect(staff.locator("[data-event-id]")).toHaveCount(7);
  expect((await new AxeBuilder({ page }).include("#mode-panel-input").analyze()).violations).toEqual([]);

  await expect.poll(async () => (await storedScore(page, "e2e-janggu"))?.parts[1]?.measures[0].events.length).toBe(3);
  const saved = await storedScore(page, "e2e-janggu") as Score | null;
  expect(saved?.parts[0]).toEqual(before?.parts[0]);
  const strokes: ScoreEvent[] = saved!.parts[1].measures[0].events;
  expect(strokes.map((event) => (event.kind === "note" ? `${event.pitch.step}${event.pitch.octave}@${event.startTick}` : "rest")))
    .toEqual(["C5@0", "A4@960", "B4@1920"]);

  // Under the melody, beat for beat.
  const melody = await Promise.all(["g0", "g1", "g2"].map((id) => centre(page, id)));
  const janggu = await Promise.all(strokes.map((event) => centre(page, event.id)));
  janggu.forEach((point, index) => {
    expect(point.y).toBeGreaterThan(melody[index].y + 40);
    expect(Math.abs(point.x - melody[index].x)).toBeLessThan(3);
  });
  // All three on the one line.
  expect(new Set(janggu.map((point) => Math.round(point.y))).size).toBe(1);

  // Tapping a stroke opens it; its stem can be turned the other way.
  await staff.locator(`[data-event-id="${strokes[0].id}"]`).click();
  await expect(page.getByRole("tab", { name: "다듬기", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "선택 장구 그대로" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "선택 장구 누르기" }).click();
  await expect.poll(async () => {
    const first = (await storedScore(page, "e2e-janggu"))?.parts[1].measures[0].events[0];
    return first?.kind === "note" ? `${first.pitch.step}${first.pitch.octave}` : "";
  }).toBe("A4");

  // Taking the line away asks first when strokes are on it.
  await openMode(page, "다듬기");
  await openRefineSection(page, "악보 설정");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByLabel(/장구 줄 붙이기/).uncheck();
  await expect(staff.locator("[data-event-id]")).toHaveCount(4);
  await expect.poll(async () => (await storedScore(page, "e2e-janggu"))?.parts.length).toBe(1);
});
