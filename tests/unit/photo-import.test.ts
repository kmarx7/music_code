import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMusicXml } from "@/adapters/musicxml";
import { recognizePages } from "@/application";
import type { OmrClient, OmrPage } from "@/application";
import { parseXmlLite } from "../fixtures/xml-lite";

const page1 = readFileSync(join(__dirname, "../fixtures/omr/page1.musicxml"), "utf8");
const noNotes = `<score-partwise><part-list><score-part id="P1"><part-name>V</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes><note><rest/><duration>4</duration><voice>1</voice></note></measure></part></score-partwise>`;
const parse = (xml: string) => {
  const result = readMusicXml(parseXmlLite(xml));
  return result.ok ? { ok: true as const, score: result.score } : { ok: false as const, message: result.message };
};
const pages: OmrPage[] = ["1.jpg", "2.jpg", "3.jpg"].map((name) => ({ kind: "image", blob: new Blob([name]), name }));

function client(answer: (page: OmrPage, index: number) => Promise<{ ok: true; musicxml: string } | { ok: false; message: string }>) {
  const asked: string[] = [];
  const impl: OmrClient = {
    recognize: (page) => { asked.push(page.name); return answer(page, asked.length - 1); },
    pdfPageCount: async () => ({ ok: true, pages: 1 }),
  };
  return { impl, asked };
}

describe("recognizePages", () => {
  it("keeps every page's result in order; a failed page is marked, the others stay", async () => {
    const fake = client(async (_page, index) => (index === 1 ? { ok: false, message: "인식 서버에 연결하지 못했습니다" } : { ok: true, musicxml: page1 }));
    const progress: [number, number][] = [];
    const results = await recognizePages(pages, fake.impl, parse, { signal: new AbortController().signal, onProgress: (done, total) => progress.push([done, total]) });
    expect(results.map((r) => r.ok)).toEqual([true, false, true]);
    expect(results[1]).toMatchObject({ ok: false, message: "인식 서버에 연결하지 못했습니다", page: pages[1] });
    expect(progress).toEqual([[1, 3], [2, 3], [3, 3]]);
  });

  it("sends one page at a time", async () => {
    let inFlight = 0;
    let most = 0;
    const fake = client(async () => {
      inFlight += 1; most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return { ok: true, musicxml: page1 };
    });
    await recognizePages(pages, fake.impl, parse, { signal: new AbortController().signal });
    expect(most).toBe(1);
  });

  it("stops after an abort: the remaining pages are not sent and an AbortError is thrown", async () => {
    const controller = new AbortController();
    const fake = client(async (_page, index) => {
      if (index === 1) controller.abort();
      return { ok: true, musicxml: page1 };
    });
    await expect(recognizePages(pages, fake.impl, parse, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(fake.asked).toEqual(["1.jpg", "2.jpg"]);
  });

  it("marks a page with no notes as failed", async () => {
    const fake = client(async () => ({ ok: true, musicxml: noNotes }));
    const [result] = await recognizePages(pages.slice(0, 1), fake.impl, parse, { signal: new AbortController().signal });
    expect(result).toMatchObject({ ok: false, message: "읽은 음이 없습니다" });
  });

  it("marks a page whose MusicXML cannot be read as failed", async () => {
    const fake = client(async () => ({ ok: true, musicxml: "<html/>" }));
    const [result] = await recognizePages(pages.slice(0, 1), fake.impl, parse, { signal: new AbortController().signal });
    expect(result).toMatchObject({ ok: false });
  });
});
