"use client";

import { useEffect, useRef, useState } from "react";
import { recognizePage, recognizePages } from "@/application";
import type { OmrPage, PageResult, ParseRecognized } from "@/application";
import { createOmrClient, shrinkPhoto } from "@/adapters/omr";
import { parseXmlText, readMusicXml } from "@/adapters/musicxml";
import { joinImportedPages } from "@/domain/score";
import type { ImportedScore } from "@/domain/score";
import { takeCard } from "@/features/audio-recording";

/*
 * "악보 사진·PDF" (Phase 8 step 5). Photos or one PDF are chosen and ordered here; nothing leaves the browser
 * until the user presses "보내고 인식하기" on the consent panel, and consent is asked every time. Pages are sent
 * one at a time; a failed page can be retried or dropped; cancelling aborts the rest.
 */

export const MAX_PAGES = 10;
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const OMR_CONSENT = "사진을 허밍버드 인식 서버로 보내 악보를 읽습니다. 인식이 끝나면 서버에 남기지 않습니다. 권리가 있는 악보만 올려 주세요.";

export interface RecognizedPhotos {
  imported: ImportedScore;
  /** Object URLs of the photos, in page order. The receiver owns them and revokes them when done. */
  photos: { url: string; name: string }[];
}
export interface PhotoPickerProps {
  onRecognized: (result: RecognizedPhotos) => void;
  disabled?: boolean;
}

type Item =
  | { key: string; kind: "image"; file: File; url: string; name: string }
  | { key: string; kind: "pdf"; file: File; name: string };
/** One page to recognize: a photo, or one page of the PDF. */
interface Sheet { key: string; page: OmrPage; url: string | null; photo: File | null }
type Phase = "select" | "consent" | "recognizing" | "fix";

const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

const parse: ParseRecognized = (musicxml) => {
  const root = parseXmlText(musicxml);
  if (!root) return { ok: false, message: "인식 결과를 읽지 못했습니다" };
  const read = readMusicXml(root);
  return read.ok ? { ok: true, score: read.score } : { ok: false, message: read.message };
};

let nextKey = 0;
const newKey = () => `omr-${nextKey++}`;

export function PhotoPicker({ onRecognized, disabled = false }: PhotoPickerProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [results, setResults] = useState<Record<string, PageResult | "retrying">>({});
  const [phase, setPhase] = useState<Phase>("select");
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const consentHeading = useRef<HTMLHeadingElement>(null);
  const controller = useRef<AbortController | null>(null);
  const client = useRef(createOmrClient());
  const urls = useRef(new Set<string>());

  const track = (blob: Blob) => { const url = URL.createObjectURL(blob); urls.current.add(url); return url; };
  const release = (url: string) => { URL.revokeObjectURL(url); urls.current.delete(url); };
  useEffect(() => {
    const owned = urls.current;
    return () => {
      controller.current?.abort();
      for (const url of owned) URL.revokeObjectURL(url);
    };
  }, []);
  useEffect(() => { if (phase === "consent") consentHeading.current?.focus(); }, [phase]);

  function choose(list: FileList | null) {
    // Copy first: the FileList is live and clearing the input (so the same file can be chosen again) empties it.
    const files = Array.from(list ?? []);
    if (input.current) input.current.value = "";
    if (files.length === 0) return;
    setError("");
    const pdfs = files.filter(isPdf);
    if (pdfs.length > 0) {
      if (files.length > 1 || items.length > 0) { setError("PDF는 하나만, 사진과 섞지 말고 따로 올려 주세요."); return; }
      if (pdfs[0]!.size > MAX_PDF_BYTES) { setError("PDF가 4MB를 넘습니다. 쪽을 나눠 사진으로 올려 주세요."); return; }
      setItems([{ key: newKey(), kind: "pdf", file: pdfs[0]!, name: pdfs[0]!.name }]);
      return;
    }
    if (items.some((item) => item.kind === "pdf")) { setError("PDF는 하나만, 사진과 섞지 말고 따로 올려 주세요."); return; }
    const unsupported = files.find((file) => file.type && !PHOTO_TYPES.includes(file.type));
    if (unsupported) { setError(`${unsupported.name}: JPG·PNG·WebP 사진이나 PDF만 올릴 수 있습니다. JPG나 PNG로 저장해 다시 올려 주세요.`); return; }
    if (items.length + files.length > MAX_PAGES) { setError(`한 번에 ${MAX_PAGES}쪽까지 올릴 수 있습니다. 나눠서 올려 주세요.`); return; }
    setItems((current) => [...current, ...files.map((file): Item => ({ key: newKey(), kind: "image", file, url: track(file), name: file.name }))]);
  }

  function move(index: number) {
    setItems((current) => {
      const next = [...current];
      [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
      return next;
    });
  }
  function removeItem(key: string) {
    setItems((current) => {
      const gone = current.find((item) => item.key === key);
      if (gone?.kind === "image") release(gone.url);
      return current.filter((item) => item.key !== key);
    });
  }

  /** Turns the chosen files into pages: photos are shrunk, a PDF is asked for its page count (after consent). */
  async function prepare(signal: AbortSignal): Promise<Sheet[] | string> {
    const out: Sheet[] = [];
    for (const item of items) {
      if (item.kind === "image") {
        const shrunk = await shrinkPhoto(item.file);
        if (signal.aborted) throw new DOMException("인식을 취소했습니다.", "AbortError");
        if (!shrunk.ok) return `${item.name}: ${shrunk.message}`;
        out.push({ key: item.key, page: { kind: "image", blob: shrunk.blob, name: item.name }, url: item.url, photo: item.file });
      } else {
        const count = await client.current.pdfPageCount(item.file, signal);
        if (!count.ok) return count.message;
        if (count.pages > MAX_PAGES) return `PDF는 한 번에 ${MAX_PAGES}쪽까지 읽을 수 있습니다.`;
        for (let page = 0; page < count.pages; page++) {
          out.push({ key: `${item.key}-${page}`, page: { kind: "pdf", blob: item.file, page, name: `${item.name} ${page + 1}쪽` }, url: null, photo: null });
        }
      }
    }
    return out;
  }

  function finish(done: Sheet[], answers: Record<string, PageResult | "retrying">) {
    const read = done.flatMap((sheet) => {
      const answer = answers[sheet.key];
      return answer && answer !== "retrying" && answer.ok ? [{ sheet, imported: answer.imported }] : [];
    });
    if (read.length === 0) return;
    onRecognized({
      imported: joinImportedPages(read.map((entry) => entry.imported)),
      // Fresh URLs: this picker revokes its own thumbnails when it goes away; the review step owns these.
      photos: read.flatMap(({ sheet }) => (sheet.photo ? [{ url: URL.createObjectURL(sheet.photo), name: sheet.page.name }] : [])),
    });
  }

  async function start() {
    const abort = new AbortController();
    controller.current = abort;
    setPhase("recognizing"); setError(""); setResults({});
    try {
      const prepared = await prepare(abort.signal);
      if (typeof prepared === "string") { setError(prepared); setPhase("select"); return; }
      setSheets(prepared);
      setProgress({ current: 1, total: prepared.length });
      const answers = await recognizePages(prepared.map((sheet) => sheet.page), client.current, parse, {
        signal: abort.signal,
        onProgress: (done, total) => setProgress({ current: Math.min(done + 1, total), total }),
      });
      const byKey = Object.fromEntries(prepared.map((sheet, index) => [sheet.key, answers[index]!]));
      setResults(byKey);
      if (answers.every((answer) => answer.ok)) { setPhase("select"); finish(prepared, byKey); }
      else setPhase("fix");
    } catch (caught) {
      // A cancelled run was already reset by cancel() (or the picker is gone); a newer run may own the state now.
      if (isAbort(caught) || abort.signal.aborted) return;
      setError("인식하지 못했습니다. 다시 시도해 주세요.");
      setPhase("select"); setSheets([]); setResults({});
    } finally {
      if (controller.current === abort) controller.current = null;
    }
  }

  async function retry(sheet: Sheet) {
    const abort = new AbortController();
    controller.current = abort;
    setResults((current) => ({ ...current, [sheet.key]: "retrying" }));
    try {
      const answer = await recognizePage(sheet.page, client.current, parse, abort.signal);
      setResults((current) => ({ ...current, [sheet.key]: answer }));
    } catch {
      if (abort.signal.aborted) return;
      setResults((current) => ({ ...current, [sheet.key]: { page: sheet.page, ok: false, message: "인식하지 못했습니다. 다시 시도해 주세요." } }));
    }
  }

  function dropSheet(key: string) {
    setSheets((current) => current.filter((sheet) => sheet.key !== key));
    setResults((current) => { const next = { ...current }; delete next[key]; return next; });
  }

  function cancel() {
    controller.current?.abort();
    controller.current = null;
    setPhase("select"); setSheets([]); setResults({});
  }

  const busy = phase === "recognizing" || Object.values(results).includes("retrying");
  const pendingFailures = sheets.filter((sheet) => { const answer = results[sheet.key]; return answer === "retrying" || (answer && !answer.ok); });
  const readCount = sheets.filter((sheet) => { const answer = results[sheet.key]; return answer && answer !== "retrying" && answer.ok; }).length;
  const listed = phase === "fix" ? sheets.map((sheet) => ({ key: sheet.key, name: sheet.page.name, url: sheet.url })) : items.map((item) => ({ key: item.key, name: item.name, url: item.kind === "image" ? item.url : null }));

  return (
    <div style={{ ...takeCard, marginTop: 12 }}>
      <label style={{ display: "block", fontWeight: 600, marginBottom: 4 }} htmlFor="omr-input">인쇄된 악보 사진이나 PDF를 고르세요</label>
      <p className="hb-muted" style={{ margin: "0 0 8px" }}>JPG·PNG·WebP 사진 여러 장(고른 순서대로 이어 붙입니다) 또는 PDF 하나, 한 번에 {MAX_PAGES}쪽까지</p>
      <input id="omr-input" ref={input} type="file" multiple aria-label="악보 사진·PDF"
        accept="image/jpeg,image/png,image/webp,application/pdf,.pdf" disabled={disabled || phase !== "select"}
        onChange={(event) => choose(event.target.files)} style={{ display: "block", maxWidth: "100%" }} />

      <ol data-testid="omr-selected" className="hb-omr-list">
        {listed.map((entry, index) => {
          const answer = phase === "fix" ? results[entry.key] : undefined;
          const sheet = sheets.find((item) => item.key === entry.key);
          return (
            <li key={entry.key} className="hb-omr-item">
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob: URL, next/image cannot load it */}
              {entry.url ? <img src={entry.url} alt={`${index + 1}쪽 ${entry.name}`} className="hb-omr-thumb" /> : <span className="hb-omr-thumb hb-omr-pdf" aria-hidden="true">PDF</span>}
              <span style={{ flex: "1 1 120px", minWidth: 0, overflowWrap: "anywhere" }}>
                <span style={{ fontVariantNumeric: "tabular-nums" }}>{index + 1}.</span> {entry.name}
                {answer === "retrying" ? <span className="hb-muted" role="status"> · 다시 읽는 중…</span> : null}
                {answer && answer !== "retrying" && answer.ok ? <span className="hb-muted"> · 읽음</span> : null}
                {answer && answer !== "retrying" && !answer.ok ? <span className="hb-alert" style={{ display: "block" }}>{answer.message}</span> : null}
              </span>
              {phase === "select" ? (
                <span style={{ display: "flex", gap: 8 }}>
                  {index > 0 ? <button type="button" className="hb-btn" aria-label={`${entry.name} 앞으로`} onClick={() => move(index)}>앞으로</button> : null}
                  <button type="button" className="hb-btn" aria-label={`${entry.name} 빼기`} onClick={() => removeItem(entry.key)}>빼기</button>
                </span>
              ) : null}
              {phase === "fix" && sheet && answer && answer !== "retrying" && !answer.ok ? (
                <span style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="hb-btn" aria-label={`${entry.name} 다시 시도`} onClick={() => void retry(sheet)}>다시 시도</button>
                  <button type="button" className="hb-btn" aria-label={`${entry.name} 빼기`} onClick={() => dropSheet(entry.key)}>빼기</button>
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>

      {error ? <p role="alert" className="hb-alert">{error}</p> : null}

      {phase === "select" ? (
        <div className="hb-actions">
          <span className="hb-muted">인식은 서버에서 합니다. 보내기 전에 한 번 더 묻습니다.</span>
          <button type="button" className="hb-btn hb-btn-primary" disabled={disabled || items.length === 0} onClick={() => setPhase("consent")}>인식하기</button>
        </div>
      ) : null}

      {phase === "consent" ? (
        <div data-testid="omr-consent" role="group" aria-labelledby="omr-consent-title" style={{ borderTop: "1px solid var(--hb-border)", paddingTop: 12 }}>
          <h2 id="omr-consent-title" ref={consentHeading} tabIndex={-1} style={{ fontSize: 15, margin: "0 0 4px" }}>보내기 전에 확인해 주세요</h2>
          <p style={{ margin: "0 0 12px" }}>{OMR_CONSENT}</p>
          <div className="hb-actions">
            <button type="button" className="hb-btn" onClick={() => setPhase("select")}>취소</button>
            <button type="button" className="hb-btn hb-btn-primary" onClick={() => void start()}>보내고 인식하기</button>
          </div>
        </div>
      ) : null}

      {phase === "recognizing" ? (
        <div className="hb-actions">
          <p role="status" style={{ margin: 0, fontVariantNumeric: "tabular-nums" }}>
            {progress.total > 0 ? `${progress.current}/${progress.total}쪽 읽는 중…` : "보낼 준비 중…"} 한 쪽에 10–20초쯤 걸립니다.
          </p>
          <button type="button" className="hb-btn" onClick={cancel}>인식 취소</button>
        </div>
      ) : null}

      {phase === "fix" ? (
        <div className="hb-actions">
          <span className="hb-muted">{pendingFailures.length > 0 ? `읽지 못한 쪽 ${pendingFailures.length}개를 다시 시도하거나 빼 주세요.` : `${readCount}쪽을 읽었습니다.`}</span>
          <span style={{ display: "flex", gap: 8 }}>
            <button type="button" className="hb-btn" onClick={cancel}>처음부터</button>
            <button type="button" className="hb-btn hb-btn-primary" disabled={busy || pendingFailures.length > 0 || readCount === 0}
              onClick={() => { setPhase("select"); finish(sheets, results); }}>읽은 쪽으로 계속</button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
