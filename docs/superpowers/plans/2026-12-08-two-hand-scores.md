# 양손 악보 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 두 단 악보를 오른손·왼손·화음까지 가져와 함께 조를 바꾸고, 25현 가야금·피아노 양손 악보로 만들어 편집·재생·내보낸다.

**Architecture:** 손마다 Part 하나, `handGroup`으로 묶는다. 한 손 안에서 시작과 길이가 같은 음표들이 화음이다. 손 정보가 없는 악보는 지금 코드 경로를 그대로 지난다.

**Tech Stack:** TypeScript, Next.js 16.4.6, VexFlow 5, Tone.js, Vitest, Playwright. 새 의존성 없음.

**Spec:** `docs/superpowers/specs/2026-12-06-two-hand-scores-design.md` (사용자 승인 2026-12-08)

## Global Constraints

- **2026-12-08 갱신: v4는 ADR-012(원본과 똑같이)가 먼저 썼다. 이 계획의 "v4/schemaVersion 4"는 모두 v5, "3 → 4"는 "4 → 5"로 읽는다.**
- schemaVersion 4. v1–v3은 읽을 때 손 정보 없이 올린다. IndexedDB DB2·revision/CAS·Tombstone은 그대로.
- Domain은 브라우저·React·Tone·VexFlow·IndexedDB에 의존하지 않는다.
- 양손 악기는 `gayageum-25`, `piano`뿐. 그 밖의 악기는 위 선율 한 줄.
- 버리거나 바꾼 음은 "가져오면서 바뀐 점"에 적는다. 말없이 버리지 않는다.
- 기존 테스트 삭제·skip·기대값 약화 금지. schemaVersion 숫자 기대는 3 → 4로만 바꾼다.
- 커밋·푸시·배포는 사용자가 요청할 때만 한다. 아래 "확인점"은 커밋이 아니라 전체 단위 테스트 통과다.
- 화면 문구는 한국어.

## 설계 문서에서 구체화한 것

- **음자리표:** 설계 §5는 음자리표 명령도 두 손에 함께 적용한다고 했지만, 두 단에 같은 음자리표가 들어가면 §6.4의 큰보표와 맞지 않는다. 오른손 `treble`, 왼손 `bass`로 고정하고 손 묶음에 `SetClef`가 오면 거절한다. 「자바자이브」 원본은 아래 단도 높은음자리표지만, 소리는 같고 표기만 달라진다.
- **화음 길이 바꾸기:** 화음 한 음의 길이를 바꾸면 화음 전체가 바뀐다. 한 음만 바뀌면 화음 규칙(같은 길이)이 깨지기 때문이다.
- **악기 바꾸기:** 양손 악보를 한 줄 악기로 바꾸는 `SetInstrument`는 거절한다. 왼손을 말없이 버릴 수 없다.

## Review Focus

- 한 손이 먼저 끝나거나 비어 있는 악보: 재생과 "악보 끝에 입력"이 긴 손 기준 길이를 지키고, 빈 손은 자기 끝에서 입력된다. (Task 2, 4)
- 마디를 넘는 화음: 음마다 나뉘어 붙임줄이 서로 엉키지 않는다. (Task 2)
- 같은 음을 화음에 두 번 넣기: 거절하고 이유를 보인다. (Task 1, 7)
- 왼손에만 음이 있는 마디(「자바자이브」 1–4마디): 오른손에 온쉼표가 보이고 간격이 무너지지 않는다. (Task 3)
- 가져온 뒤 "위 선율만"으로 바꿨다가 다시 양손으로: 고른 조와 제목이 남고 음 수가 처음과 같다. (Task 6)

---

### Task 1: 저장 형식 v4와 손 묶음

**Files:**
- Create: `src/domain/score/hands.ts`, `tests/unit/hands.test.ts`
- Modify: `src/domain/score/{types,constants,validate,serialize,create,instruments,index}.ts`
- Test: `tests/unit/{hands,serialize,score-validation}.test.ts`

**Interfaces (Produces):**
```ts
type Hand = "right" | "left";                       // types.ts
interface Part { hand?: Hand; handGroup?: string }  // 둘 다 있거나 둘 다 없다
interface HandPair { right: Part; left: Part }
function handPairOf(score: Score, partId?: string): HandPair | null;   // partId 없으면 첫 묶음
function groupPartIds(score: Score, partId: string): string[];         // 묶음이면 [right, left], 아니면 [partId]
function chordGroups(events: readonly ScoreEvent[]): ScoreEvent[][];   // 시작 순, 화음 안은 낮은 음부터
function supportsTwoHands(id: InstrumentId): boolean;                  // instruments.ts
function createTwoHandScore(input: Parameters<typeof createEmptyScore>[0]): Score; // 파트 [오른손, 왼손]
```

- [ ] **Step 1: 실패하는 테스트**
  - `v3 한 줄 악보는 v4로 오르고 파트 내용이 같다`: `deserializeScore(v3)` → `migrated: true`, `schemaVersion 4`, `"hand" in part === false`.
  - `양손 악보는 저장·읽기 왕복에서 같다`.
  - `손 묶음 검사`: 한 손뿐, 같은 손 둘, `instrument`·`keySignature`·`timeSignature`·마디 수가 다름 → 각각 `INVALID_HAND_GROUP`.
  - `같은 시작·같은 길이 음표는 화음으로 허용한다`; 길이만 다름, 음표+쉼표 겹침 → `OVERLAPPING_EVENTS`; 같은 MIDI 둘 → `DUPLICATE_CHORD_PITCH`.
  - `손 정보가 없는 파트의 화음은 지금처럼 OVERLAPPING_EVENTS`.
  - `supportsTwoHands`: `piano`·`gayageum-25`만 true.
- [ ] **Step 2:** `npx vitest run tests/unit/hands.test.ts` → FAIL(모듈 없음)
- [ ] **Step 3: 구현.** `MIGRATABLE_SCHEMA_VERSIONS = [1, 2, 3]`. 화음은 `part.hand`가 있을 때만 허용한다. `hasNestedScoreShape`는 `hand`·`handGroup`이 문자열이거나 없음을 본다.
- [ ] **Step 4:** `npx vitest run` → 전체 통과(확인점)

### Task 2: 편집 명령

**Files:**
- Modify: `src/domain/commands/{apply,types}.ts`, `src/domain/score/{tie,selection,clipboard}.ts`, `src/application/{append-note,clipboard}.ts`
- Test: `tests/unit/hand-commands.test.ts` (새 파일)

**Interfaces:**
- Consumes: Task 1의 `groupPartIds`, `chordGroups`
- Produces:
```ts
// AddMeasure에 pairedMeasureId?: string, PasteEvents에 pairedMeasureIds?: readonly string[] (반대 손의 새 마디 id)
selectScoreRange(score, range, partId?)   selectMeasureRange(score, first, last, partId?)
copyScoreRange(score, range, partId?)     planCut(score, range, partId?)   planDeleteRange(score, range, partId?)
planChordNote(score, { partId, pitch, id, beforeTick?: number }): AppendNotePlan  // append-note.ts
```
`partId`가 없으면 첫 파트(지금과 같음).

- [ ] **Step 1: 실패하는 테스트**
  - `조·박자·악기 명령은 두 손에 함께 적용되고 Undo 한 번에 돌아간다`.
  - `SetClef는 손 묶음에서 INVALID_CLEF`, `SetInstrument("trumpet-bb")는 손 묶음에서 INVALID_INSTRUMENT`.
  - `AddMeasure·끝 입력·붙여넣기로 생긴 마디는 두 손에 함께 생기고 id가 다르다`; 묶음인데 짝 id가 없으면 실패하고 악보는 그대로.
  - `planChordNote는 커서 앞 음과 같은 시작·길이로 더한다`; 앞에 음이 없으면 "화음을 더할 음이 없습니다. 먼저 음을 넣어 주세요."; 같은 음이면 "이미 화음에 있는 음입니다."
  - `마디를 넘는 화음은 음마다 나뉘고 붙임줄은 같은 음끼리만 잇는다`: C4+E4 2분음표를 4박에서 시작 → 이벤트 4개, 타이 2개, 양 끝 MIDI 같음.
  - `ResizeNote는 화음 전체 길이를 바꾸고 뒤 화음을 흩뜨리지 않는다`; `DeleteEvent는 그 음만 지운다`.
  - `왼손 구간을 자르면 오른손은 그대로다`; `화음이 든 구간을 복사해 붙이면 음 수가 같다`.
  - `빈 왼손에 끝 입력하면 0 tick에 들어간다`(오른손에 음이 있어도).
- [ ] **Step 2:** `npx vitest run tests/unit/hand-commands.test.ts` → FAIL
- [ ] **Step 3: 구현.** `resizeNote`·`arrangeFollowing`은 이벤트 대신 `chordGroups` 단위로 옮긴다. `cutEvents`의 "첫 파트만" 검사는 "있는 파트"로 바꾼다. `findTieIssues`는 화음에서 같은 음높이끼리 이어졌는지 본다.
- [ ] **Step 4:** `npx vitest run` → 전체 통과(확인점)

### Task 3: 큰보표에 양손과 화음 그리기

**Files:**
- Modify: `src/domain/score/{notation,written-pitch}.ts`, `src/adapters/vexflow/{renderScore,staffLayout,printRows}.ts`, `src/features/score-editor/StaffView.tsx`
- Test: `tests/unit/two-hand-rendering.test.ts` (새 파일), `tests/unit/staff-layout.test.ts`

**Interfaces:**
- Consumes: `handPairOf`, `chordGroups`
- Produces: `NotationFragment.chord: boolean`(화음의 둘째 음부터 true). `planStaffRows`는 손마다의 마디 배열을 받는 `planPairedRows(right, left, options): StaffRowPlan[]`를 더한다(마디 폭은 두 손 가운데 넓은 쪽). `staffRowGeometry(score, labelMode)`로 인수를 바꾼다.

- [ ] **Step 1: 실패하는 테스트**
  - `화음은 StaveNote 하나에 key가 여러 개`: 왼손 G3+D4 → `getKeys()`가 `["g/3", "d/4"]`.
  - `오른손은 위 단(treble), 왼손은 아래 단(bass)에만 그린다`: 왼손의 C5도 아래 단.
  - `같은 tick의 두 손 음은 같은 x`: 오른손 8분 8개와 왼손 4분 4개에서 0·960·1920·2880의 x 차이 1px 이하.
  - `한 손만 빈 마디에는 온쉼표를 그리고 data-event-id는 없다`(Score에는 넣지 않음).
  - `화음의 음마다 data-event-id로 고를 수 있다`: 음표 머리 요소마다 자기 id.
  - `손 정보가 없는 25현 악보는 지금처럼 높이로 단을 나눈다`(`grand-staff-rendering` 그대로 통과).
  - `왼손 음만 바꾸면 그 줄만 다시 그린다`(줄 캐시 서명에 왼손 포함).
  - `붙임줄·음이름·누름 표시가 화음의 음마다 붙는다`.
- [ ] **Step 2:** `npx vitest run tests/unit/two-hand-rendering.test.ts` → FAIL
- [ ] **Step 3: 구현.** 손마다 `Voice` 하나를 같은 `Formatter`로 맞추고(`joinVoices`는 손마다, `format`은 함께) 각 단에 그린다. `Accidental.applyAccidentals`는 손마다 따로 부른다. `renderScore.ts`가 더 커지지 않게 음표 만들기를 `src/adapters/vexflow/staffNotes.ts`로 뺀다.
- [ ] **Step 4:** `npx vitest run` → 전체 통과. 「자바자이브」 양손을 실제 브라우저에서 그려 원본과 눈으로 비교(확인점)

### Task 4: 재생과 내보내기

**Files:**
- Modify: `src/domain/score/playback.ts`, `src/adapters/tone/playback.ts`, `src/adapters/musicxml/writer.ts`, `src/adapters/midi/smf.ts`
- Test: `tests/unit/{two-hand-playback,two-hand-export}.test.ts` (새 파일)

**Interfaces:** Consumes `handPairOf`, `NotationFragment.chord`. 공개 서명은 바꾸지 않는다.

- [ ] **Step 1: 실패하는 테스트**
  - `playbackEndTick은 더 늦게 끝나는 손 기준`; `activeNoteIds에 두 손과 화음의 음이 모두 있다`.
  - `재생은 두 손의 음을 모두 예약한다`: 오른손 1음 + 왼손 2음 화음 → 같은 시각 `triggerAttackRelease` 3번. 손 정보 없는 악보는 지금의 `Tone.Synth`를 그대로 쓴다.
  - `MusicXML은 한 파트 두 단`: `<part ` 1개, `<staves>2</staves>`, 마디마다 `<backup><duration>3840</duration></backup>`, 왼손 `<voice>2</voice><staff>2</staff>`, 화음 둘째 음에 `<chord/>`. 기존 XSD 검사(`xmllint`) 통과.
  - `MusicXML을 쓰고 다시 읽으면 손마다 음 높이·시작·길이가 같다`.
  - `MIDI는 손마다 트랙`: 지휘 트랙 + 2, 트랙 이름 "오른손"·"왼손", 두 손 채널 다름.
- [ ] **Step 2:** 두 파일 실행 → FAIL
- [ ] **Step 3: 구현.** 양손이면 `Tone.PolySynth(Tone.Synth)`, 소리가 겹쳐 깨지지 않게 volume -8.
- [ ] **Step 4:** `npx vitest run` → 전체 통과(확인점)

### Task 5: 두 단을 손으로 나누고 악보 만들기

**Files:**
- Create: `src/domain/score/hand-extract.ts`, `tests/unit/hand-extract.test.ts`
- Modify: `src/domain/score/{melody-extract,instrument-fit,index}.ts`, `src/application/score-import.ts`, `src/features/score-import/notices.ts`
- Test: `tests/unit/{hand-extract,score-import,import-notices,instrument-fit}.test.ts`

**Interfaces (Produces):**
```ts
interface HandsExtraction { ok: true; settings: MelodySettings; right: ClipboardPayload; left: ClipboardPayload;
  notices: ImportNotice[]; noteCount: { right: number; left: number } }
function canExtractHands(score: ImportedScore): boolean;  // 두 단, 화음, 또는 한 단짜리 파트 둘
function extractHands(score: ImportedScore, options?: { swap?: boolean; fallbackTitle?: string; rhythm?: ImportRhythmRule })
  : HandsExtraction | Extract<MelodyExtraction, { ok: false }>;
// ImportedScoreInput에 left?: ClipboardPayload. 있으면 clipboard가 오른손이다.
// InstrumentFit에 byHand: { right: Outside; left: Outside } | null
```
새 보고 코드 `CHORD_DURATIONS_EVENED`: "길이가 다른 화음 {n}개를 한 길이로 맞췄습니다{마디}".

- [ ] **Step 1: 실패하는 테스트**
  - 두 단 MusicXML: staff 1·2가 손으로 나뉘고 `LOWER_STAFF_DROPPED`·`CHORD_NOTES_DROPPED`가 없다.
  - 한 단짜리 파트 둘: 첫 파트가 오른손, `swap: true`면 반대.
  - MIDI 트랙 둘은 트랙으로, 트랙 하나는 60 이상이 오른손.
  - 화음 길이가 다르면 오른손은 가장 높은 음, 왼손은 가장 낮은 음의 길이로 맞추고 `CHORD_DURATIONS_EVENED`.
  - 앞 음이 끝나기 전에 시작하는 음: 앞 음(화음 전체)을 그 자리에서 끊고 `OVERLAP_TRUNCATED`. 둘째 음은 버리지 않는다.
  - 못갖춘마디 채우기는 두 손에 같은 만큼. 마디 수는 긴 손 기준으로 같다.
  - `buildImportedScore`(25현, Ab장조): 두 손의 이동 반음 수가 같고 두 손의 조표가 같다. `recommendTunings`의 누름 수가 두 손 합이다.
  - `buildImportedScore`에 `left`와 `trumpet-bb`를 주면 `ok: false`.
  - `analyzeInstrumentFit(...).byHand`가 왼손 낮음·오른손 높음을 따로 센다.
- [ ] **Step 2:** `npx vitest run tests/unit/hand-extract.test.ts` → FAIL
- [ ] **Step 3: 구현.** 박자·조·템포·못갖춘마디·붙임줄 합치기·16분 격자 맞춤은 `melody-extract.ts`에서 내부 함수로 빼서 두 추출이 함께 쓴다. `extractMelody`의 결과는 바뀌지 않는다.
- [ ] **Step 4:** `npx vitest run` → 전체 통과. 로컬 「자바자이브」 인식 결과로 왼손 127음이 남는지 확인하고, 줄었다면 보고 항목으로 모두 설명되는지 대조(확인점)

### Task 6: 가져오기 화면

**Files:**
- Modify: `src/features/score-import/ImportFlow.tsx`, `src/app/import/page.tsx`
- Create: `tests/fixtures/musicxml-import/two-hands.musicxml`(직접 쓴 4마디, 저작권 없음), `tests/e2e/two-hands.spec.ts`

**Interfaces:** Consumes Task 5 전부.

- [ ] **Step 1: 실패하는 E2E**
  - ② `canExtractHands`면 라디오 "양손으로 가져오기"(기본)와 "위 선율만". 요약에 "오른손 n음 · 왼손 n음". 파트 둘짜리 파일이면 "오른손·왼손 바꾸기".
  - ③ 12현 산조가야금을 고르면 "이 악기는 한 줄로 만듭니다"가 보이고 미리보기가 한 단. 25현으로 돌리면 다시 양손.
  - ③ 범위 밖 문구: "왼손 낮음 a · 높음 b, 오른손 낮음 c · 높음 d". 25현이면 조율 추천과 누름 수.
  - 양손 → 위 선율만 → 양손으로 바꿔도 제목·목표 조·음 수가 처음과 같다.
  - 만들기 → 편집기에 두 단, 새로고침 후 같다. 화면 ②③ axe 위반 0.
  - 한 줄 파일에는 라디오가 없고 기존 `import-flow.spec.ts`가 그대로 통과.
- [ ] **Step 2:** `npx playwright test two-hands` → FAIL
- [ ] **Step 3: 구현.** 시작 전에 `ui-craft` 스킬을 따르고 기존 `hb-*` 스타일을 쓴다.
- [ ] **Step 4:** `npx playwright test two-hands import-flow photo-import` → PASS(확인점)

### Task 7: 편집기

**Files:**
- Create: `src/features/score-editor/HandControls.tsx`
- Modify: `src/app/editor/[scoreId]/page.tsx`, `src/features/score-editor/{RangeSelect,ClipboardControls,ScoreSettings,StaffView,index}.ts*`, `src/features/transposition/{TransposeTool,InstrumentFitPanel}.tsx`, `src/features/audio-recording/RecordingPanel.tsx`, `src/features/export/PrintView.tsx`, `src/application/transcription.ts`
- Test: `tests/e2e/two-hands.spec.ts`

**Interfaces:**
- Consumes: `planChordNote`, `partId` 인수들, `groupPartIds`
- Produces: `HandControls({ hand, chord, onHand, onChord })`

- [ ] **Step 1: 실패하는 E2E** (양손 악보를 만든 뒤)
  - "오른손 · 왼손" 전환(기본 오른손). 왼손을 고르고 건반을 누르면 저장된 JSON의 왼손 파트에만 음이 는다.
  - "화음"을 켜고 건반을 누르면 앞 음과 같은 시작·길이로 더해지고, Undo 한 번에 그 음만 빠진다. 같은 음을 또 누르면 "이미 화음에 있는 음입니다."
  - 아래 단의 음을 누르면 왼손이 골라지고 편집·삭제가 왼손에 적용된다.
  - 구간 선택·잘라내기·붙여넣기는 고른 손에만 적용된다. 손을 바꾸면 선택이 풀린다.
  - 25현에서 한 손 3음 화음이 있으면 "한 손 3음 이상 화음 1곳 — 연주 가능 여부 확인".
  - 조 바꾸기 후보를 적용하면 두 손이 함께 옮겨지고 Undo 한 번에 돌아간다.
  - 허밍 녹음 확정은 고른 손에 들어간다. 음자리표 설정은 양손 악보에서 보이지 않고, 악기 목록은 25현·피아노만.
  - 인쇄 화면에 두 단. 휴대폰 폭(390px)에서 손 전환과 화음 버튼이 44px 이상.
  - 한 줄 악보에는 손·화음 버튼이 없다.
- [ ] **Step 2:** `npx playwright test two-hands` → FAIL
- [ ] **Step 3: 구현.** 편집 대상은 `activePart`(고른 손의 파트, 한 줄이면 `parts[0]`)로 모은다. 손과 화음 상태는 화면 상태이고 Score·저장에 넣지 않는다. `ui-craft`를 따른다.
- [ ] **Step 4:** `npx playwright test two-hands editor mobile-editor copy-paste cut range-selection` → PASS(확인점)

### Task 8: 전체 검증과 문서

**Files:** `docs/{TASKS,TEST_PLAN,MODULE_CONTRACTS,DATA_MODEL,DECISIONS,PRD,MANUAL_UAT_CHECKLIST}.md`, `CLAUDE.md`(schemaVersion 4)

- [ ] **Step 1:** `grep -rn "parts\[0\]" src` 결과를 하나씩 보고 남긴 이유(한 줄 전용, 공통 박자·조 읽기)를 확인한다. 이유가 없으면 해당 작업으로 돌아가 테스트부터 쓴다.
- [ ] **Step 2:** `npm run typecheck && npm run lint && npm run test && npm run check:architecture && npm run build` → 모두 통과
- [ ] **Step 3:** 배포용 빌드로 `npm run test:e2e` 전체 → 실패 0(개발 서버가 3010에 떠 있으면 다른 포트의 배포용 빌드로)
- [ ] **Step 4:** 실제 사진 「자바자이브」 → 양손 → 25현 → 만들기를 눈으로 확인하고 원본과 다른 점을 TASKS에 적는다.
- [ ] **Step 5:** ADR-012(손마다 파트, v4), UAT U-07(피아노 악보를 25현 양손으로 바꿔 연주자에게 보이기), 미검증 항목(Safari·실기기·청취)을 적는다.
