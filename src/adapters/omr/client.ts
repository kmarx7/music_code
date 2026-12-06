import type { OmrClient, OmrPage, OmrPageCount, OmrRecognition } from "@/application";

/*
 * Talks to the recognition function at /api/omr (same origin, so CSP connect-src 'self' holds). Error pages that
 * are not JSON (rate limit, gateway timeout, platform errors) become one Korean line; an abort is rethrown.
 */

const BY_STATUS: Record<number, string> = {
  413: "파일이 너무 큽니다",
  429: "잠시 뒤 다시 시도해 주세요",
  504: "인식 시간이 너무 오래 걸렸습니다. 다시 시도해 주세요",
};
const CONNECTION = "인식 서버에 연결하지 못했습니다";

type Failure = { ok: false; message: string };

const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

async function post<T extends { ok: true }>(
  fetchImpl: typeof fetch, url: string, body: Blob, signal: AbortSignal, pick: (data: Record<string, unknown>) => T | null,
): Promise<T | Failure> {
  let response: Response;
  try {
    response = await fetchImpl(url, { method: "POST", body, signal, headers: { "content-type": body.type || "application/octet-stream" } });
  } catch (error) {
    if (isAbort(error)) throw error;
    return { ok: false, message: CONNECTION };
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch (error) {
    if (isAbort(error)) throw error;
  }
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    if (record.ok === true && response.ok) {
      const picked = pick(record);
      if (picked) return picked;
    }
    if (record.ok === false && typeof record.message === "string" && record.message) return { ok: false, message: record.message };
  }
  return { ok: false, message: BY_STATUS[response.status] ?? CONNECTION };
}

export function createOmrClient(fetchImpl: typeof fetch = (...args) => fetch(...args), base = "/api/omr"): OmrClient {
  return {
    recognize(page: OmrPage, signal: AbortSignal): Promise<OmrRecognition> {
      const url = page.kind === "image" ? `${base}?kind=image` : `${base}?kind=pdf&page=${page.page}`;
      return post(fetchImpl, url, page.blob, signal, (data) =>
        typeof data.musicxml === "string" ? { ok: true as const, musicxml: data.musicxml } : null);
    },
    pdfPageCount(pdf: Blob, signal: AbortSignal): Promise<OmrPageCount> {
      return post(fetchImpl, `${base}?kind=pdf-info`, pdf, signal, (data) =>
        typeof data.pages === "number" ? { ok: true as const, pages: data.pages } : null);
    },
  };
}
