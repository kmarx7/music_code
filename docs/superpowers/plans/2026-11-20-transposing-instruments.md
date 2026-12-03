# 이조악기 악보 (악보 올리기 4단계) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 파트 악기로 이조악기(B♭ 트럼펫·클라리넷, 색소폰 4종, F 호른, A 클라리넷)나 C악기(플루트·바이올린)를 고르면 화면·인쇄·MusicXML이 기보음으로 나오고, 저장·재생·MIDI는 실제 소리로 남는다.

**Architecture:** 악기 프로필에 `transposition`을 더하고, Domain 순수 함수 `writtenScore(score)`가 그릴 때·내보낼 때만 기보음 Score를 만든다. `StaffView`·`PrintView`·MusicXML writer가 그 결과를 쓰고, 재생·MIDI·저장·편집 Command·음역 분석은 바뀌지 않는다. MusicXML reader는 `<transpose>`를 실제 소리로 되돌린다.

**Tech Stack:** TypeScript, React(Next.js App Router), VexFlow, Vitest, Playwright. 새 의존성 없음.

**Spec:** `docs/superpowers/specs/2026-11-20-transposing-instruments-design.md`

## Global Constraints

- Score schemaVersion 3 유지. `INSTRUMENT_IDS`에는 새 id를 **뒤에 덧붙이기만** 한다(기존 값 순서·이름 불변).
- 저장된 Score의 음높이·조표는 언제나 실제 소리. "실제 소리로 보기"는 UI 상태이며 Score·JSON·저장 이력에 넣지 않는다.
- Domain은 브라우저·React·Tone·VexFlow·IndexedDB를 쓰지 않는다. application은 adapters를 import하지 않는다. 다른 feature의 index 아닌 파일 import 금지.
- 음역은 출처(교재·공개 참고 자료, 읽은 날짜)를 `docs/INSTRUMENTS.md`에 적은 값만 넣는다. 출처 없으면 `verified: false`, `range: null`.
- 문구(정확히): 악기 줄 "실제 소리보다 {음정} 높게 적음", 토글 "실제 소리로 보기", 입력 안내 "건반은 실제 소리입니다", 읽기 보고 "이조악기 파트라 실제 소리로 바꿔 읽었습니다".
- 커밋은 사용자 요청 시에만.

## Review Focus

1. 악기를 트럼펫 → 피아노로 되돌리면 원래 악보와 완전히 같다(누적 이동 없음). (Task 1 `writtenScore leaves the stored score untouched`)
2. 실제 B장조·C#장조처럼 옮긴 조표가 7개 이상 → 이명동음 조, 음도 그 조 철자. 철자가 불가능한 음(겹올림 넘침)은 그 파트를 실제 소리로 그리고 실패를 알린다. (Task 1)
3. 트럼펫을 골라도 재생·MIDI는 실제 소리. (Task 2 `MIDI stays at sounding pitch`)
4. 기보음 화면에서 건반 C4를 누르면 저장은 C4(MIDI 60), 오선엔 D4. (Task 3 E2E)
5. 테너·바리톤 색소폰(실제 소리 대부분 C4 아래)도 높은음자리표로 그린다(낮은음자리표 추천 금지). (Task 1)

---

### Task 1: 악기 프로필과 기보음 계산 (Domain)

**Files:** Modify `src/domain/score/constants.ts`(`INSTRUMENT_IDS` 끝에 `"trumpet-bb"`, `"clarinet-bb"`, `"sax-soprano"`, `"sax-alto"`, `"sax-tenor"`, `"sax-baritone"`, `"horn-f"`, `"clarinet-a"`, `"flute"`, `"violin"`), `src/domain/score/instruments.ts`, `src/domain/score/instrument-fit.ts`, `src/domain/score/index.ts`; Create `src/domain/score/written-pitch.ts`, `tests/unit/written-pitch.test.ts`; Modify `docs/INSTRUMENTS.md`(서양 악기 절: 기보 음역·출처·날짜).

**Interfaces — Produces:**
- `InstrumentProfile.transposition: { semitones: number; diatonicSteps: number; label: string | null }` — 실제 소리 → 기보음. 기존 악기는 `{0, 0, null}`. 값은 스펙 §3.2 표. `label`은 "장2도"·"장9도"·"장6도"·"장6도 + 한 옥타브"·"완전5도"·"단3도", 0이면 null.
- 새 악기 `clefs: ["treble"]`, `grandStaff: false`, `listed: true`. `range`는 실제 소리 MIDI, `range.label`은 기보 음역 철자(예: "F#3–C6").
- `isTransposingInstrument(id: InstrumentId): boolean`
- `writtenKeySignature(key: KeySignature, instrument: InstrumentId): TransposeResult<KeySignature>`
- `writtenScore(score: Score): { score: Score; failedPartIds: readonly string[] }` — 파트마다 음·조표를 옮기고, 그 악기의 `clefs`가 하나면 그 음자리표로 그린다. id·타이·마디·메타데이터 보존, 입력 불변, 이조 없는 파트는 같은 객체.
- 이명동음 규칙: 옮긴 조의 `fifths = concert.fifths + 7·semitones − 12·diatonicSteps`(옥타브는 상쇄; 구현은 엔진 결과로 확인해도 된다)가 6보다 크면 `diatonicSteps + 1`, −6보다 작으면 `diatonicSteps − 1`로 다시 옮긴다(반음 수는 그대로).
- `analyzeInstrumentFit`의 `suggestedClef`: 프로필 `clefs`가 하나면 그 값, 아니면 지금 규칙.

- [ ] Tests (`written-pitch.test.ts`): 10개 악기 각각 실제 C4·C장조 → 기보 (트럼펫 D4·D장조, 테너 D5·D장조, 알토 A4·A장조, 바리톤 A5·A장조, 호른 G4·G장조, A클라리넷 E♭4·E♭장조, 플루트 C4·C장조); `enharmonic key when the written key needs seven accidentals` 실제 B장조 → 트럼펫 D♭장조, 음 B4 → D♭5(C#5 아님); 실제 A단조 → 알토 F#단조; `writtenScore leaves the stored score untouched`(입력 deepEqual 불변, 피아노 파트 같은 객체, id·ties 같음); 표현 불가 음 → `failedPartIds`에 그 파트, 그 파트는 실제 소리; `tenor and baritone sax suggest treble`; 기존 `instrument-fit`·`instruments` 테스트 통과(새 악기가 `selectableInstruments`에 출처 있는 것만).
- [ ] 음역 출처 조사 → `docs/INSTRUMENTS.md`에 기록 → 프로필에 넣기.
- [ ] Run → FAIL; implement; run → PASS; typecheck·architecture.

### Task 2: MusicXML 쓰기·읽기의 이조

**Files:** Modify `src/adapters/musicxml/writer.ts`, `src/adapters/musicxml/reader.ts`, `src/domain/score/import-model.ts`(`ImportedPart.readAsConcert?: boolean`), `src/domain/score/melody-extract.ts`(보고 코드 `TRANSPOSED_PART_READ`), `src/features/score-import/notices.ts`; tests `tests/unit/musicxml-writer*.test.ts`(기존 파일에 추가), `musicxml-reader.test.ts`, `score-import.test.ts`, `import-notices.test.ts`, `midi*.test.ts`; fixture `tests/fixtures/musicxml-import/trumpet-transposed.musicxml`, `tenor-sax-transposed.musicxml`(직접 쓴 짧은 곡).

**Interfaces — Consumes:** Task 1 `writtenScore`, `getInstrumentProfile().transposition`.
- writer: `writtenScore` 결과를 쓰고, 이조 파트 첫 `<attributes>`에 `<transpose><diatonic>-d</diatonic><chromatic>-c</chromatic>[<octave-change>-o</octave-change>]</transpose>` (o = 옥타브 수, d·c는 옥타브를 뺀 나머지; 트럼펫 `-1/-2`, 테너 `-1/-2/-1`, 바리톤 `-5/-9/-1`). `writtenScore` 실패 파트는 실제 소리로 쓰고 `<transpose>` 없음.
- reader: `attributes/transpose`(`chromatic`, `diatonic`, `octave-change`, `double` = 한 옥타브 더 아래)를 읽어 그 시점 이후 음과 같은 `attributes` 이후 조표를 실제 소리로 되돌린다. `diatonic`이 없으면 반음 수에서 가장 가까운 음이름 단계로. 되돌린 파트는 `readAsConcert: true`.

- [ ] Tests: `round trip of a B♭ trumpet part`(25현 왕복 테스트 방식: 내보내기 → 음 D4·`<fifths>2`·`<transpose>` 포함 → 다시 읽기·만들기 → 원래 C4·C장조); 테너 `octave-change`; 외부 fixture 트럼펫 → 실제 소리·보고 1줄; `MIDI stays at sounding pitch`(트럼펫 파트의 `writeMidi` 바이트가 피아노 파트와 같음); 피아노 MusicXML 출력 바이트 불변.
- [ ] Run → FAIL; implement; run → PASS.

### Task 3: 화면·E2E·문서

**Files:** Modify `src/features/score-editor/StaffView.tsx`(prop `concertPitch?: boolean`, 기본 false면 `writtenScore`로 그림; 실패 파트가 있으면 오선 아래 안내 1줄), `src/app/editor/[scoreId]/page.tsx`(이조 파트일 때 악기 줄 "{악기} · 실제 소리보다 {label} 높게 적음 · 악보 조 {기보 조} (실제 소리 {조})", 토글 "실제 소리로 보기", 입력 영역 "건반은 실제 소리입니다"), `src/features/export/PrintView.tsx`(늘 기보음, 악기 이름 줄에 같은 음정 문구), `src/features/score-import/ImportFlow.tsx`·`src/features/transposition/TransposeTool.tsx`(결과 미리보기 옆 기보 조 "악보에는 {조}"); `tests/e2e/transposing-instruments.spec.ts`(새 파일); docs TASKS §63, TEST_PLAN, MODULE_CONTRACTS, PRD, `MANUAL_UAT_CHECKLIST.md`(연주자가 출력 악보로 연주 1항목).

**Interfaces — Consumes:** Task 1 `writtenScore`, `writtenKeySignature`, `isTransposingInstrument`, `getInstrumentProfile().transposition.label`.

- [ ] E2E: `piano MusicXML becomes a B♭ trumpet score` 피아노 fixture 올리기 → ③ B♭ 트럼펫 → 만들기 → 악기 줄에 "장2도"·"악보 조 D장조" → "실제 소리로 보기" 켜면 줄이 실제 소리 기준 → 새로고침 후 토글 꺼짐 → MusicXML 내보내기 다운로드에 `<transpose>`·`<fifths>2</fifths>`, JSON 백업에 토글 흔적 없음; `keys enter at sounding pitch` 건반 C4 → JSON 백업 MIDI 60; 인쇄 화면 악기 줄; 기존 E2E 전체 통과.
- [ ] Run → FAIL; implement; full validation (typecheck, lint, test, check:architecture, build, test:e2e); docs.
