import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

/*
 * Photo/PDF score recognition (Phase 8 step 5). The recognition server is replaced with page.route, so these
 * tests check the browser side only: nothing is sent before consent, pages are joined in the chosen order,
 * failures can be retried or dropped, and cancelling stops the remaining requests.
 */

const PNG = readFileSync(join(__dirname, "../../omr/tests/fixtures/twinkle.png"));
const PAGE1 = readFileSync(join(__dirname, "../fixtures/omr/page1.musicxml"), "utf8");
const PAGE2 = readFileSync(join(__dirname, "../fixtures/omr/page2.musicxml"), "utf8");
const CONSENT = "사진을 허밍버드 인식 서버로 보내 악보를 읽습니다. 인식이 끝나면 서버에 남기지 않습니다. 권리가 있는 악보만 올려 주세요.";

const photo = (name: string) => ({ name, mimeType: "image/png", buffer: PNG });
const flow = (page: Page) => page.getByTestId("import-flow");
const step = (page: Page, name: string) => expect(flow(page)).toHaveAttribute("data-step", name);
const picker = (page: Page) => page.getByLabel("악보 사진·PDF");
const ok = (musicxml: string) => ({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, musicxml }) });

/** Serves the answers in order and records every request's URL. */
async function fakeServer(page: Page, answers: ((route: Route) => Promise<void>)[]) {
  const urls: string[] = [];
  await page.route("**/api/omr**", async (route) => {
    urls.push(route.request().url());
    const answer = answers[urls.length - 1] ?? ((r: Route) => r.fulfill(ok(PAGE2)));
    await answer(route);
  });
  return urls;
}
const reply = (musicxml: string) => (route: Route) => route.fulfill(ok(musicxml));

test("사진 2장 → 동의 → 진행 → 원본과 나란히 확인 → 만들기", async ({ page }) => {
  const urls = await fakeServer(page, [reply(PAGE1), reply(PAGE2)]);
  await page.goto("/import");
  await picker(page).setInputFiles([photo("첫쪽.png"), photo("둘째쪽.png")]);
  const thumbs = page.getByTestId("omr-selected").getByRole("listitem");
  await expect(thumbs).toHaveCount(2);
  await page.getByRole("button", { name: "둘째쪽.png 앞으로" }).click();
  await expect(thumbs.first()).toContainText("둘째쪽.png");
  await page.getByRole("button", { name: "인식하기" }).click();
  await expect(page.getByTestId("omr-consent")).toContainText(CONSENT);
  expect(urls).toHaveLength(0);
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(audit.violations.map((v) => v.id)).toEqual([]);
  await page.getByRole("button", { name: "보내고 인식하기" }).click();
  await step(page, "review");
  expect(urls).toHaveLength(2);
  expect(urls.every((url) => url.endsWith("/api/omr?kind=image"))).toBe(true);
  const photos = page.getByTestId("import-photos");
  await expect(photos.locator("img")).toHaveCount(2);
  await expect(photos.locator("img").first()).toHaveAttribute("alt", /둘째쪽\.png/);
  await expect(page.getByTestId("import-preview").locator("svg")).toHaveCount(1);
  await expect(flow(page)).toContainText("손글씨가 겹친 음은 틀릴 수 있습니다. 만든 뒤 편집기에서 고쳐 주세요.");
  await expect(page.getByTestId("import-notices")).toContainText("빈 마디 1개를 지웠습니다");
  await expect(page.getByTestId("import-summary")).toContainText("사진 악보 ");
  await expect(page.getByTestId("import-summary")).toContainText("4마디");
  const reviewAudit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(reviewAudit.violations.map((v) => v.id)).toEqual([]);
  await page.getByRole("button", { name: "다음" }).click();
  await step(page, "convert");
  await expect(page.getByLabel("제목")).toHaveValue(/^사진 악보 \d{4}-\d{2}-\d{2}$/);
  await page.getByRole("button", { name: "악보 만들기" }).click();
  await expect(page).toHaveURL(/\/editor\//);
});

test("동의를 취소하면 아무것도 보내지 않는다", async ({ page }) => {
  const urls = await fakeServer(page, []);
  await page.goto("/import");
  await picker(page).setInputFiles([photo("a.png")]);
  await page.getByRole("button", { name: "인식하기" }).click();
  await page.getByTestId("omr-consent").getByRole("button", { name: "취소" }).click();
  await expect(page.getByTestId("omr-consent")).toHaveCount(0);
  await step(page, "file");
  expect(urls).toHaveLength(0);
});

test("쪽 하나가 실패하면 그 쪽만 다시 시도하거나 빼고 계속한다", async ({ page }) => {
  const urls = await fakeServer(page, [
    reply(PAGE1),
    (route) => route.fulfill({ status: 500, contentType: "text/html", body: "<html>oops</html>" }),
    reply(PAGE2),
  ]);
  await page.goto("/import");
  await picker(page).setInputFiles([photo("a.png"), photo("b.png"), photo("c.png")]);
  await page.getByRole("button", { name: "인식하기" }).click();
  await page.getByRole("button", { name: "보내고 인식하기" }).click();
  const failed = page.getByTestId("omr-selected").getByRole("listitem").nth(1);
  await expect(failed).toContainText("인식 서버에 연결하지 못했습니다");
  await expect(failed.getByRole("button", { name: "b.png 다시 시도" })).toBeVisible();
  await expect(page.getByRole("button", { name: "읽은 쪽으로 계속" })).toBeDisabled();
  await failed.getByRole("button", { name: "b.png 빼기" }).click();
  await page.getByRole("button", { name: "읽은 쪽으로 계속" }).click();
  await step(page, "review");
  await expect(page.getByTestId("import-photos").locator("img")).toHaveCount(2);
  expect(urls).toHaveLength(3);
});

test("다시 시도하면 그 쪽만 다시 보낸다", async ({ page }) => {
  const urls = await fakeServer(page, [
    (route) => route.fulfill({ status: 504, contentType: "text/html", body: "<html>timeout</html>" }),
    reply(PAGE1),
  ]);
  await page.goto("/import");
  await picker(page).setInputFiles([photo("a.png")]);
  await page.getByRole("button", { name: "인식하기" }).click();
  await page.getByRole("button", { name: "보내고 인식하기" }).click();
  await expect(page.getByTestId("omr-selected")).toContainText("인식 시간이 너무 오래 걸렸습니다");
  await page.getByRole("button", { name: "a.png 다시 시도" }).click();
  await page.getByRole("button", { name: "읽은 쪽으로 계속" }).click();
  await step(page, "review");
  expect(urls).toHaveLength(2);
});

test("11장을 고르면 거절하고 아무것도 보내지 않는다", async ({ page }) => {
  const urls = await fakeServer(page, []);
  await page.goto("/import");
  await picker(page).setInputFiles(Array.from({ length: 11 }, (_, i) => photo(`${i + 1}.png`)));
  await expect(flow(page).getByRole("alert")).toContainText("한 번에 10쪽까지 올릴 수 있습니다");
  await expect(page.getByTestId("omr-selected").getByRole("listitem")).toHaveCount(0);
  expect(urls).toHaveLength(0);
});

test("4MB가 넘는 PDF는 보내지 않고 사진으로 나눠 올리라고 안내한다", async ({ page }) => {
  const urls = await fakeServer(page, []);
  await page.goto("/import");
  await picker(page).setInputFiles({ name: "big.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(4 * 1024 * 1024 + 1, 0x25) });
  await expect(flow(page).getByRole("alert")).toContainText("쪽을 나눠 사진으로 올려 주세요");
  expect(urls).toHaveLength(0);
});

test("PDF는 동의 뒤에 쪽 수를 묻고 쪽마다 읽는다", async ({ page }) => {
  const urls: string[] = [];
  await page.route("**/api/omr**", async (route) => {
    const url = route.request().url();
    urls.push(url);
    if (url.includes("kind=pdf-info")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, pages: 2 }) });
    return route.fulfill(ok(url.endsWith("page=0") ? PAGE1 : PAGE2));
  });
  await page.goto("/import");
  await picker(page).setInputFiles({ name: "score.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n") });
  await page.getByRole("button", { name: "인식하기" }).click();
  expect(urls).toHaveLength(0);
  await page.getByRole("button", { name: "보내고 인식하기" }).click();
  await step(page, "review");
  expect(urls.map((url) => new URL(url).search)).toEqual(["?kind=pdf-info", "?kind=pdf&page=0", "?kind=pdf&page=1"]);
  await expect(page.getByTestId("import-summary")).toContainText("4마디");
});

test("서버가 속도 제한(429)을 돌려주면 잠시 뒤 다시 시도하라고 한다", async ({ page }) => {
  await fakeServer(page, [(route) => route.fulfill({ status: 429, contentType: "text/plain", body: "Too Many Requests" })]);
  await page.goto("/import");
  await picker(page).setInputFiles([photo("a.png")]);
  await page.getByRole("button", { name: "인식하기" }).click();
  await page.getByRole("button", { name: "보내고 인식하기" }).click();
  await expect(page.getByTestId("omr-selected")).toContainText("잠시 뒤 다시 시도해 주세요");
});

test("인식 중 취소하면 남은 쪽을 보내지 않고 처음 단계로 돌아간다", async ({ page }) => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const urls = await fakeServer(page, [async (route) => { await held; await route.fulfill(ok(PAGE1)).catch(() => {}); }]);
  await page.goto("/import");
  await picker(page).setInputFiles([photo("a.png"), photo("b.png")]);
  await page.getByRole("button", { name: "인식하기" }).click();
  await page.getByRole("button", { name: "보내고 인식하기" }).click();
  await expect(flow(page)).toContainText("1/2쪽 읽는 중");
  await page.getByRole("button", { name: "인식 취소" }).click();
  release();
  await step(page, "file");
  await expect(page.getByRole("button", { name: "인식하기" })).toBeEnabled();
  await page.waitForTimeout(300);
  expect(urls).toHaveLength(1);
});

/** One 12/8 page as the recognizer writes it when no time signature is printed: "6/4", twelve eighths a bar. */
const DENSE = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Voice</part-name></score-part></part-list><part id="P1">${
  Array.from({ length: 6 }, (_, bar) => `<measure number="${bar + 1}">${bar === 0 ? "<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>6</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>" : ""}${
    // Dotted quarters in the second half keep every other quarter silent, as 12/8 does.
    "<note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration><type>eighth</type><voice>1</voice><staff>1</staff></note>".repeat(9)
  }<note><pitch><step>B</step><octave>4</octave></pitch><duration>3</duration><type>quarter</type><dot/><voice>1</voice><staff>1</staff></note></measure>`).join("")
}</part></score-partwise>`;

for (const width of [1280, 700]) {
  test(`음이 많은 악보도 화면 폭(${width}px)에 맞춰 줄을 바꾸고 음표가 마디를 넘거나 겹치지 않는다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await fakeServer(page, [reply(DENSE)]);
    await page.goto("/import");
    await picker(page).setInputFiles([photo("a.png")]);
    await page.getByRole("button", { name: "인식하기" }).click();
    await page.getByRole("button", { name: "보내고 인식하기" }).click();
    await step(page, "review");
    await expect(page.getByTestId("import-summary")).toContainText("12/8박자");
    const staff = page.getByTestId("import-preview").getByTestId("staff");
    await expect(staff.locator("[data-event-id]")).toHaveCount(60);
    await expect(staff.locator(".vf-beam")).toHaveCount(18);
    expect(await staff.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    // Noteheads of one row go left to right with room between them, across bar lines too.
    const gaps = await staff.evaluate((element) => Array.from(element.querySelectorAll("[data-staff-row]")).flatMap((row) => {
      const xs = Array.from(row.querySelectorAll("[data-event-id] .vf-notehead")).map((head) => head.getBoundingClientRect().x);
      return xs.slice(1).map((x, index) => x - xs[index]);
    }));
    expect(gaps.length).toBeGreaterThan(0);
    expect(Math.min(...gaps)).toBeGreaterThan(12);
  });
}

/** Every glyph must sit between the bar lines of its own measure: returns the ones that do not. */
async function outsideBars(staff: import("@playwright/test").Locator): Promise<string[]> {
  return staff.evaluate((element) => {
    const matrix = element.querySelector("svg")!.getScreenCTM()!;
    return Array.from(element.querySelectorAll("[data-bar]")).flatMap((note) => {
      const [left, right] = note.getAttribute("data-bar")!.split(" ").map((value) => new DOMPoint(Number(value), 0).matrixTransform(matrix).x);
      const box = note.querySelector(".vf-notehead")!.getBoundingClientRect();
      return box.left < left || box.right > right - 2 ? [`${note.getAttribute("data-event-id")}: ${Math.round(box.left - left)}..${Math.round(box.right - left)} of ${Math.round(right - left)}`] : [];
    });
  });
}

test("25현 가야금의 누름 표시와 조표가 있어도 모든 음이 자기 마디 줄 안에 있다(③ 미리보기와 편집기)", async ({ page }) => {
  await fakeServer(page, [reply(DENSE)]);
  await page.goto("/import");
  await picker(page).setInputFiles([photo("a.png")]);
  await page.getByRole("button", { name: "인식하기" }).click();
  await page.getByRole("button", { name: "보내고 인식하기" }).click();
  await step(page, "review");
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByLabel("목표 악기").selectOption({ label: "25현 가야금" });
  for (const key of ["", "E 장조", "Db 장조"] as const) {
    if (key) await page.getByLabel("목표 조").selectOption({ label: key });
    const preview = page.getByTestId("import-result").getByTestId("staff");
    await expect(preview.locator("[data-bar]")).toHaveCount(60);
    await expect.poll(() => outsideBars(preview)).toEqual([]);
  }
  // Back to the written key: its A and B are not open strings, so every note carries a press mark.
  await page.getByLabel("목표 조").selectOption("");
  await page.getByRole("button", { name: "악보 만들기" }).click();
  await expect(page).toHaveURL(/\/editor\//);
  const staff = page.getByTestId("editor-content").getByTestId("staff").first();
  await expect(staff.getByTestId("press-mark").first()).toBeVisible();
  expect(await outsideBars(staff)).toEqual([]);
  await page.getByLabel("악보 라벨").selectOption("letter");
  await expect(staff.getByTestId("note-label")).toHaveCount(60);
  await expect.poll(() => outsideBars(staff)).toEqual([]);
});

/** Three lines of the original (2, 3 and 1 measures) with a grace note, a slur, a tie and a rest. */
const AS_WRITTEN = (() => {
  const n = (step: string, duration: number, type: string, notations = "", tie = "") => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${duration}</duration>${tie}<voice>1</voice><type>${type}</type>${notations ? `<notations>${notations}</notations>` : ""}</note>`;
  const grace = '<note><grace slash="yes"/><pitch><step>B</step><octave>3</octave></pitch><voice>1</voice><type>eighth</type><notations><slur type="start" number="1"/></notations></note>';
  const first = grace + n("C", 4, "quarter", '<slur type="stop" number="1"/><slur type="start" number="2"/>') + n("D", 4, "quarter", "<articulations><staccato/></articulations><fermata/>") + n("E", 4, "quarter", '<slur type="stop" number="2"/>')
    + '<note><rest/><duration>4</duration><voice>1</voice><type>quarter</type></note>';
  const second = n("E", 1, "16th") + n("G", 1, "16th", '<tied type="start"/>', '<tie type="start"/>') + n("G", 4, "quarter", '<tied type="stop"/>', '<tie type="stop"/>') + n("G", 2, "eighth") + n("C", 8, "half");
  const plain = n("C", 4, "quarter").repeat(4);
  const bars = [first, second, plain, plain, plain, plain];
  return `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>V</part-name></score-part></part-list><part id="P1">${bars.map((bar, index) =>
    `<measure number="${index + 1}">${index === 2 || index === 5 ? '<print new-system="yes"/>' : ""}${index === 0 ? "<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>" : ""}${bar}</measure>`).join("")}</part></score-partwise>`;
})();

test("원본의 줄 배치·꾸밈음·이음줄·쉼표·한 단이 편집기까지 그대로 가고, 지우고 되돌릴 수 있다", async ({ page }) => {
  await fakeServer(page, [reply(AS_WRITTEN)]);
  await page.goto("/import");
  await picker(page).setInputFiles([photo("a.png")]);
  await page.getByRole("button", { name: "인식하기" }).click();
  await page.getByRole("button", { name: "보내고 인식하기" }).click();
  await step(page, "review");
  await expect(page.getByTestId("import-notices")).toContainText("원본 선율을 그대로 가져왔습니다.");
  const perRow = (staff: import("@playwright/test").Locator) => staff.evaluate((element) => Array.from(element.querySelectorAll("[data-staff-row]"))
    .map((row) => new Set(Array.from(row.querySelectorAll("[data-bar]")).map((note) => note.getAttribute("data-bar"))).size));
  const review = page.getByTestId("import-preview").getByTestId("staff");
  await expect.poll(() => perRow(review)).toEqual([2, 3, 1]);
  await expect(review.locator("[data-event-id] .vf-stavenote")).toHaveCount(1);
  expect(await review.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);

  await page.getByRole("button", { name: "다음" }).click();
  await expect(page.getByLabel("원본처럼 한 단으로")).toHaveCount(0);
  await page.getByLabel("목표 악기").selectOption({ label: "25현 가야금" });
  await expect(page.getByLabel("원본처럼 한 단으로")).toBeChecked();
  await expect(page.getByLabel("가야금 기호 자리는 비워 두고 편집기에서 고르기")).toBeChecked();
  expect((await new AxeBuilder({ page }).include('[data-testid="import-flow"]').analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "악보 만들기" }).click();
  await expect(page).toHaveURL(/\/editor\//);
  const staff = page.getByTestId("editor-content").getByTestId("staff").first();
  await expect.poll(() => perRow(staff)).toEqual([2, 3, 1]);
  await expect(staff.locator("[data-event-id] .vf-stavenote")).toHaveCount(1);
  // 25현 from a photo: where the recognizer read a mark, a place is left to choose the gayageum mark.
  await expect(staff.locator('[data-marks="staccato gy-pending"]')).toHaveCount(1);
  await expect(staff.locator("circle.hb-mark-pending")).toHaveCount(1);
  // A short window: the staff box scrolls, and the whole score opens with one button.
  await page.setViewportSize({ width: 1280, height: 420 });
  const whole = page.getByRole("button", { name: "악보 전체 보기" });
  await expect(whole).toBeVisible();
  await whole.click();
  await expect(page.getByRole("button", { name: "악보 접기" })).toHaveAttribute("aria-expanded", "true");
  expect(await page.locator("#editor-staff-view").evaluate((view) => view.scrollHeight - view.clientHeight)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 900 });
  const clefs = staff.locator(".vf-clef");
  const single = await clefs.count();
  expect(await outsideBars(staff)).toEqual([]);

  await page.getByRole("tab", { name: "다듬기" }).click();
  await page.getByLabel("한 단으로 보기").uncheck();
  await expect(clefs).toHaveCount(single * 2);
  await page.getByLabel("한 단으로 보기").check();
  await expect(clefs).toHaveCount(single);
  // A grace note must not cover other notes: each note's own middle belongs to it.
  expect(await staff.evaluate((element) => {
    element.scrollIntoView({ block: "center" });
    const view = element.querySelector("svg")!.getBoundingClientRect();
    return Array.from(element.querySelectorAll("[data-event-id] > .vf-notehead, [data-event-id] .vf-stavenote")).flatMap((glyph) => {
      const box = glyph.closest("[data-event-id]")!.getBoundingClientRect();
      return box.width > view.width / 4 || box.height > view.height / 2 ? [glyph.closest("[data-event-id]")!.getAttribute("data-event-id")] : [];
    });
  })).toEqual([]);
  await staff.locator("[data-event-id]").nth(1).locator(":scope > rect").click();
  await expect(page.getByText("이 자리에 들어갈 기호를 고르세요")).toBeVisible();
  await page.getByRole("button", { name: "가야금 기호 누르기(⌒)" }).click();
  await expect(staff.locator('[data-marks="staccato gy-arch-stem"]')).toHaveCount(1);
  await expect(page.getByText("이 자리에 들어갈 기호를 고르세요")).toHaveCount(0);
  const cup = page.getByRole("button", { name: "가야금 기호 누르기(⌣)" });
  await expect(cup).toHaveAttribute("aria-pressed", "false");
  await cup.click();
  await expect(staff.locator('[data-marks="staccato gy-cup-stem gy-arch-stem"]')).toHaveCount(1);
  await expect(staff.locator("path.hb-mark")).toHaveCount(2);
  await expect(cup).toHaveAttribute("aria-pressed", "true");
  // The buttons come in the order players read them.
  expect(await page.getByRole("group", { name: "가야금 기호" }).getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label"))))
    .toEqual(["이음줄", "엑스", "농현", "누르기(⌒)", "누르기(⌣)", "전성", "튕기기", "점"].map((name) => `가야금 기호 ${name}`));
  await page.getByRole("button", { name: "Undo" }).click();
  // D (selected) starts no slur; the button adds one to the next note, and pressing again takes it away.
  const slur = page.getByRole("button", { name: "가야금 기호 이음줄" });
  await expect(slur).toHaveAttribute("aria-pressed", "false");
  await slur.click();
  await expect(slur).toHaveAttribute("aria-pressed", "true");
  await slur.click();
  await expect(slur).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "기호 지우기" }).click();
  await expect(staff.locator("[data-marks]")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  // Undo brings back the chosen mark.
  await expect(staff.locator('[data-marks="staccato gy-arch-stem"]')).toHaveCount(1);
  await staff.locator("[data-event-id]").nth(2).click();
  await expect(page.getByRole("button", { name: "꾸밈음 지우기" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "이음줄 지우기" })).toBeVisible();
  // The middle of the whole group is the gap between the grace note and its main note; press the main note itself.
  await staff.locator("[data-event-id]").first().locator(":scope > rect").click();
  await page.getByRole("button", { name: "꾸밈음 지우기" }).click();
  await expect(staff.locator("[data-event-id] .vf-stavenote")).toHaveCount(0);
  await page.getByRole("button", { name: "이음줄 지우기" }).click();
  await expect(page.getByRole("button", { name: "이음줄 지우기" })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(staff.locator("[data-event-id] .vf-stavenote")).toHaveCount(1);
});
