import { describe, expect, it } from "vitest";
import { createOmrClient, fitWithin } from "@/adapters/omr";
import type { OmrPage } from "@/application";

const image: OmrPage = { kind: "image", blob: new Blob(["x"], { type: "image/jpeg" }), name: "a.jpg" };
const signal = () => new AbortController().signal;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const html = (status: number) => new Response("<html>error</html>", { status, headers: { "content-type": "text/html" } });

function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return respond();
  }) as typeof fetch;
  return { impl, calls };
}

describe("fitWithin", () => {
  it("shrinks the long side to 2400px keeping the ratio", () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 2400, height: 1800 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1800, height: 2400 });
  });
  it("leaves small photos alone", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

describe("createOmrClient", () => {
  it("returns the MusicXML on success and posts the image to kind=image", async () => {
    const fetch = fakeFetch(() => json(200, { ok: true, musicxml: "<score-partwise/>" }));
    const result = await createOmrClient(fetch.impl).recognize(image, signal());
    expect(result).toEqual({ ok: true, musicxml: "<score-partwise/>" });
    expect(fetch.calls[0]!.url).toBe("/api/omr?kind=image");
    expect(fetch.calls[0]!.init?.method).toBe("POST");
    expect(fetch.calls[0]!.init?.body).toBe(image.blob);
  });

  it("passes the server's Korean message through", async () => {
    const fetch = fakeFetch(() => json(400, { ok: false, code: "BAD_TYPE", message: "JPG·PNG·WebP 사진이나 PDF만 읽을 수 있습니다." }));
    expect(await createOmrClient(fetch.impl).recognize(image, signal()))
      .toEqual({ ok: false, message: "JPG·PNG·WebP 사진이나 PDF만 읽을 수 있습니다." });
  });

  it("maps a non-JSON 429 to the rate-limit message", async () => {
    const fetch = fakeFetch(() => html(429));
    expect(await createOmrClient(fetch.impl).recognize(image, signal())).toEqual({ ok: false, message: "잠시 뒤 다시 시도해 주세요" });
  });

  it("maps 413 and 504 pages to their messages", async () => {
    expect(await createOmrClient(fakeFetch(() => html(413)).impl).recognize(image, signal()))
      .toEqual({ ok: false, message: "파일이 너무 큽니다" });
    expect(await createOmrClient(fakeFetch(() => html(504)).impl).recognize(image, signal()))
      .toEqual({ ok: false, message: "인식 시간이 너무 오래 걸렸습니다. 다시 시도해 주세요" });
  });

  it("maps a network failure and any other error page to the connection message", async () => {
    const thrown = fakeFetch(() => { throw new TypeError("Failed to fetch"); });
    expect(await createOmrClient(thrown.impl).recognize(image, signal())).toEqual({ ok: false, message: "인식 서버에 연결하지 못했습니다" });
    expect(await createOmrClient(fakeFetch(() => html(502)).impl).recognize(image, signal()))
      .toEqual({ ok: false, message: "인식 서버에 연결하지 못했습니다" });
  });

  it("rethrows an abort instead of reporting it as a failure", async () => {
    const fetch = fakeFetch(() => { throw new DOMException("aborted", "AbortError"); });
    await expect(createOmrClient(fetch.impl).recognize(image, signal())).rejects.toMatchObject({ name: "AbortError" });
  });

  it("asks for a PDF page with kind=pdf&page=<n> and for the page count with kind=pdf-info", async () => {
    const pdf = new Blob(["%PDF-"], { type: "application/pdf" });
    const fetch = fakeFetch(() => json(200, { ok: true, musicxml: "<x/>", pages: 3 }));
    const client = createOmrClient(fetch.impl);
    await client.recognize({ kind: "pdf", blob: pdf, page: 3, name: "a.pdf" }, signal());
    expect(fetch.calls[0]!.url).toBe("/api/omr?kind=pdf&page=3");
    expect(await client.pdfPageCount(pdf, signal())).toEqual({ ok: true, pages: 3 });
    expect(fetch.calls[1]!.url).toBe("/api/omr?kind=pdf-info");
  });
});
