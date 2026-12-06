# 사진·PDF 악보 인식 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/import`에서 인쇄 악보 사진(여러 장)·PDF를 골라 동의 후 서버(homr)로 인식하고, 쪽을 이어 붙여 기존 가져오기 흐름(멜로디 추출 → 악기·조 → 만들기)으로 넘긴다.

**Architecture:** 서버는 같은 Vercel 프로젝트의 Python 함수(`api/omr.py`)가 homr CLI를 별도 프로세스로 실행해 MusicXML을 돌려준다(저장 없음). 브라우저는 사진을 줄여 쪽마다 보내고, 받은 MusicXML을 기존 `readMusicXml`로 읽은 뒤 새 Domain 함수로 쪽을 잇고 빈 마디를 지운다. 이후는 기존 `extractMelody`·`buildImportedScore` 그대로.

**Tech Stack:** Next.js 16.4.6 App Router, React, TypeScript, Vitest, Playwright / Python 3.12, homr[cpu] 0.7.1(pypdfium2 포함), pytest(개발용).

**Spec:** `docs/superpowers/specs/2026-12-04-photo-score-recognition-design.md`

## Global Constraints

- 사진은 사용자가 "보내고 인식하기"를 누른 때만 보낸다. 동의는 기억하지 않는다(매번 묻는다).
- 동의 문구(그대로): "사진을 허밍버드 인식 서버로 보내 악보를 읽습니다. 인식이 끝나면 서버에 남기지 않습니다. 권리가 있는 악보만 올려 주세요."
- 서버는 이미지·PDF·결과를 디스크에 남기지 않는다(임시 폴더는 요청 끝에 지운다). 로그는 크기·처리 시간·성공 여부만.
- homr는 import하지 않고 CLI 프로세스로 실행한다(AGPL). `--no-title`.
- 상한: 한 번에 10쪽, 사진은 긴 변 2400px·JPEG 품질 0.85로 줄여 보냄, PDF 4 MB·10쪽, 서버 이미지 40 MP, 쪽당 120초.
- 받는 사진: JPEG·PNG·WebP(브라우저가 못 읽으면 "JPG나 PNG로 저장해 다시 올려 주세요").
- 앱 쪽 새 npm 의존성 없음. Score schemaVersion 3·Command·IndexedDB 계약 변경 없음. 새 저장소 없음.
- 두 단 악보는 기존 규칙대로 위 단만(아래 단 버림 보고). 꾸밈음은 기존 규칙대로 빼고 보고.
- 사진 제목 기본값: `사진 악보 YYYY-MM-DD`(기기 날짜).
- 커밋·푸시·배포·방화벽 설정은 사용자 요청 때만(CLAUDE.md). Task 5는 사용자 승인 후 진행.
- 보고·화면 문구는 한국어.

## Review Focus

1. 인식 중 사용자가 취소하거나 화면을 떠남 → 남은 요청이 중단되고 악보는 만들어지지 않는다(AbortSignal 전달).
2. 10쪽 중 한 쪽만 실패 → 나머지 결과는 유지, 그 쪽만 "다시 시도·빼기"; 남은 쪽이 0이면 다음으로 못 간다.
3. 쪽마다 박자·조가 다르게 읽힘(오인식) → 첫 쪽 기준, 기존 변경 보고 문구가 나온다(조용히 버리지 않음).
4. 빈 MusicXML(음 0개) 쪽 → 그 쪽은 "읽은 음이 없습니다" 실패로 보이고 이어 붙이기에서 빠진다.
5. 서버가 HTML 오류 페이지·타임아웃(504)·속도 제한(429)을 돌려줌 → JSON 파싱으로 터지지 않고 한국어 한 줄 안내.

---

### Task 1: 인식 서버 (Python 함수)

**Files:**
- Create: `omr/__init__.py`, `omr/service.py`, `omr/dev_server.py`, `omr/tests/test_service.py`, `omr/tests/fixtures/twinkle.png`(직접 그린 공개 곡, 스펙 §3 방식)
- Create: `api/omr.py`, `requirements.txt`, `.python-version`(`3.12`)
- Modify: `vercel.json`(없으면 생성) — `functions["api/omr.py"] = { maxDuration: 300, memory: 3009, excludeFiles: "{node_modules,.next,tests,docs,omr/tests}/**" }`
- Modify: `.gitignore` — `.venv-omr/`
- Modify: `next.config.ts` — 개발 모드에서만 `OMR_DEV_URL`이 있으면 `/api/omr` → 그 주소 rewrite

**Interfaces:**
- Produces (HTTP): `POST /api/omr?kind=image` 본문=이미지 바이트 → `200 {"ok":true,"musicxml":string}`; `POST /api/omr?kind=pdf-info` 본문=PDF → `{"ok":true,"pages":number}`; `POST /api/omr?kind=pdf&page=<0-based>` 본문=PDF → `{"ok":true,"musicxml":string}`. 실패 `4xx/5xx {"ok":false,"code":OmrErrorCode,"message":string}`.
- `OmrErrorCode` = `"BAD_TYPE" | "TOO_LARGE" | "TOO_MANY_PIXELS" | "TOO_MANY_PAGES" | "BAD_PAGE" | "TIMEOUT" | "NO_NOTES" | "FAILED"`.
- Python: `recognize_image(data: bytes, *, timeout_s=120) -> str`, `pdf_page_count(data: bytes) -> int`, `render_pdf_page(data: bytes, page: int) -> bytes`(PNG, 200 dpi), `OmrError(code, message)`.

- [ ] **Step 1: 개발용 환경** — `python3.12 -m venv .venv-omr && .venv-omr/bin/pip install -r requirements.txt pytest`. `requirements.txt`: `homr[cpu]==0.7.1`. Expected: 설치 성공, `.venv-omr/bin/homr --help` 출력.
- [ ] **Step 2: 실패하는 테스트** `omr/tests/test_service.py`:
  - `test_rejects_non_image`: `recognize_image(b"hello")` → `OmrError.code == "BAD_TYPE"`.
  - `test_rejects_huge_pixels`: 9000×5000 PNG 헤더 → `"TOO_MANY_PIXELS"`.
  - `test_reads_fixture`: `twinkle.png` → 결과 MusicXML에 `<step>` 42개, 첫 음 C4, `<fifths>0</fifths>`.
  - `test_leaves_no_files`: 호출 전후 `tempfile.gettempdir()`의 `omr-*` 디렉터리 수 같음(실패 경로 포함).
  - `test_pdf_pages`: 2쪽 PDF(테스트 안에서 pypdfium2로 생성) → `pdf_page_count == 2`, `render_pdf_page(…, 2)` → `"BAD_PAGE"`; 11쪽 → `"TOO_MANY_PAGES"`; 4 MB 초과 → `"TOO_LARGE"`.
  - `test_handler_maps_errors`: `api/omr.py` 핸들러를 직접 호출해 BAD_TYPE → 400 JSON, 알 수 없는 kind → 400.
- [ ] **Step 3: 실행해서 실패 확인** — `.venv-omr/bin/pytest omr/tests -q`. Expected: import 오류/정의 없음으로 FAIL.
- [ ] **Step 4: 구현** — `service.py`: 매직 바이트로 형식 판별(JPEG `FF D8`, PNG `89 50 4E 47`, WebP `RIFF....WEBP`, PDF `%PDF`), Pillow로 크기만 읽어 40 MP 검사, `tempfile.TemporaryDirectory(prefix="omr-")` 안에서 `subprocess.run([homr_bin, "--no-title", path], timeout=timeout_s)`, 결과 `.musicxml` 읽기, 음(`<pitch>`)이 0개면 `NO_NOTES`. `homr_bin`은 실행 중인 파이썬 옆의 `homr` 스크립트. `api/omr.py`: Vercel Python `handler(BaseHTTPRequestHandler)`의 `do_POST`, 본문 상한 4.5 MB, JSON 응답, 로그는 `kind`·바이트 수·ms·code만. `dev_server.py`: 같은 핸들러를 `http.server`로 8001 포트에 띄움.
- [ ] **Step 5: 통과 확인** — `.venv-omr/bin/pytest omr/tests -q`. Expected: 전부 PASS.
- [ ] **Step 6: 로컬 연결 확인** — `.venv-omr/bin/python -m omr.dev_server` 실행 후 `curl -s --data-binary @omr/tests/fixtures/twinkle.png 'localhost:8001/api/omr?kind=image' | head -c 200`. Expected: `{"ok": true, "musicxml": "<?xml` 시작.
- [ ] **Step 7: 기존 검증** — `npm run typecheck && npm run lint && npm run build`. Expected: 통과(Next 빌드가 Python 파일을 무시).

### Task 2: 쪽 이어 붙이기·빈 마디 지우기 (Domain)

**Files:**
- Create: `src/domain/score/import-pages.ts`
- Modify: `src/domain/score/import-model.ts`(`ImportedScore.ignored.emptyMeasures?: number`), `src/domain/score/melody-extract.ts`(코드 `EMPTY_MEASURES_REMOVED`를 `IMPORT_NOTICE_CODES` 끝에 추가, `ignored.emptyMeasures > 0`이면 기록), `src/domain/score/index.ts`, `src/features/score-import/notices.ts`
- Test: `tests/unit/import-pages.test.ts`, `tests/unit/import-notices.test.ts`

**Interfaces:**
- Produces: `joinImportedPages(pages: readonly ImportedScore[]): ImportedScore` — 쪽 순서대로 이음; 빈 마디(`lengthTicks === 0`이고 그 마디 음 없음)를 지우고 `ignored.emptyMeasures`에 개수; 마디 번호를 `"1"`부터 다시 매김; 쪽 k의 tick은 앞 쪽들의 (빈 마디 뺀) 마디 길이 합만큼 민다; `title: null`; 템포는 첫 쪽 것만; 조·박자는 바로 앞의 유효 값과 같으면 버리고 다르면 그 tick에 남긴다(기존 extractMelody가 변경 보고); 파트는 인덱스로 맞추고 어떤 쪽에 그 파트가 없으면 그 쪽 길이만큼 빈 마디를 넣는다; `ignored`는 합산.
- Notice 문구: `EMPTY_MEASURES_REMOVED: (n) => \`빈 마디 ${n.count}개를 지웠습니다(반복 기호 자리)\``.

- [ ] **Step 1: 실패하는 테스트** `tests/unit/import-pages.test.ts`:
  - `joins two pages: measures renumbered 1..N, second page ticks shifted by first page length`
  - `drops a zero-length empty measure and counts it in ignored.emptyMeasures`
  - `keeps the first page key; a repeated identical key on page 2 is not added; a different key stays at its tick`
  - `a page without the second part gets empty measures of that page's length`
  - `title is null and tempos come from page 1 only`
  - `extractMelody reports EMPTY_MEASURES_REMOVED` (이은 결과를 `extractMelody`에 넣어 notices에 코드가 있는지)
  - 입력은 `tests/fixtures`의 작은 MusicXML 두 개를 `readMusicXml(parseXmlLite(...))`로 읽어 만든다(새 픽스처 `tests/fixtures/omr/page1.musicxml`, `page2.musicxml`: homr 출력 모양 — 빈 마디 1개, 2쪽 첫 마디에 같은 조·박자 반복).
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/unit/import-pages.test.ts`. Expected: `joinImportedPages` 없음으로 FAIL.
- [ ] **Step 3: 구현** `joinImportedPages` + notice 코드·문구.
- [ ] **Step 4: 통과 확인** — `npx vitest run tests/unit/import-pages.test.ts tests/unit/import-notices.test.ts`. Expected: PASS("has a sentence for every code" 포함).

### Task 3: 사진 줄이기·서버 호출·인식 흐름 (Adapter + Application)

**Files:**
- Create: `src/adapters/omr/shrink.ts`, `src/adapters/omr/client.ts`, `src/adapters/omr/index.ts`
- Create: `src/application/photo-import.ts`; Modify: `src/application/ports.ts`, `src/application/index.ts`
- Test: `tests/unit/omr-client.test.ts`, `tests/unit/photo-import.test.ts`

**Interfaces:**
- `ports.ts`: `export type OmrPage = { kind: "image"; blob: Blob; name: string } | { kind: "pdf"; blob: Blob; page: number; name: string }`; `export interface OmrClient { recognize(page: OmrPage, signal: AbortSignal): Promise<{ ok: true; musicxml: string } | { ok: false; message: string }>; pdfPageCount(pdf: Blob, signal: AbortSignal): Promise<{ ok: true; pages: number } | { ok: false; message: string }> }`.
- `shrink.ts`: `fitWithin(width: number, height: number, maxSide = 2400): { width: number; height: number }`(순수); `shrinkPhoto(file: Blob): Promise<{ ok: true; blob: Blob } | { ok: false; message: string }>`(`createImageBitmap` 실패 → "JPG나 PNG로 저장해 다시 올려 주세요").
- `client.ts`: `createOmrClient(fetchImpl: typeof fetch = fetch, base = "/api/omr"): OmrClient`. 응답이 JSON이 아니면 상태별 문구: 429 "잠시 뒤 다시 시도해 주세요", 413 "파일이 너무 큽니다", 504/timeout "인식 시간이 너무 오래 걸렸습니다. 다시 시도해 주세요", 그 밖 "인식 서버에 연결하지 못했습니다". JSON `ok:false`면 서버 `message`.
- `photo-import.ts`: `recognizePages(pages: readonly OmrPage[], client: OmrClient, parse: (xml: string) => ReadMusicXmlResult-like, options: { signal: AbortSignal; onProgress?: (done: number, total: number) => void }): Promise<PageResult[]>` where `PageResult = { page: OmrPage; ok: true; imported: ImportedScore } | { page: OmrPage; ok: false; message: string }` — 쪽을 **차례로** 보낸다(동시 1개); `signal`이 끊기면 남은 쪽을 보내지 않고 `AbortError`를 던진다; 음 0개는 `{ ok: false, message: "읽은 음이 없습니다" }`.
- `parse`는 기존 `parseXmlText` + `readMusicXml`을 feature에서 넘긴다(application은 adapter를 import하지 않음).

- [ ] **Step 1: 실패하는 테스트**
  - `omr-client.test.ts`: `fitWithin(4032, 3024) → {2400, 1800}`, `fitWithin(800, 600) → {800, 600}`; 가짜 fetch로 200 JSON ok, 400 JSON BAD_TYPE 문구 전달, 429 HTML → "잠시 뒤 다시 시도해 주세요", 504 → 시간 문구, fetch가 throw → 연결 문구; `kind=pdf&page=3` 쿼리가 붙는지.
  - `photo-import.test.ts`: 3쪽 중 2쪽 실패 → 결과 3개(가운데만 ok:false), onProgress가 (1,3)(2,3)(3,3); 두 번째 쪽 처리 중 abort → 세 번째 recognize가 호출되지 않고 AbortError; 음 없는 MusicXML → "읽은 음이 없습니다".
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/unit/omr-client.test.ts tests/unit/photo-import.test.ts`. Expected: 모듈 없음으로 FAIL.
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 + 구조 검사** — 같은 명령 PASS, `npm run check:architecture` 위반 0.

### Task 4: `/import` 사진·PDF 화면, 문서

**Files:**
- Create: `src/features/score-import/PhotoPicker.tsx`
- Modify: `src/features/score-import/ImportFlow.tsx`(① 단계에 사진 입구, `Loaded.format`에 `"photo"`, `Loaded.photos?: { url: string; name: string }[]`, ② 단계에서 사진 썸네일과 미리보기를 나란히 — 넓은 화면 2열, 좁은 화면 위아래, 안내 줄 "손글씨가 겹친 음은 틀릴 수 있습니다. 만든 뒤 편집기에서 고쳐 주세요."), 기존 "PDF·사진 인식은 준비 중입니다." 줄 삭제, 파일 안내 문구는 MusicXML·MIDI에만 해당하도록 "이 파일은 이 브라우저 안에서만 읽고…"로
- Modify: `src/app/licenses/components.ts`(license 유니온에 `"AGPL-3.0"`, `"BSD-3-Clause"`; 항목 homr 0.7.1 AGPL-3.0 "사진 악보 인식(서버)" + 소스 주소 https://github.com/liebharc/homr, pypdfium2 BSD-3-Clause/Apache-2.0 "PDF 쪽 읽기(서버)"; 머리 주석에 "서버에서 쓰는 것 포함")
- Test: `tests/e2e/photo-import.spec.ts`; Modify: 기존 `tests/e2e/import-flow.spec.ts`가 "준비 중" 문구를 기대하면 새 입구 기대로 바꾼다(기대 약화 아님 — 기능이 생겼다)
- Docs: `docs/DECISIONS.md` ADR-011(전송 예외: 사진·PDF 인식만, 동의 시, 저장 없음), `docs/PRD.md` `/import` 행, `docs/MODULE_CONTRACTS.md`(omr 어댑터·포트·HTTP 계약), `docs/TEST_PLAN.md`, `docs/MANUAL_UAT_CHECKLIST.md`(U-06: `omr-samples/` 사진으로 실제 서버 인식 → 편집기에서 고치기), `docs/TASKS.md` §65, §63 5단계 체크

**Interfaces:**
- Consumes: Task 3 `createOmrClient`, `shrinkPhoto`, `recognizePages`, `OmrPage`; Task 2 `joinImportedPages`; 기존 `parseXmlText`, `readMusicXml`, `extractMelody`.
- `PhotoPicker` props: `{ onRecognized: (result: { imported: ImportedScore; photos: { url: string; name: string }[]; failedNames: string[] }) => void; disabled?: boolean }`.

- [ ] **Step 1: 실패하는 E2E** `tests/e2e/photo-import.spec.ts`(`page.route("**/api/omr**")`로 서버 흉내, 응답은 Task 2 픽스처 MusicXML):
  - `사진 2장 → 동의 → 진행 → 나란히 확인 → 만들기`: 입력 `악보 사진·PDF`에 PNG 2장, 썸네일 2개, 순서 바꾸기 버튼으로 2번을 1번으로, `보내고 인식하기` 누르기 전 요청 0회, 동의 창 문구 일치, 진행 "2/2쪽", ② 단계 `import-photos`에 썸네일 2개와 `import-preview`가 함께 보임, 보고서에 "빈 마디 1개를 지웠습니다", 제목 기본값 `사진 악보 `로 시작, 만들기 → 편집기 URL.
  - `동의 취소`: 요청 0회, ① 단계 그대로.
  - `쪽 하나 실패 → 빼고 계속`: 두 번째 요청 500 → 그 쪽에 "다시 시도"·"빼기", 빼기 → 다음 가능.
  - `11장 고르면 거절`: "한 번에 10쪽까지" 안내, 요청 0회.
  - `429`: "잠시 뒤 다시 시도해 주세요".
  - `인식 중 취소`: 진행 중 "취소" → 남은 요청 없음, ① 단계로.
- [ ] **Step 2: 실패 확인** — `npx playwright test tests/e2e/photo-import.spec.ts`. Expected: 입력 없음으로 FAIL.
- [ ] **Step 3: 구현** — PhotoPicker(고르기·썸네일 `URL.createObjectURL`(떠날 때 revoke)·순서·빼기·10쪽 상한·PDF면 `pdfPageCount`로 쪽 수 확인·동의 창·진행·취소·쪽별 재시도/빼기) → `joinImportedPages(성공한 쪽들)` → `onRecognized`. ImportFlow는 `format: "photo"`, `fileTitle: 사진 악보 YYYY-MM-DD`로 기존 review로.
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS. PDF 4 MB 초과 선택 시 "쪽을 나눠 사진으로 올려 주세요"(요청 0회)도 이 파일에 한 테스트로 넣는다. 접근성: 기존 AXE 검사가 `/import`를 훑으면 위반 0.
- [ ] **Step 5: 문서 갱신**(위 Docs 목록) — 실제 검증 수치로.
- [ ] **Step 6: 전체 검증** — `npm run typecheck && npm run lint && npm run test && npm run check:architecture && npm run build && npm run test:e2e` + `.venv-omr/bin/pytest omr/tests -q`. Expected: 모두 통과. 결과를 TASKS §65에 적는다.

### Task 5: 배포 확인 (사용자 승인 후에만)

- [ ] **Step 1:** 사용자에게 Preview 배포 승인을 묻는다(공개 main 푸시 아님). 승인 시 Preview 배포.
- [ ] **Step 2:** Preview에서 `twinkle.png`·`omr-samples` 1장으로 실제 인식, 콜드/웜 시간·함수 크기·CPU 시간 기록(TASKS §65, 스펙 §9).
- [ ] **Step 3:** 사용자 승인 시 Vercel Firewall 속도 제한 규칙(`/api/omr`, IP당 10분 30회)과 예산 알림 설정.
- [ ] **Step 4:** 사용자가 "커밋·푸시"를 요청하면 운영 반영. Python 함수가 같은 프로젝트에서 안 되면 멈추고 대안(별도 Python 서버)을 사용자에게 묻는다(스펙 §11-2).

## 계획 단계 판단(스펙과 다른 점)

- 스펙 §8 "개인정보 처리 안내 화면에 한 단락": 앱에 그런 화면이 없다 → 동의 창·① 단계 안내 문구로 대신하고, 공개 출시용 개인정보 페이지는 기존 과제(ARCHITECTURE Compliance)로 남긴다. TASKS에 기록.
- pypdfium2는 homr가 이미 의존해 따로 넣지 않는다.
