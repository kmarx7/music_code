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
