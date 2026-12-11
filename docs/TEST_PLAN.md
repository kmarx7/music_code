# TEST_PLAN.md — 검증 계획과 Phase 0 실행 기록

- 작성일: 2026-11-07
- 작업 ID: P0-01 / P0-07 / P0-08
- 원칙: 실패한 테스트를 무시·삭제하지 않는다. 실행하지 않은 검증을 통과로 기록하지 않는다.

## 1. 검증 계층

| 계층 | 범위 | 도구 | Phase 0 상태 |
|---|---|---|---|
| Domain 단위 | 음정/시간/마디/중첩/ID 불변식 | Vitest | ✅ 실행 |
| Command 단위 | 편집 성공/실패, 원본 불변 | Vitest | ✅ 실행 |
| 히스토리 단위 | Undo/Redo, 실패 시 보존, redo 무효화 | Vitest | ✅ 실행 |
| 아키텍처 | 레이어·순환·전역·private import·중복 모델 | dependency-cruiser + check-boundaries | ✅ 실행 |
| 정적 검사 | 타입·린트 | tsc, eslint | ✅ 실행 |
| 빌드 | 프로덕션 빌드 | next build | ✅ 실행 |
| 통합 | store/port 연결 (단일 Score 소유자) | Vitest | ✅ 실행 |
| 직렬화 | round-trip, 손상/미지원 버전 | Vitest | ✅ 실행 |
| 브라우저 E2E | 기존 41종 유지 | Playwright(Chromium, 프로덕션 빌드) | c0e3951 사용자 Mac 41/41 통과. Phase 2-1 순수 도메인 단계는 미실행 |
| 오디오/내보내기 | 채보·PDF/MIDI/MusicXML | - | ⏳ Phase 4/5 |

## 2. 단위·통합 테스트 목록 (최신 실행 결과: 34 파일 / 507 통과; Phase 2-1은 §23, 2-2는 §24)

### `tests/unit/music-theory.test.ts` (5)
- 자연음 MIDI 매핑(C4=60, D4=62, E4=64, G4=67, C3=48)
- 임시표(F#4=66, Bb4=70)
- `createPitch` 일관성
- letter / fixed-Do 라벨(C4→"C4", F#4→"F#4", C4→"도", F#4→"파#")
- `TICKS_PER_QUARTER === 960`

### `tests/unit/score-validation.test.ts` (8)
- 4/4 = 3840 tick, 6/8 = 2880 tick
- 네 음 fixture는 위반 0
- 중복 ID / 중첩 / 0 길이 / 마디 경계 초과 / MIDI 범위 / 표기-MIDI 불일치 각각 검출

### `tests/unit/commands.test.ts` (10)
- AddNote 성공·원본 불변·중복 ID 거부·중첩 거부·없는 마디
- UpdateNote 음정/길이 변경·표기 불일치 거부·없는 note
- DeleteEvent·InsertRest

### `tests/unit/edit-session.test.ts` (5)
- 성공 편집 기록 + undo/redo
- 실패 명령 시 session 동일 참조 유지
- 새 편집 후 redo branch 제거
- 히스토리 없을 때 undo/redo no-op
- 과거 스냅샷 불변

### `tests/unit/serialize.test.ts` (5)
- 유효 Score round-trip 동등성
- 잘못된 JSON 거부
- Score 형태 아님 거부
- 미지원 schemaVersion 거부
- 손상 Score(0 길이) 거부 + 검증 코드 포함

### `tests/unit/score-store.test.ts` (5)
- 초기 null → init 후 세션
- 명령 적용 + 히스토리 기록
- 실패 명령 시 상태 동일 참조 유지
- undo/redo
- 변경 시에만 구독자 알림(구독 해제 후 미알림)

### `tests/unit/piano-keys.test.ts` (3)
- 88건반(21–108), 흰건 52 / 검건 36
- MIDI → 표기 일관성(60=C4, 61=C#4, 21=A0, 108=C8)
- 컴퓨터 키 매핑(흰건/임시표, 대소문자, 미지정 키 null)

### `tests/unit/append-note.test.ts` (5)
- 첫 음표 tick 0 / measure 0, provenance=piano
- 순차 추가(두 번째 tick 960)
- 마디가 차면 다음 마디로 이동(tick 3840, m:1)
- 악보가 가득 차면 거부
- 잘못된 길이 거부

### `tests/unit/score-library.test.ts` (4) — Phase 1-A
- 없는 악보는 생성 후 저장(`created: true`), 기존 악보는 재사용(`created: false`)
- 제목 지정 생성, 목록 조회 (`tests/fixtures/memory-repository.ts` 사용)

### `tests/integration/score-repository.test.ts` (6) — Phase 1-A
- 저장/로드 동등성, 없는 ID → null, `updatedAt` 내림차순 목록, 삭제
- 손상 레코드는 무시(덮어쓰지 않음), 미지원 `schemaVersion` 거부
- `fake-indexeddb`로 Node에서 IndexedDB 어댑터 실행(테스트 전용 dev 의존성)

### `tests/unit/commands-resize.test.ts` (7) — Phase 1-B
- `AddMeasure`: 마디 추가(index/id) 및 중복 ID 거부
- `ResizeNote`: 마디 내 여유 시 성공, 경계 초과 시 다음 마디로 리플로우(전체 검증 통과)
- 마지막 마디 용량 부족 → `MEASURE_CAPACITY_EXCEEDED`
- 단축 시 뒤 이벤트 압축, 잘못된 길이/없는 note 거부

### 타이(Phase 1-D) — `tests/unit/tie-*.test.ts` (33) + `serialize.test.ts` (+2)

`tests/unit/tie-split.test.ts` (8)
- 4/4 마지막 박(2880)에서 시작하는 2박 음 → 2 세그먼트 + 타이 1개(2880·960 / 3840·960)
- 두 마디 이상 지속(5760) → 3 세그먼트 + 타이 2개
- 단일 음가로 표기 불가한 길이(3600) → 3360 + 240으로 분해해 타이 연결
- 마디에 들어가는 모든 표기가능 음가(점 포함)는 1 세그먼트
- 마디보다 긴 음가(5760)는 여러 마디로 분할
- 표기 불가 길이(1000) → `NOT_NOTATABLE`, 마지막 마디 초과 → `OUT_OF_MEASURES`, 길이 0 → `INVALID_DURATION`

`tests/unit/tie-validation.test.ts` (9)
- 유효 체인 통과, 미존재 참조, 자기 참조, 중복 링크, 시간 비연속, 음높이 불일치, 분기, 순환, ties 비배열

`tests/unit/tie-playback.test.ts` (6)
- `chainIdsOf`: 어느 세그먼트에서도 순서 있는 체인, 없는 ID는 `[]`, 타이 없으면 자기 자신 1개
- `mergeTiedNotes`: 2세그먼트/3세그먼트 체인 → **1개 지속음**(중복 어택 없음), 타이 없는 음표는 개별 유지

`tests/unit/tie-commands.test.ts` (10)
- 마디를 넘는 `AddNote` 성공·검증 통과, 마지막 마디 초과 → `MEASURE_CAPACITY_EXCEEDED`, 시작 위치가 마디 밖 → `MEASURE_NOT_FOUND`
- 세그먼트 삭제 시 링크 제거, 음높이 변경은 체인 전체 적용, 위치·길이 패치 → `TIE_EDIT_UNSUPPORTED`
- 길이를 줄여 1세그먼트로 복귀, continuation 세그먼트 resize로 논리 음표 재구성
- 직렬화 round-trip에서 ties 보존, Undo/Redo에서 타이 데이터 복원·재적용

`tests/unit/serialize.test.ts` (7, +2)
- v2 문서 ties round-trip, **v1 문서 → v2 마이그레이션**(`ties: []`, `migrated: true`)

## 3. 실행 명령과 결과 (2026-11-07)

```bash
npm run typecheck        # exit 0
npm run lint             # exit 0
npm run test             # exit 0  (15 파일 / 101 통과)
npm run check:architecture  # exit 0 (43 modules / 105 deps, 위반 0)
npm run build            # exit 0
npm run test:e2e         # exit 0  (4 통과, Chromium / 프로덕션 빌드)
```

## 4. 아키텍처 검사기 자기검증 (의도적 위반 → 탐지 → 제거)

임시 fixture를 `src/domain/__arch_violation__`, `src/features/{alpha,beta}` 에 만들고
검사를 실행한 뒤 **삭제**했다. 관측 결과:

| # | 의도적 위반 | 검사 규칙 | 관측 결과 |
|---|---|---|---|
| 1 | domain → application import | `domain-no-outer-layers` | error 1건, depcruise exit 2 |
| 2 | domain → `react` import | `domain-no-runtime-libraries` | error 1건(수정 후) |
| 3 | domain에서 `window` 사용 | `domain-runtime-global` | 위반 1건, check-boundaries exit 1 |
| 4 | feature beta → alpha private 파일 | `feature-private-import` | 위반 1건 |
| 5 | domain 밖에서 `interface Score` 선언 | `canonical-type-outside-domain` | 위반 1건 |
| 6 | domain 내부 순환 import(a↔b) | `no-circular` | error 1건 |

- 관측: depcruise 3 errors(1+2+6 통합 시) / check-boundaries 3 violations, 각각 non-zero exit.
- 조치: fixture 전체 삭제 후 재실행 → **위반 0** 확인.
- 교훈: depcruise `exclude`에 `^node_modules/`를 넣으면 npm 의존성이 크루즈에서 빠져
  런타임 라이브러리 규칙이 무력화된다. 현재 설정은 `exclude`에서 node_modules를 제외하지 않고
  `doNotFollow`만 사용한다.

## 5. 브라우저/실기기 테스트

### 5.1 Phase 1 슬라이스 수동 검증 (2026-11-07, 데스크탑 Chromium/agent-browser)

| 항목 | 결과 |
|---|---|
| `/editor/demo-score` 로드 | ✅ 제목·툴바·악보·건반·음표 목록 렌더 |
| VexFlow 악보 | ✅ SVG 생성(음자리표·4/4·마디·음표·덧줄). 1차 스크린샷 육안 확인은 실패했으나, DOM/SVG 확대 확인으로 음표 2개 렌더 확인 |
| 건반 클릭 입력 | ✅ C4 클릭 → 음표 1개 + 라벨 "C4" |
| Undo / Redo | ✅ 1 → 0 → 1 |
| 재생 토글 | ✅ 클릭 직후 "Stop", 약 0.8초 뒤 자동 "Play" 복귀(Tone.js 15.1.22 로드 확인) |
| 아키텍처 가드레일 | ✅ 실제 위반(`feature-private-import`) 검출 → 공개 진입점 추가로 수정 |

### 5.2 Phase 1-A(저장)·1-B(편집) 검증 (2026-11-07, agent-browser)

| 항목 | 결과 |
|---|---|
| 악보함 생성 → 편집기 이동 | ✅ `/library` “새 악보” → `/editor/<uuid>` |
| 자동 저장 | ✅ 음표 입력 후 “저장됨” 표시 |
| **새로고침 복구** | ✅ 새로고침 후 음표 1개·C4 라벨 유지(IndexedDB `music-score-platform`) |
| 목록/불러오기 | ✅ 악보함에 표시, “열기”로 동일 ID 복귀(음표 유지) |
| 삭제 | ✅ 확인 후 목록 비움 + “삭제했습니다” |
| 음표 선택/편집 | ✅ 선택 → 편집 패널, 반음 ↑(C4→C#4), 2분음표(1920 ticks) 리플로우, 삭제 |
| 마디 추가 | ✅ 8 → 9마디 |

### 5.2b 타이(Phase 1-D) 검증 (2026-11-07, agent-browser)

| 항목 | 결과 |
|---|---|
| 마디 경계 분할 | ✅ 4/4 마지막 박(2880) 2박 음 → 음표 5개(4분음표 3 + 세그먼트 2), ⌒ 칩 2개 |
| 붙임줄 표시(패널) | ✅ 선택 시 “⌒ 붙임줄 연결됨” 안내 |
| 문맥 메뉴/편집 | ✅ 세그먼트 삭제 시 링크 제거, 음높이 변경은 체인 전체 반영 |
| 저장/복구 | ✅ 새로고침 후에도 음표 5개·⌒ 유지 |
| **VexFlow 타이 곡선** | ✅ DOM 경로 수 대조: 동일 음표 수 48 → 타이 추가 시 **49**(곡선 path 1개) |
| dev 경고 | ✅ 0건(수정 전 `border`/`borderColor` 혼용 경고 1건 제거) |

### 5.3 자동 E2E (Playwright, 2026-11-07)

- 구성: `playwright.config.ts` — `testDir: tests/e2e`, Chromium 단일 프로젝트,
  `webServer`는 `npm run build && npm run start`(프로덕션 빌드, 포트 3010).
- 결과: **4/4 통과** (`npm run test:e2e`, 11.8s).
  1. 새 악보 생성 → 건반 입력 → 음표 수정 → 저장 → **새로고침** → 악보함 불러오기 → 재생/정지
  2. 모바일(390×844) 가로 스크롤 없음 + 입력/저장
  3. 컴퓨터 키보드(A) 입력, 건반 포커스(`toBeFocused`), 음표 칩 `aria-pressed` 상태
  4. 4/4 마지막 박에 2박 음 입력 → **마디 경계 분할·⌒ 표시·“붙임줄 연결됨”** → 새로고침 후에도 음표 5개·⌒ 유지
- 기록된 환경: Playwright 1.65.0 · Chromium headless shell 158.0.8127.18 · Node 22 · macOS
- 주의: dev 서버를 재사용하면 첫 라우트의 클라이언트 청크 컴파일이 느려 실패로 오인될 수 있어
  **프로덕션 빌드 기준**으로 실행한다.

### 5.4 브라우저 매트릭스

| 항목 | 상태 |
|---|---|
| 데스크탑 Chromium(자동 E2E) | ✅ 실행 (5.3) |
| 데스크탑 Safari / Firefox / WebKit | 미실행 |
| 모바일 실기기 Safari/Chrome | 미실행 (Chromium 뷰포트 390×844만 검증) |
| 마이크 권한/오디오 | Phase 4 |
| 오디오 실제 출력 | 미검증(무음/헤드리스) |

브라우저 매트릭스는 실행 시점의 실제 버전을 기록한다(추정 금지).

## 6. 향후 테스트 (Phase별)

| Phase | 추가 테스트 |
|---|---|
| 1 | VexFlow 렌더 스냅샷, 재생 스케줄, IndexedDB save/load round-trip, E2E 4음 입력 |
| 2 | 조옮김 표기/사운드 일관성, 라벨 재계산, 음역 후보 |
| 3 | practice speed가 Score를 바꾸지 않음, A–B 경계 note-off, clipboard ID 재생성 |
| 4 | pitch/onset 정확도, 반복음/옥타브/침묵, F1 벤치마크(데이터셋 확정) |
| 5 | PDF 레이아웃, MIDI 타이밍, MusicXML 조표/박자/철자 round-trip |
| 6 | 모바일/접근성/복구 회귀 |

## 7. 미해결·미검증 (정직한 기록)

- **오디오 실제 출력**은 헤드리스/무음 환경에서 검증하지 않았다(재생 상태 전환만 확인).
- 브라우저는 Chromium 1종만 실행했다. WebKit/Firefox, 모바일 실기기, 데스크탑 Safari 미실행.
- IndexedDB는 같은 브라우저의 새로고침 복구까지 검증했다. **프로필 삭제, 저장 용량 초과, 다중 탭 동시 편집 충돌**은 미검증.
- 타이와 마디를 넘는 음표는 **지원한다**(ADR-009, schemaVersion 2). 슬러/이음줄, 비표기가능 tick의
  최적 분해(현재는 그리디), 마디 자동 확장은 미지원이다.
- 재생은 스케줄/상태 전환만 검증했다. **실제 오디오 출력은 검증하지 않았다**(무음·헤드리스).
- 아키텍처 위반 fixture는 "검증 후 제거" 방식이며, **상시 회귀 테스트로 남아 있지 않다**.
  필요 시 `tests/architecture/` 격리 fixture + 별도 script로 상시화 검토.
- 채보 정확도·내보내기 호환성은 아직 해당 없음(Phase 4/5).

## 8. Phase 1-E 실행 기록

- 단위/통합: `npm run test` → **17 파일 / 129 통과**, 기존 101개 회귀 포함.
- `tests/unit/score-backup.test.ts` (27): 제목 변경/Undo/Redo/원본 불변/빈 제목 거부,
  JSON 동등성·파일명 정리·타이 보존·v1 migration·새 ID 충돌/빈 ID 거부,
  잘못된 입력의 저장 미호출·저장 실패 시 기존 악보 보존·잘못된 중첩 구조/provenance 안전 거부.
- `tests/integration/score-backup.test.ts` (1): 실제 IndexedDB 어댑터(fake-indexeddb)로
  제목 변경 저장 → JSON 백업 → 새 악보로 가져오기 → repository 재생성 후 동등성·원본 보존.
- `typecheck`, `lint`, `check:architecture`, `build` → exit 0.
  아키텍처: 44 modules / 108 dependencies, check-boundaries 37 files, 위반 0.
- E2E 새 시나리오: 제목 변경/Undo/Redo/빈 제목 거부 → 타이 있는 JSON 다운로드 내용 확인 →
  악보함에서 새 악보로 복원 → 잘못된 JSON 거부 → 새로고침 후 제목·음표 보존.
- `npm run test:e2e` → **exit 1, 브라우저 테스트 미실행**.
  프로덕션 빌드 이후 webServer가 `listen EPERM: operation not permitted 0.0.0.0:3010`으로
  시작되지 않았다. 별도 `npm run build`는 성공했다. 기존 §5.3의 4/4는 이전 실행 기록이다.
- 재검증: 포트 리슨 및 Chromium 실행이 허용된 환경에서 `npm run test:e2e` 실행(총 5종).
  다운로드·파일 입력·모바일 레이아웃·실기기 Safari는 현재 검증 완료로 간주하지 않는다.

### 8.1 이후 사용자 Mac 검증 결과 (사용자 제공)

- `exact: true` 선택자 수정 후 사용자가 Mac 일반 터미널에서 `npm run test:e2e` 실행.
- Chromium **5 passed (13.1s)**: 기존 기능 4종 + 제목 변경·JSON 백업/복원 1종.
- 위 Codex EPERM 기록은 유지한다. 이 결과는 아래 쉼표 기능 추가 전의 버전이다.

## 9. Phase 1-E 쉼표 편집 검증 (2026-11-08)

- **20파일 / 170 테스트 통과**, 기존 129개 회귀 + 신규 41개. 테스트 삭제/skip 없음.
- `tests/unit/rest-editing.test.ts` (22):
  정상 삽입·음가 변경·다른 마디 이동·삭제, 표기 불가/음수/0/비정수 길이 거부,
  경계 끝 허용·경계 초과 거부, 잘못된 위치·중복 ID·없는 대상 거부,
  음표/쉼표 충돌, 비리플로우·타이 보존, 실패 시 Score/Undo/Redo 이력 보존,
  정상 Undo/Redo, 기존 ResizeNote와의 유효 리플로우 및 타이 연속성 위반 시 원자적 거부,
  음표·쉼표 공통 끝 위치 계산 및 경계 초과를 자동 건너뛰지 않는 입력 계획.
- `tests/integration/rest-persistence.test.ts` (1): 기존 scoreStore/Command/Undo/Redo와
  IndexedDB 어댑터(fake-indexeddb)를 사용해 혼합 악보 저장·repository 재생성·동등성 확인.
- `tests/unit/rest-rendering.test.ts` (18): 실제 VexFlow StaveNote/GhostNote/Fraction/Voice와
  accidental 처리를 사용해 쉼표 16종 음가, 빈 구간 길이, 타이 양끝 참조,
  낮은음자리표 중앙 배치, Score 원본 불변을 검증한다.
  DOM/Formatter/그리기와 StaveTie 생성은 대체하므로 실제 SVG 배치의 시각 검증과 구분한다.
- `typecheck`, `lint`, `check:architecture`, `build`는 exit 0.
  아키텍처 44 modules / 110 dependencies, check-boundaries 37 files, 위반 0.
- `tests/e2e/rest.spec.ts`에 신규 2종 추가:
  1. 쉼표 선택·위치/길이 변경·충돌/경계 거부·Undo/Redo·삭제·새로고침 복원·SVG 이벤트 수.
  2. 음표/쉼표 혼합 악보에서 타이 링크·음표 위치·schemaVersion 2 저장 보존 및 SVG 렌더.
- 전체 `npm run test:e2e` 시도: **exit 1**. 서버가 `listen EPERM 0.0.0.0:3010`으로
  시작되지 않아 **총 7종 모두 이번 환경에서 미실행**이다. 기능 assertion 실패와 구분한다.
- 재실행 명령(Mac 일반 터미널):

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

남은 검증: 7종 브라우저 E2E, 실제 SVG 쉼표/빈 구간/타이 배치 육안 확인,
Safari 및 모바일 실기기. 기존 5종 통과를 쉼표 기능 통과로 확대하지 않는다.

### 9.1 이후 사용자 Mac 검증 결과 (사용자 제공)

- 사용자가 `d539a2f` 기준 Mac Chromium **E2E 7개 통과**를 확인했다.
- 위 Codex EPERM 실행 기록은 유지한다. 이 결과는 악보 설정 추가 전의 버전이다.

## 10. Phase 1-E 악보 설정 검증 (2026-11-08)

- `npm run test`: **23파일 / 236개 통과**. 기존 170개 유지, 신규 66개 추가.
- `tests/unit/score-settings.test.ts` (54): 정수 20–400 BPM 및 Undo/Redo,
  장조/단조 30개에서 Pitch/MIDI·이벤트·타이 보존, 빈 악보 4개 박자의 마디 길이,
  음표/쉼표가 있는 악보의 변경 제한, 잘못된 템포/조표/박자/없는 파트 거부,
  실패 시 Score 및 past/future 동일성.
- `tests/integration/settings-persistence.test.ts` (2): 기존 store/명령·IndexedDB 어댑터를
  사용한 템포/조표/빈 악보 박자 저장·복원과 Undo 저장 동등성(fake-indexeddb).
- `tests/unit/settings-playback.test.ts` (3): Tone 대역으로 60/120/240 BPM의 스케줄 간격과
  음높이 보존 확인. 실제 스피커 출력·브라우저 오디오 권한 검증은 아니다.
- 기존 `rest-rendering.test.ts`에 7개 추가: 실제 VexFlow 객체/임시표 처리를 재사용해
  샵/플랫 및 제자리표, 조표에 포함된 음의 불필요한 임시표 억제, 단조 조표와 빈 악보 6/8 확인.
  DOM/그리기 대역은 기존과 같으며 실제 SVG 시각 검증과 구별한다.
- `npm run typecheck`, `lint`, `check:architecture`, `build`: 모두 exit 0.
  아키텍처 46 modules / 117 dependencies, check-boundaries 39 files, 위반 0.
- `tests/e2e/settings.spec.ts` 2종 추가: 빈 악보 박자·템포·조표·Undo/Redo·재생 정지·저장 복원,
  이벤트가 있는 악보의 박자 잠금·단조 조표 변경 후 Pitch 보존.
  기존 IndexedDB 조회 코드는 `tests/e2e/storage.ts`로 옮겨 쉼표/설정 시나리오에서 재사용한다.
  기존 7개 테스트의 assertion과 시나리오는 유지한다.
- `npm run test:e2e`: **exit 1**, 서버 시작 시 `listen EPERM 0.0.0.0:3010`.
  이번 버전의 전체 9개는 **미실행·미검증**이며 assertion 실패가 아니다.
- `npm run test:e2e -- --list`: exit 0, 3개 spec에서 총 9개 수집 확인. 브라우저 실행 통과를 뜻하지 않는다.
- Mac 일반 터미널 재실행:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

남은 검증: 전체 9개 브라우저 회귀·설정 중 오디오 초기화 취소·실제 SVG 및 오디오 출력,
Safari/모바일 실기기. 기존 이벤트의 박자 재배치와 악보 중간 조표/박자 변경은 구현하지 않는다.

## 11. 저장 완료 표시 회귀 수정 (2026-11-08)

- 사용자 Mac 결과: `a4fc0ac`에서 기존 1종 실패, 설정 신규 2종 포함 **8/9 통과**.
  실패는 `editor.spec.ts`의 새로고침 후 `1920 ticks` 확인이다.
- 실제 `trace.zip`과 `error-context.md` 분석:
  `aria-pressed`는 음표/쉼표 칩에만 있으며 설정 버튼에는 없다.
  첫 클릭은 C4 칩, 새로고침 후 클릭도 C4 칩으로 해석됐다. 선택 패널은 열려 있었다.
  새로고침 전 C#4/1920 표시 assertion은 통과했지만 이후 화면은 C4/960이었다.
- trace의 길이 변경 클릭 시각 13298.911ms, reload 시작 13341.708ms(약 43ms 간격).
  자동 저장 디바운스는 400ms인데 이전 편집의 "저장됨" 표시가 남아 완료 assertion을 통과했다.
  설정 UI가 선택 대상을 바꾼 것이 아니라 자동 저장 상태가 최신 편집을 반영하지 못한 문제다.
- 수정: store 변경 시 즉시 `saving`, 저장 완료 시 현재 Score와 저장한 snapshot이 같을 때만 `saved`.
  Undo로 이미 저장된 내용에 돌아왔을 때는 중복 저장 없이 `saved`로 복귀한다.
- 신규 `tests/unit/autosave.test.ts` 4종:
  디바운스 전 stale saved 무효화와 음정/길이 저장 동등성, 이전 in-flight 저장 완료의 stale saved 차단,
  저장된 내용으로 Undo 시 중복 저장 억제, 저장 실패 error 상태.
  React hooks는 효과/상태 테스트 대역으로 실행하며 실제 DOM 렌더는 E2E 검증 대상으로 남긴다.
- 수정 전 신규 4개 중 **2개 실패**로 문제를 재현했고, 수정 후 **기존 236 + 신규 4 = 240개/24파일 통과**.
- E2E는 원래 기대값 1920을 유지하며 C4/C#4 정확한 이름으로 선택한다.
  새로고침 전 실제 IndexedDB의 MIDI/시작 tick/길이를 확인하도록 보강했다. timeout 증가·삭제·skip 없음.
- typecheck/lint/check:architecture/build 통과. 아키텍처 46 modules / 117 deps, 경계 39파일 위반 0.
- 전체 E2E 실행 시도: `listen EPERM 0.0.0.0:3010`, exit 1 → 수정 버전의 9종 **미실행**.
  기존 사용자 8/9 결과와 구분한다. Mac 일반 터미널에서 `npm run test:e2e` 재실행 필요.
- 원래 실패 증거는 재실행 전 `/tmp/music-score-e2e-a4fc0ac/{trace.zip,error-context.md}`에 보존했다.
  임시 보관 경로이며 Git에는 포함하지 않는다.


## 12. 재생 커서·메트로놈 및 마지막 저장 보존 (2026-11-08)

- 사용자 제공 기준선 `42e29bb`: 240개 및 Mac Chromium **9/9** 통과.
  이전 절의 Codex EPERM 기록은 그대로 보존한다.
- 이번 단위·통합: **25파일 / 266개 통과**, 기존 240개 + 신규 26개(삭제/skip 없음).
- 신규 `tests/unit/playback.test.ts` **20개**: AudioContext 기준 60/120/240 BPM 커서,
  look-ahead 제외·정수 tick 경계, pause 고정·resume 남은 음·stop 초기화,
  타이 단일 전체 지속음·세그먼트 경계 하이라이트·continuation 재개,
  2/4·3/4·4/4·6/8의 클릭 수/간격/첫 박 강조, 60/90/240 BPM 클릭,
  재생 중 메트로놈 토글·일시정지 후 토글, 후행 쉼표·자연 종료·멱등 stop,
  gap/rest 활성음 부재, DOM 하이라이트/선택 독립, 오디오 초기화 실패.
  Tone은 시계/음성 대역이며 **실제 오디오 출력 검증이 아니다**.
- `rest-rendering.test.ts` **26개**(+1): 실제 VexFlow tickables를 유지하며,
  그리기/DOM 접근 대역으로 SVG 그룹이 음표·쉼표·타이 세그먼트의 canonical ID에 연결됨을 확인.
- `autosave.test.ts` **9개**(+5): 연속 편집 마지막 값, 느린 이전 저장의 역전 방지,
  IndexedDB(fake-indexeddb) 재생성/불러오기 동등성, cleanup 최종 쓰기 순서,
  저장 실패 후 후속 쓰기 진행. 느린 이전 저장 테스트는 수정 전 실제 덮어쓰기로 실패했다.
- typecheck/lint/check:architecture/build exit 0.
  아키텍처 50 modules / 128 deps, 경계 43파일 위반 0.
- 신규 `tests/e2e/playback.spec.ts` **2종**:
  1. 위치 진행·SVG/칩 하이라이트·pause 고정·resume·stop 초기화,
     메트로놈 토글·Score 불변·새로고침 초기화.
  2. 빈 6/8 메트로놈·템포 편집 중 정지·연속 편집 마지막 값 저장/복원.
  기존 9종 assertion/timeout은 유지한다. `npm run test:e2e -- --list`로 **11종/4파일** 수집 확인.
- 전체 `npm run test:e2e`: exit 1, 프로덕션 빌드 후 webServer 시작에서
  **listen EPERM 0.0.0.0:3010**. 이번 버전 **11종 전부 미실행·미검증**이며 기능 assertion 실패와 구분한다.

Mac 일반 터미널 재검증:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

남은 검증: 위 전체 브라우저 E2E, 실제 스피커/헤드폰의 지속음·클릭·정지/일시정지,
SVG 하이라이트 시각 확인, 느린 메인 스레드·백그라운드 탭·Safari·모바일 실기기.
커서 알림은 25ms 목표 주기지만 브라우저 메인 스레드 지연의 영향을 받는다.
브라우저 강제 종료 시 비동기 cleanup 저장 및 다중 탭 동시 편집 충돌은 보장하지 않는다.


## 13. E2E status 선택자 충돌 수정 (2026-11-08)

- 사용자 제공 수정 전 `0af8c15` Mac Chromium 결과: **11개 중 9개 통과 / 2개 실패**.
- 실제 두 실패의 `error-context.md`는 `<output data-testid="playback-position">`와
  오류 `<p role="status">`에 대한 `getByRole("status")`의 strict mode violation을 기록한다.
  소스에서도 output과 메시지 p가 편집기에 함께 존재함을 확인했다.
- `tests/e2e/editor.spec.ts:174`의 빈 제목 오류, `tests/e2e/rest.spec.ts:31,33`의
  `OVERLAPPING_EVENTS`/`EVENT_OUT_OF_MEASURE` 검증만 `page.locator('p[role="status"]')`로 한정한다.
  기대값/전체 문구 일치·부분 문구 포함 검증/timeout을 유지하고 순서 기반 선택은 사용하지 않는다.
- editor.spec.ts:194,201의 나머지 `getByRole("status")`는 악보함 가져오기 결과다.
  그 화면에는 재생 output이 없으므로 유지한다. 애플리케이션 코드 및 재생 UI는 수정하지 않는다.
- `npm run typecheck`, `npm run lint`, `npm run test`, `npm run check:architecture`,
  `npm run build`: 모두 exit 0. **25파일 / 266개 통과**, 아키텍처 50 modules / 128 deps,
  경계 43파일 위반 0. 테스트 삭제/skip/timeout 증가 없음.
- 전체 `npm run test:e2e`: 서버가 **listen EPERM 0.0.0.0:3010**으로 시작하지 못해 exit 1.
  수정 버전 **전체 11종 미실행**이며 수정 전 Mac 9/11 결과와 구분한다.
- `npm run test:e2e -- --list`: exit 0, **11종/4파일** 수집 확인(브라우저 검증 아님).
- 원래 Mac 실패의 trace/error-context는 실행 전
  `/tmp/music-score-status-0af8c15-lt3dp2yv/test-results/`에 보존했다(임시 경로, Git 제외).

Mac 일반 터미널 재검증:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```


## 14. 악보함 이동 전 최신 저장 및 transaction 완료 검증 (2026-11-08)

### 근거와 수정 전 재현

- 사용자 Mac `591e02e`: **10/11 통과**, 제목/JSON E2E의 기존 악보 링크 확인 1종 실패.
- 실제 trace: 제목 수정·Undo·Redo 후 “백업 연습곡” 표시와 `백업 연습곡.json` 다운로드명 확인 통과.
  Redo 클릭 시작 10083.440ms → 악보함 이동 클릭 10186.788ms(약 103ms), 디바운스 400ms보다 이르다.
- error-context의 악보함에는 **동일 ID `/editor/e2e-backup` 링크가 “새 악보”로 존재**한다.
  잘못된 고정 경로가 아니라 이전 제목을 조회한 것이다. JSON 다운로드는 메모리 Score만 읽는다.
- `useAutosave`는 cleanup에서 저장을 큐에 넣지만 React cleanup은 그 Promise를 기다리지 않는다.
  악보함은 처음 한 번 list를 읽으므로 이후 저장이 완료되어도 이미 조회한 목록은 바뀌지 않는다.
- 실제 IndexedDB의 역사적 dump는 trace에 없어서 당시 영구 데이터 유실은 확정할 수 없다.
  fake-indexeddb에서 제목 Undo/Redo → cleanup → 즉시 list를 실행하면 이전 제목이 나오는 것으로
  같은 경합을 재현했다(신규 테스트 수정 전 실패).
- 별도 transaction 재현: put success 직후 abort를 주입해도 기존 repository.save가 resolve했다.
  신규 테스트 수정 전 실패. transaction.oncomplete/abort/error를 기다리도록 보완했다.

### 수정 후 검사

- **25파일 / 270개 통과**, 기존 266개 유지, 테스트 삭제/skip 없음.
- autosave.test.ts **12개**(+3):
  1. 제목 Rename/Undo/Redo 뒤 명시적 flush → cleanup → list의 ID/제목 일치(fake-indexeddb).
  2. 디바운스 전 flush 및 저장 대기 중 발생한 후속 편집까지 보존.
  3. flush 실패의 false/error·Score와 히스토리 보존·재시도 성공.
  기존 cleanup 최종 저장/이전 쓰기 역전 방지/연속 편집/IndexedDB 복원 9개도 유지한다.
- score-repository.test.ts **7개**(+1): put 요청 성공 뒤 transaction abort가 save를 reject하고
  기존 저장본은 보존됨을 실제 IndexedDB 어댑터 + fake-indexeddb로 검증한다.
- 기존 editor.spec.ts의 JSON 흐름은 ID·제목, 저장됨 및 IndexedDB 전체 Score/다운로드 동등성을
  검증한 후 이동하며 기존 기대값을 유지한다. timeout 증가 없음.
- 신규 autosave-navigation.spec.ts **2종**:
  1. 저장됨을 기다리지 않는 연속 입력·제목 Undo/Redo·악보함 이동, ID/제목/음표·새로고침 복원.
  2. 실제 put success 이후 transaction abort 주입 → 이동 차단·오류 안내·JSON 백업 가능·재시도 성공.
- typecheck/lint/check:architecture/build 모두 exit 0.
  아키텍처 50 modules / 128 deps, 경계 43파일 위반 0.
- `npm run test:e2e`는 **listen EPERM 0.0.0.0:3010**, exit 1 → **수정 버전 13종 모두 미실행**.
  `npm run test:e2e -- --list`: exit 0, 13종/5파일 수집 확인. 브라우저 통과를 의미하지 않는다.
- 원래 실패 증거: `/tmp/music-score-navigation-591e02e-dvlvdcaz/test-results/`에 보존(임시 경로, Git 제외).

Mac 일반 터미널 재검증:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

남은 위험: 새 13종 브라우저 E2E 미검증, 브라우저 강제 종료/직접 URL 이동/뒤로가기의
비동기 cleanup 저장 완료, 다중 탭 동시 편집. 명시적 저장 후 이동 보장은 편집기 홈/악보함 Link에 적용한다.


## 15. 손상·미지원 저장본 직접 열기 원본 보존 (2026-11-08)

- 사용자 기준선 `8141c6b`: 단위·통합 270개, Mac Chromium **13/13** 통과.
- 이번 결과: **26파일 / 284개 통과**, 기존 270개 + 신규 14개.
  기존 저장소의 손상/미지원 테스트 2개는 null이 아니라 typed error를 검증하도록 강화했다.
- 신규 `score-open-preservation.test.ts` **12개**(실제 IndexedDB adapter + fake-indexeddb):
  손상 JSON/미지원 버전/음악 불변식 실패/중첩 구조 실패/원시 envelope 실패/ID 불일치 6종의
  직접 open 거부·application save 미호출·직접 save 방어·원시 레코드 전체 불변·list 비파괴 검증,
  실제 미존재 생성, 정상 타이 악보 무쓰기 로드, 지원 v1 메모리 변환/읽기 원본 보존/편집 저장,
  get 읽기 실패, 미존재 조회 후 늦게 생긴 손상 레코드 보존, JSON import의 실패 레코드 ID 충돌 거부.
- autosave.test.ts **14개**(+2): 성공한 baseline은 flush/cleanup으로 재저장하지 않음,
  baseline 이후 정상 편집·Undo/Redo·영속 복원 유지. 기존 마지막 값/저장 순서/오류 재시도 12개 유지.
- 신규 `score-open-preservation.spec.ts` **10종**:
  실제 Chromium IndexedDB에 원시 레코드/추가 메타데이터를 주입하고 편집기 URL로 이동한다.
  실패 7종(위 6유형 + 읽기 오류)은 오류 화면·편집/Staff 부재·400ms 이후 쓰기 0회·원시 레코드 불변,
  악보함 복귀 뒤에도 무쓰기를 검사한다. readwrite transaction 시도와 put/add/delete/clear를 함께 계측하므로,
  save guard에 의해 put만 차단된 자동 저장 시도도 탐지한다. Playwright clock으로 디바운스보다 긴 시간을 진행한다.
  정상 v1/v2 2종은 읽기/이동만으로 원본 무변경, 명시적 편집 저장·타이·Undo/Redo·새로고침을 검증한다.
  추가 1종은 이전 정상 편집 세션이 메모리에 남아 있어도 같은 ID의 손상 저장본을 재검증하고 보존함을 확인한다.
- 기존 13종(정상 생성·편집·저장·백업/가져오기 검증 포함)은 유지하며 timeout 증가/삭제/skip 없음.
- typecheck/lint/check:architecture/build exit 0, 아키텍처 50 modules / 128 deps,
  경계 43파일 위반 0. 초기 신규 테스트 계측의 Window 타입 오류/unused fixture 경고는 수정 후 재검증했다.
- `npm run test:e2e`: 프로덕션 서버 시작 시 **listen EPERM 0.0.0.0:3010**, exit 1.
  **이번 버전 23종 전부 미실행**이며 브라우저 원본 보존을 검증 완료로 간주하지 않는다.
- `npm run test:e2e -- --list`: exit 0, **23종/6파일** 수집 확인.

Mac 일반 터미널 재검증:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

남은 검증/범위: 새 전체 E2E 23종, Safari/모바일·실제 오디오/SVG,
강제 종료·직접 URL 이탈·뒤로가기의 미저장 정상 편집 보존과 정상 저장본 간 다중 탭 충돌.
이번 atomic save guard는 읽을 수 없는 기존 레코드를 보호하며 정상 레코드 간 충돌 병합은 하지 않는다.
원시 백업 UI/자동 복구는 미구현이고 실패 원본은 수정 없이 보관한다.


## 16. Next.js route announcer와 오류 alert 선택자 충돌 (2026-11-08)

- 사용자 Mac `60a9e01`: **15개 통과 / 8개 실패**, 총 23종.
- 실제 실패 8개 error-context는 모두 `getByRole("alert")`가 실제 오류 p와
  `<div role="alert" id="__next-route-announcer__">`에 동시에 일치한 strict mode violation이다.
  실패는 원본 불변성 assertion에 도달하기 전에 발생했으므로 데이터 보존 성공/실패로 확대 해석하지 않는다.
- score-open-preservation.spec.ts:70,137만 오류 화면 testid 내부의 p로 한정한다:
  `page.getByTestId("score-open-error").locator('p[role="alert"]')`.
  기대 오류 코드·toContainText 방식은 유지하고 `.first()`나 timeout 증가는 사용하지 않는다.
- 다른 E2E의 전역 alert 선택자는 없음을 확인했다. 애플리케이션 코드는 수정하지 않았다.
- Git 기준 파일과 비교해 위 2곳 외 모든 테스트 내용이 동일함을 확인했다.
  원시 레코드 전체 불변, 자동 저장을 포함한 쓰기 시도 0회, 편집/Staff 부재,
  이전 정상 세션의 동일 ID 재진입 차단, 악보함 복귀 후 보존 검증 모두 유지한다.
- `npm run test`: **26파일 / 284개 통과**. typecheck/lint/check:architecture/build exit 0.
  아키텍처 50 modules / 128 deps, 경계 43파일 위반 0.
- `npm run test:e2e`: 서버 시작 시 **listen EPERM 0.0.0.0:3010**, exit 1 → **23종 미실행**.
  `npm run test:e2e -- --list`: exit 0, 23종/6파일 수집 확인(브라우저 통과 아님).
- 원래 실패 증거 8종은 `/tmp/music-score-alert-60a9e01-ye6cjijv/test-results/`에
  실행 전 보존했다(임시 경로, Git 제외). 이전 Codex EPERM 기록도 유지한다.

Mac 일반 터미널 재검증:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

남은 검증: 수정 후 전체 23종 및 오류 선택자 이후의 브라우저 원본 보존 assertion 실행.


## 17. 피아노 입력 즉시 미리듣기 (2026-11-08)

### 자동 검증과 증거 범위

- 사용자 기준선: 기존 단위·통합 284개 및 Mac Chromium 23/23 통과(이전 §16 기록과 구분).
- `piano-preview.test.ts` 신규 20개: 준비 시 무음, 사용자 활성화, MIDI 주파수,
  단일 음성/이전 종료 취소, 빠른 입력·역순 비동기 완료, stop/dispose, 활성화 거부·재시도,
  suspended context, 잘못된 MIDI, 부분 초기화 정리, 악보 재생과 노드 수명 독립·Score 불변.
- `piano-input-preview.test.ts` 신규 9개: 포인터/호환 click 단일 입력, 키보드/접근성,
  repeat 무시, 토글, 오디오 오류와 입력 분리, 포인터 취소/여러 손가락의 최신 입력 보호,
  blur/숨김/언마운트, 잘못된 버튼, 차단된 포인터 활성화의 native click 재시도.
  React 핸들러/오디오 대역 테스트이며 브라우저 실제 이벤트·스피커 검증을 대신하지 않는다.
- 전체 `npm run test`: **28파일 / 313개 통과**(기존 284 유지 + 신규 29).
  typecheck/lint/check:architecture/build exit 0. 51 modules / 130 deps, 경계 44파일 위반 0.
- `piano-preview.spec.ts` E2E 신규 4종: 네이티브 AudioParam 주파수·oscillator 수 계측,
  빠른 입력/음소거/실제 IndexedDB/새로고침, 오디오 노드 생성 실패 후 저장·재시도,
  재생 중 미리듣기 토글 독립성, touch 탭/호환 click 중복 입력 방지.
  계측은 오디오 그래프 호출 검증이며 실제 스피커 출력이나 음질의 증거가 아니다.
- `npm run test:e2e -- --list`: **27종/7파일** 수집 성공. 전체 `npm run test:e2e`는
  **listen EPERM 0.0.0.0:3010**, exit 1로 **27종 미실행**. 기존 테스트 삭제/skip/timeout 증가 없음.

### 수동 검증 절차 — 아직 미실행

1. Mac 일반 터미널에서 `npm run test:e2e`로 전체 27종을 재검증한다.
   실제 청취는 `npm run dev` 후 http://localhost:3010 에서 악보를 열고 출력 장치/볼륨을 확인한다.
2. 미리듣기 ON에서 C4/D4/E4/G4와 검은 건반을 누르고 해당 음높이의 짧은 소리가 나는지 듣는다.
   컴퓨터 키 a/s/d/f/g 및 Enter/Space로 포커스된 건반도 확인한다.
3. 같은 음/다른 음을 빠르게 반복하고 여러 손가락으로 입력한다. 최신 음 하나만 들리고,
   이전 종료 예약에 의한 끊김·음성 누적·붙잡힌 소리가 없는지 확인한다.
4. OFF에서도 음표 추가·자동 저장·새로고침 복원이 동작하고, 다시 ON이면 다음 입력부터 소리가 나는지 확인한다.
   악보 Play 중 미리듣기 토글은 재생을 정지하지 않아야 한다. 실제 음표 편집은 기존 정책대로 재생을 정지한다.
5. Safari와 실제 iOS/Android 장치에서 최초 탭/이후 탭·가로 스크롤 취소·탭 숨김/복귀·페이지 이동을 확인한다.
   취소한 터치로 음표가 입력되거나 늦은 음이 나지 않아야 한다. 숨김/이동 시 미리듣기는 정리되어야 한다.
6. 오디오 차단/초기화 실패 시 안내와 함께 음표 입력·저장이 계속되고 다음 허용된 입력으로 재시도되는지 확인한다.
   느린 최초 번들 로딩에서는 첫 입력이 지연되거나 다음 사용자 동작이 필요할 수 있다.
7. 브라우저/OS/장치·첫 입력 지연·청취 결과를 기록한다. 실제 오디오·Safari·모바일 실기기는
   이번 자동 검사로 통과 처리하지 않는다. 지속음/동시 다성 미리듣기는 이번 짧은 단선율 입력음 범위 밖이다.


## 18. 미리듣기 재점검·동일 음 반복 및 저장/히스토리 회귀 (2026-11-08)

- 기준 `47dc6cf`에 기능이 이미 있으므로 production 코드·의존성·배포 설정은 변경하지 않는다.
- 단위 2개 보완: 어댑터의 동일 음 빠른 반복/종료 후 재입력(단일 음성·주파수·최신 종료),
  UI의 별도 동일 키 누름과 held-key repeat 구분. 미리듣기 단위는 어댑터 21개 + UI 10개다.
- 전체 단위·통합 **315개 / 28파일 통과**. typecheck/lint/check:architecture/build exit 0,
  51 modules / 130 dependencies, 경계 44파일 위반 0. 기존 313개를 유지한다.
- `piano-preview.spec.ts` 1종 추가: 오디오 초기화 실패 상태의 동일 음 3회 입력·저장,
  Undo/Redo 후 IndexedDB Score 전체 일치, 새로고침 복원, 오디오 복구 후 같은 음 재입력,
  schemaVersion 2·Part.ties·ID 중복 부재. 단순 수량뿐 아니라 저장된 전체 Score를 비교한다.
- 이전 미리듣기 4종 및 기준선 E2E 23종 유지. 전체 **28종/7파일** 수집 성공.
  `npm run test:e2e`는 **listen EPERM 0.0.0.0:3010**으로 서버 시작 실패(exit 1), **28종 미실행**.
  신규 E2E 통과나 실제 소리 검증을 주장하지 않는다. 삭제/skip/timeout 증가는 없다.
- Mac 일반 터미널에서 아래 명령으로 전체 28종을 재실행한다. 실제 청취/Safari/모바일 실기기
  검증은 §17 절차를 따른다. 짧은 단일 음성/최신 음 우선 정책 및 기존 Score 편집 시 재생 정지는 유지한다.

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

이번 작업은 GitHub push 및 Vercel 접근·설정 변경·배포를 수행하지 않는다.


## 19. 편집 커서 위치 입력 (2026-11-08)

- 사용자 기준선 `3d7cfe8`: 단위·통합 315개, Mac Chromium 28/28 통과(§18 과거 EPERM과 구분).
- `edit-cursor.test.ts` **33개**: 빈/중간 마디 삽입, 잘못된/전체 범위 밖 위치,
  잘못된·표기 불가 음가/전체 끝 초과, 음표/쉼표 충돌 시 Score·redo 이력 불변,
  기존 타이/이벤트 불변, 새 경계 타이 및 단일 지속음 병합, Undo/Redo,
  후속 타이 세그먼트 충돌 시 부분 삽입 방지, 끝 입력 보존, 2/4·3/4·4/4·6/8 좌표 변환.
- 기존 `rest-rendering.test.ts`에 **4개** 추가: 빈 구간/마디/최종 끝 tick의 SVG 선,
  실제 VexFlow tickable 기반 음표 좌표 정렬과 타이 유지. DOM 그리기 대역이며 실제 SVG 육안 검증은 아니다.
- `edit-cursor-persistence.test.ts` **1개**: 기존 타이 악보 빈 구간 삽입, Undo/Redo 후 실제 fake-indexeddb
  저장·새 repository 읽기의 전체 동등성, 충돌 뒤 원본/이력 불변. 커서가 직렬화되지 않는지 확인한다.
- 전체 **30파일 / 353개 통과**, 기존 315개(미리듣기 포함) 유지.
  typecheck/lint/check:architecture/build exit 0, 52 modules / 136 dependencies, 경계 45파일 위반 0.
- 신규 `edit-cursor.spec.ts` **3종**: 중간 위치 입력/커서 전진/SVG tick/충돌 거부/Undo/Redo/저장/재생/복원/끝 입력,
  경계 타이·기존 타이 보존·쉼표 충돌·악보 끝 초과,
  모바일 touch 6/8 박 선택·최종 tick·마디 추가 후 입력·가로 넘침 부재.
- 기존 28종 삭제/skip/timeout 증가 없이 유지. `npm run test:e2e -- --list`: **31종/8파일** 수집.
  전체 `npm run test:e2e`는 **listen EPERM 0.0.0.0:3010**, exit 1 → **31종 미실행**.
  브라우저 데이터 보존/커서 이동·삽입 성공을 자동 검증 완료로 기록하지 않는다.

Mac 일반 터미널:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

수동 확인(미실행):

1. `npm run dev` → localhost:3010 에서 새 악보를 열고 “편집 커서에 입력” 선택.
   3마디 2박으로 이동해 위치 문구와 해당 마디의 파란 SVG 선을 확인한다(가로 스크롤 포함).
2. 건반 입력 후 음표가 그 자리에 생기고 커서가 음가만큼 전진하는지 확인한다. 빠른 키 입력도 다음 위치에 순서대로 입력되어야 한다.
3. 기존 음표/쉼표 자리로 이동해 입력한다. 거부 안내·위치/원본 유지, 이후 Undo/Redo 및 새로고침 복원을 확인한다.
4. 1마디 마지막 박에서 2분음표를 넣어 기존 경계 타이를 확인한다. 악보 마지막 박에서 같은 길이는 거부되어야 한다.
   마지막 끝 tick에서 마디 추가 후 입력이 가능해야 한다. 겹침을 피하려 자동 이동하거나 이벤트를 밀면 안 된다.
5. Undo/Redo/박자 변경 후에도 동일한 절대 tick 정책, 새로고침 후 끝 입력 모드 복귀,
   “악보 끝에 입력” 전환 후 마지막 이벤트 뒤 입력과 기존 미리듣기·재생을 확인한다.
6. 실제 모바일/Safari에서 마디·소수 박 입력/이동·터치·스크롤과 SVG 위치를 확인한다.
   UI 폼은 터치/키보드용이며 악보 픽셀 클릭 입력은 제공하지 않는다. 실제 소리는 §17 절차로 별도 확인한다.

Score/Command/Repository/Tone 및 schemaVersion 2/Part.ties/의존성/기본 아키텍처 유지.
GitHub push 및 Vercel 설정·배포 변경은 수행하지 않는다.


## 20. 명시적 수동 저장 (2026-11-08)

- 사용자 기준선 `e89ac0d`: 단위·통합 353개, Mac Chromium **31/31 통과**(§19 과거 EPERM과 구분).
- `manual-save-button.test.ts` 신규 **6개**: 연속 클릭 단일 요청/버튼 잠금, 성공 뒤 추가 편집 시
  이전 완료 숨김, 실패/재시도·백업 안내, handle 부재의 거짓 성공 방지, 예상 밖 거부, 언마운트 후 늦은 UI 결과 무시.
  React 핸들러 대역 검증이며 실제 DOM/모바일 검증은 E2E와 별도 수동 확인이 필요하다.
- 기존 `autosave.test.ts`에 **3개** 추가: 동시 명시적 flush의 동일 Promise/중복 쓰기 부재,
  느린 자동 저장 + 수동 저장 + 추가 편집/자동 저장의 직렬화·최신 snapshot 일치,
  실제 fake-indexeddb put 성공 뒤 transaction abort 시 기존 원시 레코드/메모리 Score/편집 이력 불변 및 재시도/새 repository 복원.
- 전체 **31파일 / 362개 통과**(기존 353 유지). typecheck/lint/check:architecture/build exit 0.
  아키텍처 53 modules / 139 dependencies, 경계 46파일 위반 0. 초기 테스트 코드 타입/린트 오류는 수정 후 재검증했다.
- `manual-save.spec.ts` 신규 **4종**: 시계를 멈춘 디바운스 상태의 수동 저장·Undo/Redo·실제 DB/새로고침,
  네이티브 IndexedDB transaction을 읽기 요청으로 지연시켜 연속 클릭·추가 편집·최신 제목 저장 및 쓰기 수 검증,
  transaction abort의 전체 원시 레코드 보존·재시도, 모바일 touch·44px 버튼·가로 넘침/저장·복원.
- 기존 31종 유지, `npm run test:e2e -- --list` **35종/9파일** 수집 성공.
  전체 `npm run test:e2e`는 **listen EPERM 0.0.0.0:3010**, exit 1 → **35종 미실행**.
  신규 DOM/네이티브 transaction 계측이 브라우저에서 통과했다고 주장하지 않는다. 삭제/skip/timeout 증가 없음.

Mac 일반 터미널 재검증:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

수동 확인(미실행):

1. `npm run dev` → localhost:3010에서 악보를 편집한 직후 상단 “저장”을 누르고 최신 저장 완료 안내를 확인한다.
   저장 버튼을 여러 번 누르고, 처리 중에도 음표·제목(제목 변경 적용)을 더 편집해 마지막 값이 저장되는지 확인한다.
2. Undo/Redo 후 저장 및 새로고침으로 정확한 제목/음표/타이가 복원되는지 확인한다. 수동 저장 후에도
   추가 편집만으로 자동 저장이 계속되는지 확인한다. 미적용 폼 입력값은 저장 대상 Score가 아님을 구분한다.
3. 저장 실패 시 안내/재시도/JSON 백업, 원본 유지와 편집 내용 유지 확인은 신규 실패 주입 E2E를 사용한다.
   사용자 실제 악보나 브라우저 데이터를 삭제하는 방식으로 오류를 만들지 않는다.
4. 실제 모바일·Safari에서 버튼 터치/포커스/오류·완료 안내를 확인한다. 강제 종료·탭 닫기/뒤로가기/직접 URL 이탈의
   미완료 저장 및 다중 탭의 정상 레코드 충돌은 기존 미해결 범위이며 수동 저장이 자동 해결하지 않는다.

Score 모델/Part.ties/schemaVersion 2/기존 저장소와 Command/Undo/Redo 유지. GitHub push/Vercel 작업 없음.


## 21. ADR-010 저장 안전성 (2026-11-08)

기준 `8d570b0`: 사용자 Mac Chromium **35/35**, 단위·통합 362개 통과.
기존 Codex EPERM 기록은 당시 결과로 유지하며 새 버전 통과로 대체하지 않는다.

- 기존 362개 시나리오/핵심 assertion 유지. create/update 분리로 setup 호출과 spy를 새 포트에 맞췄다.
  삭제의 null 기대는 더 엄격한 DELETED/Tombstone 보호로 변경했다.
  `tests/fixtures/persist.ts`는 기존 단일 writer fixture용 read/create/update setup이며 production/경합 테스트에서는 사용하지 않는다.
  기존 손상 저장본의 직접 save 거부·원시 불변 assertion도 유지한다.
- `storage-concurrency.test.ts` 신규 22개: 동시 생성/동일 revision 저장, save/delete 양쪽 순서,
  Tombstone stale save/create/직접 open, 오래된 목록 삭제 거부, put 후 abort 원시+revision 불변/무알림,
  legacy revision 0 읽기 불변·지연 쓰기, blocked 원시 보존, versionchange 연결 폐쇄 및 구버전 v1 open 거부,
  BroadcastChannel 미지원/초기화 실패/전송 실패에도 CAS 유지, 알림 payload/수명 검증,
  동시 최초 열기의 승자 읽기(쓰기 재시도 없음), 런타임 null/undefined/음수/소수/NaN revision 거부.
- autosave 신규 5개: 동일 내용 flush의 실제 revision 확인·이후 모든 쓰기 차단/히스토리 보존,
  알림 없는 삭제 차단, 중복/지연/잘못된 revision 힌트 후 DB 검증,
  dirty-only beforeunload·hidden 조기 저장·focus/pageshow 재확인·cleanup, 충돌 후 타이·Undo/Redo 보존.
- SaveButton 신규 2개: 수동 실패 뒤 자동 성공 시 오래된 오류 제거, 충돌/삭제 시 비활성화/백업 안내.
- 전체 **32파일 / 391개 통과**(기존 362 + 신규 29). fake-indexeddb의 실제 readwrite transaction/abort와
  원시 레코드 전체 동등성을 검사했다. 사용자의 실제 브라우저 저장소에 마이그레이션을 실행하지 않았다.
- `npm run typecheck`, `npm run lint`, `npm run check:architecture`, `npm run build` 결과는 TASKS 최신 절 참조.
- E2E 신규 6개(`storage-concurrency.spec.ts`): 같은 context 두 탭 동시 저장/메모리·Undo·JSON·새 ID 보존,
  실제 타 탭 삭제/알림/직접 URL Tombstone 보호, stale 목록 삭제, BC 없는 동일 내용 저장/최신본 재열기,
  수동 실패 후 자동 성공 UI, 실제 beforeunload 취소 및 synthetic hidden 조기 저장/새로고침.
- 기존 35개 유지. 손상 저장본 주입 helper의 DB open은 고정 v1 대신 현재 DB를 연다(원시 레코드와 무쓰기 검증 그대로).
  `npm run test:e2e -- --list`: **41종/10파일 수집 성공**.
- `npm run test:e2e`: 서버 시작 시 **listen EPERM 0.0.0.0:3010**, exit 1 → **41종 미실행**.
  새 브라우저 충돌/데이터 보존 검증은 완료로 표시하지 않는다. timeout 증가/skip/테스트 삭제 없음.

Mac 일반 터미널:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

수동 인수: 기존 앱 탭을 연 채 새 버전 열기 → blocked 안내/기존 탭 JSON 백업·닫기 → 새 앱 다시 열기,
두 탭 편집/삭제·백업·새 ID·최신본 선택, 실제 백그라운드 전환·뒤로가기/BFCache·새로고침,
Safari/모바일에서 이탈 안내 제한을 확인한다. OS 강제 종료·배터리/전원 차단 시 마지막 편집 무손실은
보장하지 않는다. Web Locks/복구 저널은 미구현(승인 범위 제외). 완료된 transaction과 아직 미커밋 편집을 구분한다.


## 22. ADR-010 이탈 취소 E2E 대기 수정 (2026-11-08)

- 기준 `c24bc0a`, clean. 사용자 Mac 결과 **40/41 통과**, 단위·통합 391개 통과.
- 원본 trace/error-context 분석: beforeunload dialog 발생(72085.367ms), type 검증 통과,
  dismiss 완료(72087.584ms). 그러나 page.reload는 새 document의 load를 기다리며 종료되지 않았다.
  약 60초 후 test timeout/teardown에서 reload가 reject했고 catch가 이를 삼킨 뒤 heading expect가
  시작됐다(131785.468ms). locator 충돌이나 제목 불일치로 60초 기다린 것이 아니다.
- error-context에는 제목 heading 및 textbox에 “숨김 전환 최신 편집”, 저장 중 상태와 기존 편집기가 남아 있다.
  취소 이후 제목 보존을 확인할 수 있으며 이 기록에서 실제 Score 유실은 발견되지 않았다.
  과거 실행의 IndexedDB dump/전체 메모리 Score는 없으므로 그 전체 동등성을 추정하지 않는다.
- Playwright 1.65.0 로컬 소스도 reload가 waitForNavigation(newDocument=true)를 기다리고,
  evaluate는 JS 실행 결과만 기다리는 것을 확인했다. dialog listener 등록 순서는 이미 올바르다.
- `storage-concurrency.spec.ts`의 해당 시나리오만 수정: 미리 dialog listener를 등록하고
  location.reload 요청/evaluate와 dismiss를 함께 기다린다. 실제 새로고침을 취소하므로 새 load 이벤트는 기다리지 않는다.
  catch로 모든 reload 오류를 무시하던 코드를 제거했다. 마지막 저장 후의 정상 page.reload는 유지한다.
- 검증 강화: 이탈 직전 제목 표시, 취소 후 동일 document 객체·제목·원시 DB baseline 불변,
  hidden 이후 저장 제목 및 revision +1, 정상 새로고침 뒤 커밋된 원시 레코드 전체 동등성.
  timeout 증가/expect 삭제/skip/시나리오 삭제 없음. 앱/Score/schemaVersion 2/Part.ties/OCC/Tombstone 변경 없음.
- 단독 실행 `npm run test:e2e -- tests/e2e/storage-concurrency.spec.ts:122`:
  **listen EPERM 0.0.0.0:3010**, exit 1 → 해당 1종 미실행.
- 전체 재검증: 단위·통합 **32파일 / 391개 통과**, typecheck/lint/architecture/build exit 0.
  아키텍처 53 modules / 139 dependencies, 경계 46파일 위반 0.
- 전체 E2E 최초 시도는 병행 build의 잠금으로 시작 실패했다. build 종료 후 순차 재시도한
  `npm run test:e2e`도 **listen EPERM 0.0.0.0:3010**, exit 1 → **41종 미실행**.
  `--list`는 기존 **41종/10파일** 수집 확인. 수정 버전의 브라우저 통과로 간주하지 않는다.
- 원본 실패 증거는 실행 전 `/tmp`에 해당하는 macOS 임시 디렉터리
  `/var/folders/35/m6dppg413h39y02j8j16qq3h0000gn/T/music-score-c24bc0a-beforeunload-l5q8osl0/`
  에 trace.zip/error-context.md를 복사 보존했다(임시 경로, Git 제외).

Mac 재검증 순서:

```bash
npm run test:e2e -- tests/e2e/storage-concurrency.spec.ts:122
npm run test:e2e
```

### 이후 사용자 Mac 검증 결과

- 사용자가 Mac 일반 터미널에서 수정된 테스트를 포함한 Chromium E2E **41/41 통과**를 확인했다.
  위 Codex 환경의 listen EPERM 및 수정 전 Mac 40/41 기록은 당시 결과로 유지한다.
- 수정된 이탈 경고·취소 후 편집 보존·hidden 조기 저장·IndexedDB 커밋·새로고침 복원 시나리오를
  포함한 전체 41종의 성공 결과다. Codex에서 직접 실행한 결과로 표기하지 않는다.
- 최종 diff 검토: 기존 검증 의미 유지, 동일 document/원시 레코드/revision 검증 강화,
  테스트 삭제·skip·timeout 증가 없음. 변경은 해당 E2E 및 TEST_PLAN/TASKS 3파일에 한정한다.

남은 검증: 실제 Safari/모바일 백그라운드 전환. 강제 종료 무손실은 이번 테스트 수정으로
보장하지 않는다. GitHub/Vercel 작업 없음.


## 23. Phase 2-1 조옮김 순수 도메인 엔진 (2026-11-08)

- 기준 `c0e3951`, clean. 기존 단위·통합 391개 및 사용자 Mac Chromium 41/41 통과를 기준선으로 유지한다.
- 신규 `tests/unit/transpose.test.ts` **79개**:
  - C→D/C#/Db 목표 철자, 장조/단조, up/down/nearest 및 +6 동률, 0/옥타브/복합 음정.
  - E#/F, B#/C, Cb/B, 이명동음 조성의 MIDI 무변화·문자 이동, 표기 옥타브 경계.
  - 변형 단음계 음/반음계/겹임시표, 개별 음의 임의 재표기 금지 및 alter/MIDI/옥타브 초과 거부.
  - 자동 선택의 표현 가능성 우선, 조표 단순성, 다중 Part 동률에서 기존 샵 성향, 중립 고정 우선순위.
  - 다중 Part의 다른 조표·혼합 모드 보존, 후속 Part의 지원 불가 조표/MIDI 실패 시 전체 원본 불변.
  - 동결 원본으로 타이/쉼표/리듬/ID/velocity/provenance/모든 메타데이터 보존과 부분 후보 부재.
  - 타이 세그먼트의 동일 Pitch 및 mergeTiedNotes의 단일 지속음 유지.
  - 잘못된 입력/중간 정수 연산/원본 Score/모순된 조표/장단조 변환 거부, 기존 SetKeySignature 회귀.
- 위 79개 중 1개는 지원 같은 모드 조표 450쌍 × 3방향 = **1,350 조합**을 순회한다.
  모든 성공 결과의 목표 tonic/alter·조표·방향·전체 Score 유효성을 검사한다. 이를 별도 1,350개 테스트로 세지 않는다.
- 전체 **33파일 / 470개 통과**(기존 391 + 신규 79), 테스트 삭제/skip/기대값 약화 없음.
  typecheck/lint/check:architecture/build 결과는 TASKS 최신 검증 표에 기록한다.
- 엔진은 순수 후보 계산으로 저장/Command/Undo 이력을 변경하지 않는다. Command 및 미리보기/취소,
  Undo/Redo, 조옮김 후 실제 IndexedDB/OCC·브라우저 기보/재생은 Phase 2-2 이후 통합 검증 대상이다.
- 기존 `tests/e2e/` 41종은 수정하지 않았고 이번에는 **미실행**이다. UI/브라우저 연결이 없는 순수 도메인 단계이므로
  브라우저 실행이 불필요하며 이번 작업의 EPERM 실패로 표기하지 않는다. 이전 EPERM/이후 사용자 성공 기록은 유지한다.
- Score schemaVersion 2/Part.ties/저장 모델/ADR-010/기존 SetKeySignature/피아노 고정 매핑/라이브러리 유지.
  GitHub push 및 Vercel 접근·배포·설정 변경 없음.

## 24. Phase 2-2 TransposeScore Command / Undo·Redo (2026-11-08)

- 기준 `1c74de4`, clean 및 현재 브랜치 포함 확인. Phase 2-1 엔진/79개 테스트는 무변경.
- 신규 transpose-command.test.ts **30개**: 엔진 결과/호출 1회, C→D/C#/Db·방향 전달,
  타이/쉼표/리듬/velocity/provenance/메타데이터 snapshot Undo/Redo, JSON v2 round-trip,
  **10 Part·500음표의 단일 이력·알림**, 같은 목표/0반음/빈·쉼표 옥타브 no-op,
  property order/주입 timestamp와 실제 내용 구분, MIDI 0 이명동음의 실제 편집,
  AddNote/SetKeySignature 혼합 이력, 정상 편집 후 redo 초기화, no-op/실패 후 redo 보존,
  MIDI 상·하한/표기/미지원 조표/장단조/잘못된 입력·Score/후속 Part 실패 원자성.
- 기존 autosave 테스트에 신규 **7개**: dispatch→기존 flush→DB revision·Undo/Redo 복원,
  no-op/실패의 saved 상태·redo·원시 레코드·revision·무알림/무쓰기,
  dirty 상태의 400ms 기한 유지, 저장 오류 중 무재시도,
  실제 IndexedDB adapter + fake-indexeddb의 다른 writer CAS/Tombstone/put 후 abort 원본 보호.
  React 훅 effect/상태는 기존 대역이다. 실제 브라우저 UI 검증이라고 주장하지 않는다.
- 신규 선택 실행 및 Phase 2-1 79개 통과. 전체 **34파일 / 507개 통과**(기존 470 + 신규 37).
  테스트 삭제/skip/기대값 약화/중복 계산 없음. typecheck/lint/architecture/build exit 0.
  아키텍처 55 modules / 153 dependencies, 경계 48파일 위반 0.
- 전체 `npm run test:e2e`: 서버 시작 시 **listen EPERM 0.0.0.0:3010**, exit 1 → **41종 미실행**.
  E2E 소스 무변경. 사용자 기존 Mac 41/41과 이번 버전 미실행을 구분한다.
- UI/미리보기/렌더러/재생/IndexedDB 구현·스키마/ADR-010/Score 모델·라이브러리 변경 없음.
  Phase 2-3 미리보기·취소·확정, Phase 2-4 화면 저장 경합은 미구현/미검증이다.

Mac 재검증:

```bash
cd ~/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

GitHub push/Vercel 작업 없음. 강제 종료 무손실 보장은 추가하지 않는다.

## 25. Phase 2-3 조옮김 미리보기 / 확정 / 취소 (2026-11-08)

- 기준 `848b7c8`, clean 및 Phase 2-1/2-2 커밋 포함 확인.
  사용자 기준선 단위·통합 507개, Mac Chromium 41/41 성공과 이번 실행 결과를 구분한다.
- 신규 transpose-preview.test.ts **23개**: 패널 열기/현재 조성/지원 장·단조 목록/nearest/+6 방향,
  순수 엔진 후보 및 timestamp 유지, 취소/Escape 후 원본·redo·저장 상태 유지,
  단일 dispatch/Undo·Redo/중복 클릭, no-op redo 유지, MIDI 0 이명동음 실제 편집,
  Command 실패·재시도/음역 오류/잘못된 옵션, 편집·Undo·Redo·같은/다른 ID 세션 stale,
  revision-only 변경, React props 갱신 전 conflict/deleted/error, handle 소멸·준비 전 차단,
  다중 Part 후보/타이 보존 및 첫 Part 표시 정책 안내.
- autosave.test.ts 신규 **2개**: 동기 getter 무IO, 실제 저장 전후 revision/status 및 실패·충돌 상태.
  transpose-playback.test.ts 신규 **2개**: preview-open의 기존 재생 정지/메트로놈 유지,
  오디오 초기화 대기 중 열었을 때 늦은 재생 결과 정리. Tone 엔진은 대역이며 실제 오디오 검증이 아니다.
- 위 컴포넌트 테스트는 기존 프로젝트 방식대로 React hooks/element tree 대역과 실제 Store/Command/엔진을 사용한다.
  실제 React DOM 포커스·SVG·네이티브 선택·두 탭 동작은 E2E 및 수동 인수에서 검증해야 한다.
- 기존 507개와 Phase 2-1 79개/2-2 Command 30개/ADR-010 테스트를 삭제하거나 약화하지 않는다.
  최종 전체 단위·통합 및 정적 검사 결과는 TASKS 최신 표에 기록한다.
- 신규 transpose-preview.spec.ts **5종**:
  1. C→D 후보 SVG 확인·취소, 원시 레코드/revision/커서 보존, 기존 Undo/Redo 유지.
  2. 확정 후 D 조표/모든 MIDI 및 F#4 표시, 단일 Undo/Redo, 저장·새로고침 복원.
  3. 미리보기 중 제목 편집 후 오래된 확정 차단 및 실제 편집만 보존.
  4. 같은 context 다른 탭 저장 알림 후 확정 차단, 상대 최신 원시 레코드 보존.
  5. 다른 탭 삭제 알림 후 확정 차단, Escape 취소 및 Tombstone 불변.
- 기존 E2E **41종 무변경**, 합계 **46종/11파일 수집 성공**.
  전체 `npm run test:e2e`는 production build 후 **listen EPERM 0.0.0.0:3010**, exit 1로 서버 시작 실패.
  **46종 브라우저 미실행**이며 수집 성공이나 과거 Mac 41/41을 신규 기능 통과로 표기하지 않는다.
  당시 필수 브라우저 검증 전 로컬 커밋을 보류하고 변경 파일을 유지했다.

Mac 재검증:

```bash
cd /Users/kapital/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e -- tests/e2e/transpose-preview.spec.ts
npm run test:e2e
```

수동/Phase 2-4 인수 대기: 장·단조/이명동음/겹임시표 SVG 시각 확인, 조옮김 후 실제 오디오·타이 지속음,
Safari/모바일 선택·Escape/포커스, 미리보기 중 원본 재생 재시작 시 후보 하이라이트 분리,
실제 두 탭 저장·삭제 및 확정 직후 저장 경합, 충돌 복구 선택지. 강제 종료 무손실은 보장하지 않는다.
Phase 2-4 기능은 구현하지 않는다. GitHub push/Vercel 작업 없음.

### Phase 2-3 최종 사용자 Mac 검증 및 검토

- 사용자가 수정된 현재 구현으로 Chromium Playwright **46/46 통과**를 확인했다.
  기존 41개 및 신규 조옮김 미리보기 5개 모두 성공했다. 위 Codex EPERM 기록은 당시 결과로 유지한다.
  사용자 Mac 실행 결과이며 Codex에서 브라우저를 실행한 것으로 표기하지 않는다.
- 단위·통합 **534/534**, typecheck/lint/architecture/build 통과 확인.
- 추적 파일 7개와 신규 파일 5개를 포함한 총 12파일의 최종 변경 범위를 검토했다.
  후보 생성·취소는 Store/편집 이력/저장 무변경, 확정은 기존 Command 한 번,
  session/revision 불일치와 conflict/deleted/error 차단을 유지한다.
  BroadcastChannel은 알림이고 최종 저장은 기존 IndexedDB OCC가 보호한다.
- Score schemaVersion 2/Part.ties/기존 Command·음악 이론 엔진/IndexedDB 쓰기 경로/ADR-010 변경 없음.
  기능 추가·리팩터링·Phase 2-4 구현 없이 검증된 Phase 2-3 파일만 로컬 커밋한다.
  실제 오디오/Safari/모바일 및 위 Phase 2-4 수동 인수 항목은 별도로 남긴다.

## 26. Phase 2-4 조옮김 기보·재생·저장 통합 검증 (2026-11-08)

- 시작 상태: main, HEAD `45c15f8`, clean. 기존 534개 및 사용자 Mac Chromium 46/46 성공을 기준선으로 보존한다.
- 신규 `tests/integration/transpose-consistency.test.ts` **9개**:
  - C장조→D/Db/C# 및 A단조→B단조: 실제 VexFlow key/음표 철자/임시표 객체와 Tone Frequency(midi,"midi") 입력의 일치.
  - 일반음의 90% gate/절대 tick 간격, 반음계 샵·겹샵·제자리표/반복 임시표 처리.
  - B#4/C5의 동일 MIDI·상이한 오선 위치(3/3.5), Cb4의 표기 옥타브와 MIDI 59.
  - 쉼표·마디 경계 타이/60 BPM에서 단일 어택·2초 지속, Undo/Redo 후 재생 MIDI 및 기보 동등성.
  - 실제 IndexedDB adapter의 저장/repository 재열기·revision2·JSON 내보내기/새 ID 가져오기 후
    전체 Part/ties 및 동일 기보/스케줄 데이터. JSON에 revision 필드 없음/schemaVersion2 유지.
  - 복수 Part의 변환·저장 동등성, 기존 첫 Part만 기보·재생하는 제한 명시(동시 다중 Part 재생 검증이 아니다).
  - 알림 구독 없는 두 저장소의 동시 조옮김 CAS: 한 승자, DB2/원시 레코드 보존,
    패자의 메모리·Undo/Redo 유지, 재시도 거부, Tombstone 후 저장/직접 URL용 openOrCreateScore 차단·원시 Tombstone 불변.
- `tests/unit/transpose-playback.test.ts` **1개 추가**: 원본 재생 중 조옮김 Command 확정 후 기존 핸들 정리,
  다음 Play/Undo/Redo에서 각각 현재 Score 전달. 기존 2개 검증은 유지한다.
- 대역 경계: 실제 VexFlow tickable/accidental 계산을 사용하되 Renderer/Stave/Formatter/그리기는 대역이다.
  Tone Frequency 입력과 triggerAttackRelease 데이터를 캡처하며 오디오 초기화/합성/실제 주파수 출력을 실행하지 않는다.
  React hooks/element tree는 기존 프로젝트 대역, DB는 fake-indexeddb다. 실제 DOM·오디오 실측과 구분한다.
- 전체 **37파일 / 544개 통과**(기존 534 + 신규 10). typecheck/lint/check:architecture/build exit 0.
  아키텍처 57모듈/163의존성, 경계 50파일 위반 0. 제품 코드 및 기존 46종 E2E 변경 없음.
- 신규 `tests/e2e/transpose-integration.spec.ts` **3종**:
  1. 한 시나리오에서 D/Db/C# 각각: SVG notehead 실제 y/조표 glyph/타이,
     후보·원본 분리, 확정/단일 Undo/Redo·DB Pitch/ties, 저장·새로고침·악보함 재열기·재생 상태 확인.
  2. 재생→미리보기 진입 정지→취소 원시 불변, 미리보기 중 원본 재생의 하이라이트 분리,
     재생 중 확정 정지·위치 초기화 및 다시 재생한 D4 하이라이트.
  3. BroadcastChannel 미지원 두 탭의 조옮김/입력 동시 수동 저장, 한 revision 커밋,
     패자 메모리·Undo/Redo 유지·자동 저장/덮어쓰기 차단. 기존 삭제 알림 E2E는 그대로 유지한다.
- `npm run test:e2e -- --list`: **49종/12파일 수집 성공**. 전체 `npm run test:e2e`는
  production build 후 **listen EPERM 0.0.0.0:3010**, exit 1. **브라우저 49종 미실행**이다.
  과거 사용자 Mac 46/46 성공을 신규 3종의 성공으로 간주하지 않는다. Phase 2-4 최종 검증 및 커밋은 보류한다.

Mac 재실행:

```bash
cd /Users/kapital/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e -- tests/e2e/transpose-integration.spec.ts
npm run test:e2e
```

남은 수동 인수: 실제 SVG 시각·폰트/임시표/겹임시표/옥타브 경계, 스피커 오디오 청취 및 타이 지속음,
Safari/모바일 실기기, 재생 중 조옮김 확정의 실제 note-off, 브라우저 두 탭 저장·삭제 동작.
코드 조사와 실행한 데이터 테스트에서 새 제품 결함은 재현되지 않았다. 첫 Part 표시/재생 제한은 기존 계약이며
완전한 다중 Part 동시 기보·재생으로 보고하지 않는다. 강제 종료 무손실 보장은 없다.
Phase 2-5 인수인계: label은 확정된 Score의 Pitch.step/alter/octave에서 파생하고 MIDI만으로 철자를 재생성하지 않는다.
E#/B#/Cb·장/단조·Undo/Redo/저장 복원을 표시 회귀에 재사용할 수 있다. 계이름/음이름 기능은 이번에 구현하지 않았다.

## 27. Phase 2-5 음이름·고정도법 표시 (2026-11-08)

- 기준 main/HEAD `1437418`, clean 확인. 기존 단위·통합 544 및 사용자 Mac Chromium **49/49 통과**를
  기준선으로 보존한다. §26/당시 Codex EPERM 및 수정 전 Mac 48/49 기록을 삭제하지 않는다.
- 신규 단위·통합 **30개**:
  - note-labels.test.ts **16개**: C/C#/Db/E#/B#/Cb, 모든 고정도 음이름, alter ±2, octave 0/9,
    동일 MIDI의 상이한 철자, none/null, 입력 불변, 조표 중복 적용 없음, 세 선택 값/잘못된 값 무시.
  - note-label-rendering.test.ts **10개**: 기본 none/모드 변경, 타이 머리만·쉼표 제외,
    Annotation 소유 이벤트/읽기 전용 SVG 속성, D/Db/C#의 철자와 Undo/Redo,
    조밀한 32분음표 마디 확장, 외곽 viewBox, 재렌더 하이라이트 유지,
    4개/32개 라벨 + 큰 7샵 조표 공간에서 마디 경계 준수.
  - autosave.test.ts **3개** 추가: 모드 변경 시 Store 알림/dirty/Redo/timestamp/DB revision/IO 불변,
    conflict/deleted 상태 유지와 무재시도. transpose-preview.test.ts **1개** 추가: mode만 후보에 전달,
    원본/session/revision/확정 가능 상태 유지·무dispatch/취소 불변.
- Node는 Canvas 폰트 측정이 없어 VexFlow Annotation.getWidth와 큰 조표 시작 여백에 결정적 대역을 사용한다.
  실제 Annotation/StaveNote/Formatter의 연결·간격 계산을 검사하되 SVG 그리기는 대역이다.
  이 경계 테스트로 새 구현의 조표 여백 미차감에 따른 우측 초과를 먼저 재현한 뒤,
  labelled 모드의 실제 note-start inset과 format 폭만 최소 수정했다. 수정 후 경계 테스트 통과.
  React hooks/controlled element 및 fake-indexeddb 대역도 실제 DOM·오디오·기기 폰트와 구분한다.
- 전체 **39파일 / 574개 통과**(기존 544 + 신규 30). typecheck/lint/check:architecture/build exit 0.
  아키텍처 59모듈/170의존성, 경계 52파일 위반 0. 기존 음악 이론/Command/ADR-010 검증 유지.
- 신규 note-labels.spec.ts **3종**:
  1. none→letter→fixed-do→none, SVG 라벨/경계·겹침 확인, 음표 선택/편집 커서/Redo 유지,
     실제 IDB put 호출 0 및 원시 레코드/Score/updatedAt/revision 동등성.
  2. D/Db/C# 후보의 원본/후보 분리, 취소 원시 불변, 미리보기 도중 표시 변경 후 확정 가능,
     확정/Undo/Redo 시 고정도 및 실제 Pitch 일치.
  3. 타이 머리만·쉼표 제외·수정 후 라벨 갱신, 재생 중 표시 전환과 메트로놈/하이라이트 유지,
     JSON 백업 동일성, 새로고침 Score 복원/none 기본값 및 라벨 재표시.
- 기존 **49종 E2E 무변경**, **52종/13파일 수집 성공**.
  전체 npm run test:e2e는 production build 후 **listen EPERM 0.0.0.0:3010**, exit 1로 시작 실패.
  **브라우저 52종 미실행**, 사용자 Mac의 과거 49/49를 이번 신규 UI의 성공으로 간주하지 않는다.
  당시 사용자 지시에 따라 변경을 보존하고 로컬 커밋을 보류했다.

Mac 검증 명령:

```bash
cd /Users/kapital/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e -- tests/e2e/note-labels.spec.ts
npm run test:e2e
```

남은 수동 인수: Unicode/Hangul/𝄪/𝄫 폰트, 매우 높거나 낮은 음역·다중 행·타이·기둥과 라벨 간격,
모바일 실제 화면에서 스크롤/선택/터치, Safari, 실제 오디오 청취 및 표시 전환 중 음성 연속성.
자동 데이터 테스트만으로 스피커·실제 SVG 시각 검증을 주장하지 않는다. 강제 종료 무손실 보장은 없다.
Phase 2-6은 formatNoteLabel/기존 midiFromSpelling/transposeScore와 검증된 Pitch를 재사용할 수 있으며
음역 계산·추천 UI/상태는 이번에 추가하지 않았다. GitHub push 및 Vercel 작업 없음.

### Phase 2-5 최종 검토 및 사용자 Mac 검증 결과

- 사용자가 Mac에서 Chromium E2E **52/52 PASS**를 직접 확인했다. 기존 49개와 라벨 신규 3개를 포함한다.
  위 Codex listen EPERM 기록은 당시 결과로 보존하며 Codex 브라우저 실행 성공으로 표기하지 않는다.
- 단위·통합 **574/574 PASS**, typecheck/lint/architecture/build PASS를 확인했다.
- 추적 11파일 + 신규 5파일의 총 16파일을 검토했다. 음악 철자/고정도법/로컬 모드 상태,
  VexFlow Annotation·원본/후보 전달, 타이·쉼표/하이라이트, 무dispatch·무저장 계약을 유지한다.
  기존 Score v2/Command/Undo·Redo/IndexedDB DB2/ADR-010 경로 및 음악 이론 조옮김 엔진 변경 없음.
- 실제 오디오 청취, Safari·모바일 실기기 및 앞서 명시한 폰트·극단 음역·다중 행 인수는 별도다.
  Phase 2-6은 구현하지 않았으며 GitHub push/Vercel 작업은 수행하지 않는다.

## 28. Phase 2-6 음역 분석 및 조옮김 추천 (2026-11-09)

- 기준 main/HEAD `cbac282`, clean. 단위·통합 574 및 사용자 Mac Chromium 52/52 통과를 기준선으로 유지한다.
- 신규 단위·통합 **40개**:
  - score-range.test.ts **19개**: 단일/복수 음표, 전체/Part별 분석, 빈/쉼표, 타이의 이벤트/발음 수,
    반복 음과 같은 MIDI 이명동음 철자, 복수 Part의 극값, 원본 동결/극값 Pitch 복사,
    숫자 MIDI 0/127 분석과 invalid octave Score의 추천 거부, 잘못된 목표 범위 6종,
    전체 적합 우선/근거리/상행 동률/엔진 Db·Gb 철자, +24 옥타브 추천, 단조/중복 제거,
    no-fit/부분 위반/타이 발음 수, 미지원 조표/MIDI·octave·alter 거부 및 실패 사유,
    동일 입력의 결정적 결과·모든 후보의 기존 엔진 재실행/전체 검증/ID·메타데이터·타이/리듬 일치.
  - range-recommendations-ui.test.ts **11개**: 실제 분석 표시, 목표 MIDI 이름/계산/선택 callback,
    목표 변경 즉시 이전 결과/콜백 무효화, 부분 적합·개별 초과량, 잘못된 입력 5종,
    빈 Score, disabled 상태, MIDI0 이름의 표시 전용 사용과 원본 보존.
  - transpose-preview.test.ts **9개 추가**: 읽기 전용 전체 음역/옥타브 선택→단일 Command/Undo·Redo,
    취소/No-op과 Redo 보존, 목표 변경 후 이전 confirm 차단, 수동 조성 전환,
    편집/revision/conflict/deleted/error 시 오래된 추천 선택·확정 모두 차단.
  - autosave.test.ts **1개 추가**: 실제 IndexedDB adapter+fake-indexeddb 및 기존 훅에서 분석/추천만으로
    Store 알림·이력·timestamp/저장 상태/revision/원시 row/JSON 불변, Repository IO 0 확인.
- UI/훅은 기존 React 대역 패턴으로 검사한다. 단순 element tree와 데이터 검사이며 실제 브라우저 인수와 구분한다.
  기존 엔진·Score 검증 및 ADR-010 테스트/기존 574개를 삭제하거나 약화하지 않았다.
- 전체 **41파일/614개 통과**. typecheck/lint/check:architecture/build exit 0.
  아키텍처 62모듈/186의존성, 경계 55파일 위반 0. 혼합 `type Score` import의 검사기 오탐은 import 분리로 해결했으며 규칙/예외는 추가하지 않았다.
- 신규 range-recommendations.spec.ts **3종**:
  1. 음역/이벤트·발음 수 표시, 목표 입력→+2 추천→취소의 실제 IDB put 0/원시 레코드 보존,
     +24 추천→라벨/미리보기→확정→Undo/Redo→저장/새로고침의 음역 및 Score v2 동등성.
  2. 목표 입력 변경 시 선택 후보/확정 무효화, 추천 중 원본 제목 편집 후 오래된 선택·확정 차단.
  3. 다른 탭 저장/삭제 각 상황에서 추천 선택 차단, 최신 원시 row/Tombstone 불변.
- 기존 E2E **52종 무변경**. 합계 **55종/14파일 수집 성공**.
  전체 `npm run test:e2e`는 production build 후 **listen EPERM 0.0.0.0:3010**, exit 1로 서버 시작 실패.
  **브라우저 55종 미실행**이며 과거 사용자 Mac 52/52를 이번 버전 성공으로 간주하지 않는다.
  사용자 지시에 따라 변경을 보존하고 로컬 커밋 보류한다.

Mac 재검증:

```bash
cd /Users/kapital/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e -- tests/e2e/range-recommendations.spec.ts
npm run test:e2e
```

남은 인수: 실제 브라우저의 추천 입력/상위 후보 선택·옥타브/부분 적합 설명, 두 탭/이탈,
Safari·모바일 실기기, 기보/라벨 폰트/타이와 실제 오디오 청취, 큰 악보의 계산 응답성.
목표 음역은 수치상 MIDI 범위이며 악기 난이도/운지/성대나 연주 능력을 판단하지 않는다.
현재 canonical 모델은 NoteEvent당 단일 Pitch이며 별도 화음/다중 Part 기보·재생을 추가하지 않았다.
Phase 2 전체 인수는 위 브라우저·수동 검증 전 완료로 표시하지 않는다. GitHub push/Vercel 작업 없음.

### Phase 2-6 악보 요약 Locator 회귀 수정 (2026-11-09)

- 사용자 Mac Chromium **36/55 PASS, 19 FAIL**, 신규 추천 E2E 3/3 PASS 보고.
  로컬에 남은 trace.zip/error-context.md 각 19개를 확인했고 모든 trace에서 strict mode violation을 확인했다.
  getByText(/음표 N개/)가 기존 요약 span과 새 score-range의 '표기 음표 N개'를 함께 선택했다.
- 재실행으로 원본 증거가 사라지지 않도록 trace/context를 임시 경로에 보존했다:
  `/var/folders/35/m6dppg413h39y02j8j16qq3h0000gn/T/music-score-locator-evidence-294fcgd8/test-results`.
- 기존 요약 span에 동작·문구·레이아웃 변화 없이 data-testid="score-summary"만 추가했다.
  공통 `tests/e2e/score-summary.ts`의 scoreNoteCount(page,count)는 이 요약 안의 기대 숫자만 선택한다.
- 수정 E2E 8파일/33지점: editor(16), manual-save(5), autosave-navigation(3), piano-preview(3),
  rest(3), edit-cursor(1), settings(1), transpose-preview(1).
  실제 실패한 테스트 수 19와 코드 선택 지점 수 33을 구분한다. 후속 단계에 있어 아직 도달하지 못한 지점도 같은 충돌을 예방한다.
- 8파일에서 새 헬퍼 import/호출을 원래 locator로 역변환하면 HEAD의 원본과 완전히 같음을 검사했다.
  기대 숫자/가시성 assertion/저장·편집 검증은 그대로이며 삭제/skip/first/last/timeout 증가는 없다.
  BPM·쉼표 개수·편집 문구는 새 음역 영역과 겹치지 않아 유지했다. score-range 검증도 그대로다.
- 단위·통합 **614/614 PASS**, typecheck/lint/architecture/build PASS, git diff --check PASS.
  아키텍처 62모듈/186의존성, 경계 55파일 위반 0. helper는 테스트 전용이며 제품 로직은 변경하지 않는다.
- 전체 E2E는 다시 **listen EPERM 0.0.0.0:3010**, exit 1로 서버 시작 실패 → 수정 후 **55종 미실행**.
  수집은 **55종/14파일** 유지. Mac 55/55 확인 전 관련 Phase 2-6 변경과 Locator 수정을 보존하고 커밋 보류한다.

Mac 전체 재검증: `npm run test:e2e` (프로젝트 루트).
기존 Score/음역 알고리즘/Command/Undo·Redo/IndexedDB/ADR-010 변경 없음. GitHub push/Vercel 작업 없음.

### Phase 2-6 최종 검토 및 사용자 Mac 검증 결과 (2026-11-09)

- 사용자가 Locator 수정 이후 Mac에서 전체 Chromium E2E **55/55 PASS**를 직접 확인했다.
  기존 52종과 신규 추천 3종을 모두 포함한다. 위 Mac 36/55·19 FAIL 및 Codex listen EPERM 기록은 당시 결과로 보존한다.
  Codex에서 브라우저 실행에 성공한 것으로 표기하지 않으며, Mac 재검증 전 커밋 보류 조건은 이번 확인으로 해소되었다.
- 단위·통합 **614/614 PASS**(41파일, 기존 574 + 신규 40), typecheck/lint/architecture/build PASS.
- 추적 변경 16개/신규 7개, 총 23파일을 최종 검토했다. score-summary 공통 헬퍼와 신규 테스트를 포함하며
  기존 E2E의 기대 숫자·가시성·편집/저장 assertion을 유지한다. 분석/추천/미리보기는 무dispatch·무저장,
  확정은 기존 Command 1회이며 기준 세션·revision·충돌·삭제 검사를 보존한다.
- Score schemaVersion 2, Part.ties, 기존 Command/Undo·Redo/JSON, IndexedDB DB2 및 ADR-010 계약 유지.
  저장소/자동 저장 구현, 기존 조옮김 엔진, Tone.js/VexFlow 구현과 의존성은 변경하지 않았다.
- 실제 오디오 청취, Safari·모바일 실기기, 폰트·극단 음역·다중 행 시각 인수 및 큰 악보 응답성은 별도다.
  수치상 음역 적합성을 실제 악기 연주 가능성으로 간주하지 않는다. GitHub push/Vercel 작업 및 Phase 3 구현 없음.

## 29. Phase 2 인수 감사 및 Phase 3 검증 계획 (2026-11-09)

- 기준 main `5d43471`, clean. 이번 재실행은 단위·통합 **41파일/614개 PASS**와
  architecture **62모듈/186의존성/경계55파일 위반0**이다. 기존 사용자 Mac Chromium **55/55 PASS** 유지.
  이번 감사에서 E2E/typecheck/lint/build를 새로 실행하지 않았다. 문서/임시 순수 함수 진단만 추가했다.
- 임시 진단(등록된 회귀 테스트 개수에 포함하지 않음):
  - 66세그먼트/65링크 타이의 validate/import 성공 이후 merge 길이가 기대63360 아닌62400ticks,
    chainIdsOf(head)가65개라는 불일치를 재현했다.
  - 1000ticks import 성공 이후 실제 renderer 음가 함수 q/실제 VexFlow ticks4096(온음표16384)를
    canonical 온음표3840으로 환산하면960ticks다. DOM 그리기·폰트·청취 검증은 아니다.
  - 기존614개가 위 두 경계를 검사했다고 주장하지 않는다. 제품 수정/회귀 추가는 H-01/H-02 후속 작업이다.
- 8/64/256마디·복수Part·타이255개 합성 데이터의 추천/위치/병합을 Node에서 측정했다.
  재현 스크립트, 실제3회 값, 실행 환경과 한계는 [감사 보고서](PHASE2_ACCEPTANCE_REPORT.md) §6/부록 참조.
- 최종 판정은 **통상 흐름 자동화 통과, 경계 결함과 수동 인수로 무조건 인수 보류**다.
  [수동 체크리스트](PHASE2_ACCEPTANCE_REPORT.md) §7은 모두 NOT RUN.
  Safari/모바일 실기기/실제 오디오·전반 SVG 시각 인수를 PASS로 간주하지 않는다.
- [마스터 플랜](PHASE3_MASTER_PLAN.md)/[백로그](PHASE3_BACKLOG.md)는 미구현 계획이다.
  rate/loop는 무Command·무저장, clipboard는 원자 Command/Undo/OCC 회귀를 요구한다.
  기존614/55 assertion 유지, 신규 실제 결과만 보고, 제품 구현 전 경계 정책 승인/회귀 시험을 선행한다.
- 문서 링크/상태/ADR-010·Score v2/DB2 일치와 diff 검사를 수행한다. 제품 코드·DB·배포는 변경하지 않는다.
- 문서 스테이징은 `.git/index.lock: Operation not permitted`로 실패했고 공식 권한 요청도
  `sandbox_approval: false` 정책으로 거부되었다. 커밋 미생성/변경 보존, 제품 코드 무변경.

## 30. H-01 긴 타이 지속시간 회귀 (2026-11-09)

- 감사 문서 5개를 먼저 별도 로컬 커밋 `ccf73a7`로 저장했다. 이전 §29의 권한 오류는 당시 기록이다.
- 기존 구현에서 신규 long-tie 단위 테스트 21개 중 **14 FAIL / 7 PASS**로 결함을 먼저 재현했다.
  chainIdsOf/mergeTiedNotes의 64링크 순회 한계가 가져오기 허용 범위와 불일치했다.
- 최종 신규 **28개**(기존614개 유지):
  - long-tie.test.ts **22개**: 1/2/3/63/64/65/66/67/128세그먼트의 JSON·검증·머리/중간/끝 순회와
    단일 지속음, 쉼표 포함, 잘못된 참조/쉼표 참조/67순환/분기/시간 간격/Pitch 불일치 거부·입력 불변,
    128체인 위치별 UpdateNote/Undo/Redo, 끝에서 ResizeNote 전체 교체,
    생성64한계 유지/65생성거부, 역순 저장된128링크의 동일 결과.
  - playback.test.ts **5개 추가**: 66/67/128체인의 Tone 단일 어택·전체 지속시간·마지막 음 하이라이트,
    마지막 세그먼트 중간 Pause/Resume의 남은 길이·Stop/노드 정리,
    잘못된 참조/순환 시 음성·타이머 예약 없이 거부. 실제 Tone 호출은 기존 대역으로 검사한다.
  - transpose-consistency.test.ts **1개 추가**: 66체인 JSON application 가져오기→실제 repository+fake-indexeddb
    열기→조옮김→Undo/Redo→OCC 저장(revision1→2)→재열기→JSON 백업/새 ID 가져오기,
    모두63360ticks/120BPM33초·어택1회·Pitch/ties·원본 JSON 불변. DB2/schema2 유지.
- 전체 **42파일/642개 PASS**, typecheck/lint/architecture/build PASS.
  architecture62모듈/186의존성, 경계55파일 위반0. 제품 변경은 tie.ts 한 파일이다.
- 전체 `npm run test:e2e`는 production build 후 **listen EPERM 0.0.0.0:3010**, exit1로 서버 시작 실패.
  **Chromium55개 미실행**. 기존 사용자 Mac55/55는 수정 전 기준이며 이번 H-01 통과로 전용하지 않는다.
  테스트 삭제/skip/기대값 약화 없음. 사용자 지시에 따라 H-01 커밋 보류, 변경 보존.

Mac 재검증 명령:

```bash
cd /Users/kapital/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```

실제 청취/Safari/모바일 실기기는 미검증. H-02의 1000ticks→960ticks 기보 근사는 별도 미해결로 유지한다.

### H-01 최종 검토 및 사용자 Mac 검증

- 사용자가 수정된 H-01의 Mac Chromium E2E **55/55 PASS**를 직접 확인했다.
  위 Codex listen EPERM과 커밋 보류는 당시 기록으로 보존하며, 이번 확인으로 E2E 검증 조건을 충족했다.
- 단위·통합 **642/642 PASS**, typecheck/lint/architecture/build 및 diff 검사 PASS 기록 유지.
  제품 변경은 tie.ts 한 파일이며 신규 long-tie.test.ts를 포함한 관련10파일을 최종 검토했다.
- 66세그먼트63360ticks 보존, 유효한67/128체인 전체 처리, 오류 체인 거부와 생성64한계 유지.
  Score v2/Part.ties/DB2/ADR-010/기존Command·저장 계약 유지. H-02는 별도 미해결이다.
- 실제 청취/Safari/모바일 실기기는 별도 미검증이며 GitHub push/Vercel 작업 없음.
- 최종 검토에서도 단위·통합642/642를 재실행하여 통과했다. 스테이징은 `.git/index.lock: Operation not permitted`,
  공식 권한 상승 요청은 `sandbox_approval: false`로 거부되어 커밋 미생성/10파일 보존 상태다.

## H-02 — 렌더 전용 정확 음가와 원본 보호 (2026-11-09)

- 기존642개 유지, 신규62개를 더해 **45파일/704개 PASS**.
  - notation-duration.test.ts 39개: 기존18음가, 300=180+120, 비그리디 최소 분해,
    불가/잘못된 입력, 결정성, 이벤트/전체 렌더 예산, 위치/마디 검증, 원본 불변·긴 타이.
  - exact-notation-rendering.test.ts 14개: 실제 VexFlow tick·Dot·strict Voice·Formatter,
    선행/내부/후행 및 1tick GhostNote, note/rest 분해, canonical/가상/행 경계 타이,
    원본 ID·라벨·하이라이트, 실패/취소/경합 시 이전·부분 SVG 제거와 정상 복구.
    DOM drawing은 대역이므로 실제 SVG 육안 인수와 구분한다.
  - staff-notation-error.test.ts 3개: 명시적 안내/복구, 폐기 effect 오류 차단, 원본 선택/후보 읽기 전용.
  - autosave.test.ts 2개: 300/1000의 계획 성공·실패에서 실제 repository+fake-indexeddb 원시 row,
    revision/저장 상태/updatedAt/Undo·Redo·JSON/Store 알림 및 저장 IO 불변.
  - transpose-preview.test.ts 2개: 정확한 후보만 기존 Command로 확정, 불가 후보의 dispatch·이력·저장 차단.
  - transpose-consistency.test.ts 2개: 300/1000 JSON 가져오기→기보 판정→원래 길이의 Tone 호출(gate0.9),
    조옮김/Undo·Redo/OCC 저장·재열기·백업의 길이·메타데이터 보존.
- typecheck/lint(경고0)/architecture/build PASS. H-01의 66세그먼트63360ticks 회귀 포함, tie.ts 변경 없음.
- 기존 rest-rendering의 기대값은 유지한다. 실제 Dot 사용 시 필요한 CSS font 파서만 Node 대역으로 처리한다.
- exact-notation.spec.ts 신규2개: 실제 SVG 점/타이/fragment 위치·선택·라벨/원시 row/복원,
  1000ticks 오류/기존 재생·백업/길이 수정·Undo·Redo/SVG 복구.
- `npm run test:e2e`는 production build 후 **listen EPERM 0.0.0.0:3010**으로 종료했다.
  기존55+신규2=**57개 미실행**, 통과로 집계하지 않는다. 제품 커밋 보류.
- 실제 브라우저 glyph/간격/극단 음역/라벨·타이 겹침, 오디오 청취/Safari/모바일 실기기는 미검증.
  Score v2/Part.ties/DB2/ADR-010/Command·저장·JSON 계약 유지.

Mac 재검증:

```bash
cd /Users/kapital/Documents/01_Kmarx_PROJECT/02_AI_PROJECT/00_music_code
npm run test:e2e
```


### H-02 Mac 점 glyph 실패 조사 및 후속 수정 (2026-11-09)

- 사용자 Mac 결과는 **56/57 PASS**, 실패는 exact-notation의 `.vf-dot` 개수 검사다.
  해당 `test-results/exact-notation-*/trace.zip` DOM snapshot과 error-context를 실제 확인했다.
  두 300tick 이벤트는 각각180+120으로 분해됐으며, `exact-note`와 `exact-rest`의 첫 fragment 아래
  `.vf-notehead > text`에 실제 SMuFL augmentationDot **U+E1E7**가 각각 하나씩 존재한다.
  `.vf-dot` wrapper는 없다. 설치 VexFlow5의 Dot.draw→Element.renderText→SVGContext.fillText 경로와 일치한다.
- E2E는 원본 staff의 `[data-event-id] .vf-notehead text`를 정확한 U+E1E7 문자로 필터한다.
  기존 총2개 기대값을 유지하고 음표/쉼표 각각의 점 가시성 검사도 추가했다. 삭제/skip/timeout 증가는 없다.
- trace의 SVG 루트에는 `pointer-events="none"`이 있고 VexFlow SVGContext 기본값도 동일하다.
  기존 H-02 fragment 클릭 위임을 위해 원본 이벤트 그룹만 `pointer-events="visiblePainted"`로 지정했다.
  새 단위 테스트의 실패→수정 후 통과를 확인했다. 재생 하이라이트/라벨의 기존 검사는 유지하고
  새 DOM 속성을 기대값에 추가했다. Dot 생성·음가 계산·저장 경로는 수정하지 않았다.
- 전체 **45파일/705개 PASS**(기존704+포인터 회귀1), typecheck/lint/architecture PASS.
  실제 브라우저 클릭·glyph 인수는 수정 후 전체 E2E 결과와 구분한다.
  ego-browser 진단은 로컬 macOS 서비스 연결 오류로 시작하지 못했다.
- 기존 Mac trace를 지우지 않도록 E2E 출력 경로를 `/tmp/music-score-h02-dot-20261109-1459`로 분리했다.
- 수정 후 Codex 전체 E2E 재시도 역시 **listen EPERM 0.0.0.0:3010**으로 서버 시작 실패했다.
  따라서 **57개 미실행**이며, 사용자 Mac56/57은 수정 전 결과다. 수정 후 통과로 전용하지 않는다.
  Mac `npm run test:e2e` 전체 재검증이 필요하며 제품 커밋은 보류한다.
- 수정 후 별도 `npm run build`도 PASS. 작업 트리 및 staged diff 공백 검사 PASS.


### H-02 투명 pointerRect 클릭 실패 조사 (2026-11-09)

- 후속 사용자 Mac56/57은 점 검사 통과 후 `.vf-notehead.click()`에서 실패했다.
  보존된 trace의 rect(x199.408/y95/56.273×35)는 exact-note 두 번째 fragment 내부에 있다.
  VexFlow StaveNote.draw→SVGContext.pointerRect가 notehead 뒤에 생성한 정상 선택 영역이다.
  pointer-events=auto는 자식 rect에 명시돼 있으며 그룹 visiblePainted도 실제 DOM에 반영돼 있다.
- 제품 코드는 추가 변경하지 않는다. 일반 사용자 입력이 도달하는 fragment 그룹을 일반 click/tap하고,
  각 클릭 중심이 해당 그룹 자식에 hit되는지 검사한다. 형제 notehead를 직접 클릭하도록 강제하지 않는다.
- 기존 E2E2개/전체57개 유지. 첫 scenario에 D4 인접 음표를 추가하고 첫·둘째 조각을 번갈아 선택,
  인접 음표 오선택 방지, 쉼표 두 조각, 라벨 후 선택, Undo/Redo 후 기보 및 원시 row/저장/복원을 검사한다.
  원래 점 총2개/각각 가시성/가상 타이/300=180+120 assertions는 유지한다.
  모바일 에뮬레이션(hasTouch)에서도 일반 tap으로 같은 경로를 추가 검사한다.
- staff-notation-error 단위 테스트1개 추가: 원본/인접/쉼표 rect의 closest ID 전달, 미지 ID 거부,
  미리보기 읽기 전용 및 입력 Score 불변. 단위 검증을 브라우저 클릭 통과로 대신하지 않는다.
- 관련3파일/41개 PASS, typecheck/lint/architecture PASS. 전체 및 E2E 결과는 아래에 별도 기록한다.
- 이번 조사 최종 검증: 전체 **45파일/706개 PASS**. typecheck/lint/architecture/build PASS.
  기존705개와 rect 위임1개를 유지한다. H-01 및 300/960/1000tick H-02 회귀 포함.
- 전체 E2E는 `/tmp/music-score-h02-pointer-20261109-review`로 출력 경로를 분리해 기존 Mac trace를 보존했다.
  **listen EPERM 0.0.0.0:3010**으로 서버 시작 실패, **57개 미실행**.
  첫·둘째 조각/인접 음표/쉼표/터치의 수정 후 브라우저 결과는 미검증이다.
  단위 통과로 이를 대체하지 않는다. Mac `npm run test:e2e` 후 인수·제품 커밋을 진행한다.


### H-02 최종 사용자 Mac 인수 (2026-11-09)

- 사용자가 최종 수정 후 **Mac Chromium 전체57/57 PASS**를 직접 확인했다.
  기존55개와 H-02 신규2개를 유지한다. 앞선 Codex EPERM/두 차례 Mac56/57 실패 기록은 당시 이력이다.
- 단위·통합 **45파일/706개 PASS**, typecheck/lint/architecture/build·diff 검사 PASS 기록 유지.
  H-01 긴 타이63360ticks, 300/960 정확 기보·1000 오류/오래된 SVG 제거, 실제 SVG 점·타이,
  두 fragment/인접 음표/쉼표 선택·라벨/모바일 에뮬레이션, JSON·저장/Undo·Redo 불변 검증 포함.
- Score v2/Part.ties/DB2/ADR-010/Command·재생 gate·조옮김/저장 계약 유지.
  실제 오디오 청취/Safari/모바일 실기기와 추가 육안 인수는 별도다.
- 정책 문서2개와 H-02 제품/테스트/검증 문서를 분리해 로컬 커밋 대상으로 검토한다.
  GitHub push 및 Vercel 작업은 수행하지 않는다.
- 최종 로컬 커밋 검토 중 `npm run test`를 재실행하여 **45파일/706개 PASS**를 다시 확인했다.


## P3-01~03 — 비파괴 연습 속도 (2026-11-11, Claude Code)

- 단위·통합 **46파일/759개 PASS**(기존706 유지 + 신규53). `tests/unit/practice-rate.test.ts`:
  - 순수 계약: 범위 0.25–1.5/기본 1, 유효·무효 rate(0/음수/NaN/Infinity/범위 밖/비숫자),
    120BPM×50%=실효60, 20×0.25=5 및 400×1.5=600 무clamp, 무효 값 RangeError.
  - Tone 예약(대역): rate 생략=100%와 동일, 50%에서 모든 onset·길이 2배/피치 동일, 0.25/0.5/1/1.5 커서,
    메트로놈 간격, 타이 단일 어택 길이, pause/resume 잔여 길이, Score/tempo/JSON 불변, 무효 rate는 음성 생성 전 거부.
  - 재예약: 재생 중 변경 시 tick 보존·이전 음성 dispose 1회·잔여 음만 재예약, 연속 변경 시 음성 누적 없음,
    동일 값 no-op, paused 변경 후 resume 적용, stop 후 no-op, 무효 값은 진행 중 재생 불변,
    타이 중간 변경 1회 재어택, 메트로놈 클릭 중복 없는 재예약.
- typecheck/lint/architecture(63모듈/192의존성/56파일 위반0) PASS.
- Chromium E2E **59/59 PASS**(기존57+신규2, 프로덕션 build 포함, Claude Code 세션에서 직접 실행).
  `practice-rate.spec.ts`: 기본100%/슬라이더 속성/프리셋/실효 BPM 표시와 악보 템포 120 유지,
  키보드 ±5%·Home 25%·End 150%, 재생 중 변경 후 tick 비초기화·계속 진행·하이라이트 1개,
  일시정지 중 변경 tick 유지, 정지 후 설정 유지, **IndexedDB 원시 row(revision 포함) 완전 동일**, 새로고침 100%,
  모바일 hasTouch 에뮬레이션 tap.
- NOT RUN: 실제 오디오 청취, Safari/WebKit/Firefox, 모바일 실기기. 브라우저 E2E는 커서 진행과 DOM을 검사하며
  실제 재생 속도의 청각적 정확성을 측정하지 않는다(시간 정확성은 Tone 호출 인자 단위 검증에 한정).


## P3-04~05 — A–B 반복 (2026-11-11, Claude Code)

- 단위·통합 **47파일/797개 PASS**(기존759 유지 + 신규38). `tests/unit/ab-loop.test.ts`:
  - 순수 계약: 전체 마디 길이, 범위 검증(NOT_INTEGER/EMPTY_RANGE/OUT_OF_SCORE), 4/4·6/8 마디→tick,
    잘못된 마디 범위 null, wrap 계산에서 B가 다음 pass에 속함.
  - 예약(Tone 대역): A에서 시작·범위 밖/B 시작 이벤트 제외, 30 pass의 정확한 시각·중복 없음·단조 증가·음성 1개,
    다음 pass가 항상 미리 예약되되 적체가 없음, 커서/하이라이트 wrap, A 교차음 잔여 1회 어택과 B clip,
    타이의 B clip 및 타이 중간 시작, 자연 종료 없음·Score/JSON 불변, Stop 후 추가 예약 없음,
    pause/resume, 메트로놈 `[A,B)`·경계 클릭 1회·토글 재예약, rate 결합과 loop 중 rate 변경.
  - live 변경: OFF 시 현재 tick에서 선형 종료, ON 시 범위 안 tick 유지/밖이면 A 이동, paused 적용,
    동일 범위·종료 후 no-op, 잘못된 범위는 음성 생성 전·live handle 모두 거부하고 재생 불변.
- typecheck/lint/architecture(63모듈/192의존성/56파일 위반0) PASS.
- Chromium E2E **61/61 PASS**(기존59+신규2, 프로덕션 build 포함, Claude Code 세션에서 직접 실행).
  `ab-loop.spec.ts`: 3–4마디 `[7680,15360)` 반복에서 E4/G4만 하이라이트·wrap·20회 표본 모두 범위 안,
  해제 후 자연 종료와 하이라이트 0, 잘못된 범위 안내와 미적용, hidden 시 정지,
  **IndexedDB 원시 row 완전 동일**, 편집 시 정지 및 유효 범위 유지, 새로고침 초기화, 모바일 hasTouch tap·가로 넘침 없음.
- NOT RUN: 실제 오디오 청취(PRD의 "audible stuck notes 없음"은 예약 인자·DOM으로만 검증), Safari/WebKit/Firefox,
  모바일 실기기, 장시간 반복 drift 실측, 메인 스레드 정지 상황.


## P3-06 — 연속 구간 선택 (2026-11-12, Claude Code)

- 단위·통합 **48파일/811개 PASS**(기존797 유지 + 신규14). `tests/unit/range-selection.test.ts`(실패 선확인):
  - `[start,end)` 포함 규칙(시작 경계 포함·끝 경계 제외), 시간순 원본 event ID, 쉼표/빈 구간/빈 마디 선택,
    전체 타이 체인과 내부 링크 포함, 부분 타이 `CUTS_TIE` 거부와 체인 마디 안내, 이벤트 중간 경계 `CUTS_EVENT`,
    NOT_INTEGER/EMPTY_RANGE/OUT_OF_SCORE, 첫 Part 한정, Score 직렬화 불변, 100세그먼트 체인,
    마디 번호(4/4·3/4)→tick, 범위 밖·역순·비정수 마디 거부.
- typecheck/lint/architecture(65모듈/201의존성/58파일 위반0) PASS.
- Chromium E2E **63/63 PASS**(기존61+신규2, 프로덕션 build 포함, Claude Code 세션에서 직접 실행).
  `range-selection.spec.ts`: 1마디 선택의 tick/개수/악보·목록 하이라이트, 단일 이벤트 선택(`aria-pressed`)과 독립,
  타이를 자르는 2마디/3마디 단독 선택 거부와 안내, 키보드 Enter로 2–3마디(음표2·쉼표1) 선택,
  커서 이동으로 인한 SVG 재렌더 후 하이라이트 유지, 역순 마디 거부, 빈 마디 선택과 해제 버튼,
  **IndexedDB 원시 row 완전 동일**, 조옮김 미리보기 DOM에 하이라이트 없음,
  편집 시 무효화와 Undo/Redo로 되살아나지 않음, 새로고침 초기화, 모바일 hasTouch tap.
- NOT RUN: Safari/WebKit/Firefox, 모바일 실기기, 스크린리더, 하이라이트 색 대비의 사람 눈 확인, 대형 악보 성능.


## P3-07 — Copy/Paste 엔진 (2026-11-12, Claude Code)

- 단위·통합 **49파일/825개 PASS**(기존811 유지 + 신규14). `tests/unit/clipboard.test.ts`(실패 선확인):
  - Copy: 상대 tick·쉼표·앞뒤 gap(lengthTicks)·타이, Pitch 철자/MIDI/velocity/provenance 보존,
    payload와 Score의 객체 비공유, Score 직렬화 불변, CUTS_TIE/CUTS_EVENT/OUT_OF_SCORE/EMPTY_SELECTION 거부.
  - Paste 성공: 빈 대상에 같은 상대 위치, fresh ID와 타이 참조 매핑, 원본 이벤트·원본 Score 객체 불변,
    5회 연속 붙여넣기 후 ID 유일, 박 위치가 달라 경계를 넘는 음표의 재분할과 체인 연결(체인 구성원이 분할되는 경우 포함),
    JSON 왕복 동일·updatedAt 불변, 8분음표 단위 8개 offset에서 성공 결과의 validateScore 통과와 병합 음(소리) 동일.
  - Paste 거부(부분 적용 없음): 대상 점유(시작·payload의 후행 gap·자기 자신 위), session 객체 동일(past/future 불변),
    마디 부족·음수/비정수 위치, 경계를 넘는 쉼표(NOT_NOTATABLE), 빈 payload, 새 ID 미발급(DUPLICATE_ID), 없는 Part.
  - 이력: 성공한 Paste는 Undo 1회로 원본 Score 객체로 돌아가고 Redo 1회로 같은 결과 객체가 된다.
- typecheck/lint/architecture(67모듈/211의존성/60파일 위반0) PASS.
- Chromium E2E **63/63 PASS**(신규 없음. UI 변경이 없어 회귀 확인으로만 실행).
- NOT RUN: 화면 조작을 통한 복사·붙여넣기, 저장/재열기/두 탭 충돌 통합(P3-08), 대형 악보 성능.


## P3-08 — Copy/Paste UI 및 저장 통합 (2026-11-12, Claude Code)

- 단위·통합 **50파일/826개 PASS**(기존825 유지 + 신규1). `tests/integration/paste-persistence.test.ts`(fake-indexeddb):
  Copy 후 store/저장본 불변, 타이 포함 Paste의 ID·tick·타이·병합 길이, Undo 후 저장=원본, Redo 후 재열기=붙여넣은 Score,
  점유 대상 재붙여넣기 거부 시 store 상태 객체·저장본 불변, JSON 백업 왕복 일치와 clipboard/selection 미포함, schemaVersion 2.
- typecheck/lint/architecture(68모듈/217의존성/61파일 위반0) PASS.
- Chromium E2E **67/67 PASS**(기존63+신규4, 프로덕션 build 포함). `tests/e2e/copy-paste.spec.ts`:
  1. 선택·clipboard가 없으면 두 버튼 비활성, 빈 마디 복사 거부, 타이 체인(2–3마디) 복사 후 **IndexedDB 원시 row 완전 동일**,
     점유 대상/마디 부족 붙여넣기 거부 시 이벤트 수·마디 수·원시 row 불변, 5마디 붙여넣기 성공(저장 tick/길이/MIDI,
     타이 2개, ID 유일, revision 정확히 +1, 커서 23040으로 이동, 선택 해제), 같은 clipboard로 재붙여넣기(ID 7개 유일, 타이 3개,
     revision +2), Undo 1회=첫 붙여넣기 상태와 저장본 일치, Redo 복원, 편집 후 stale 선택 복사 불가(버튼 비활성),
     append 모드 붙여넣기 안내, 다운로드한 JSON 백업=저장본이며 clipboard/selection 미포함, 새로고침 후 악보 유지·clipboard 비움.
  2. 두 탭 OCC(BroadcastChannel 비활성): 다른 탭이 먼저 저장한 뒤 붙여넣으면 저장 충돌 표시·저장 버튼 비활성,
     원시 row 불변(다른 탭 제목 유지·붙여넣은 이벤트 없음), 패자 탭의 편집과 Undo/Redo 유지.
  3. Tombstone: 다른 탭에서 삭제된 뒤 붙여넣어도 원시 row가 Tombstone 그대로이고 직접 URL은 DELETED.
  4. 모바일 hasTouch(390×844) tap으로 복사·붙여넣기, 저장 확인, 가로 넘침 없음.
- 주의: E2E 4개는 구현 전 실패 실행 없이 구현 후 처음 실행했다.
- NOT RUN: Safari/WebKit/Firefox, 모바일 실기기, 스크린리더, 대형 악보 성능, 사람의 수동 사용 확인.


## P3-09 — 원자 Cut (2026-11-12, Claude Code)

- 단위·통합 **51파일/832개 PASS**(기존826 유지 + 신규6). `tests/unit/cut.test.ts`(실패 선확인):
  구간 이벤트·내부 타이만 삭제하고 나머지 이벤트 객체·마디 수·updatedAt 불변, 입력 Score 직렬화 불변, JSON 왕복,
  payload가 Copy와 동일하고 같은 자리에 붙여넣으면 병합 음(소리) 동일, 범위 밖 타이 보존, 100세그먼트 체인 전체 Cut 후 타이 0,
  계획 단계 거부(타이 절단·이벤트 중간·빈 구간·악보 밖·역전·비정수·Part 없음), Command 단계 거부
  (`INVALID_SELECTION`/`NOTHING_TO_CUT`/`PART_NOT_FOUND`, 첫 Part 아님)와 session 객체 동일, Undo 1회=원본 객체·Redo 1회=같은 결과.
- typecheck/lint/architecture(68모듈/219의존성/61파일 위반0) PASS.
- Chromium E2E **69/69 PASS**(기존67+신규2, 프로덕션 build 포함, UI 구현 전 실패 확인). `tests/e2e/cut.spec.ts`:
  선택 없으면 버튼 비활성, 타이를 자르는 구간은 선택 자체가 거부되어 Cut 불가, 빈 마디 Cut 거부 시 이전 clipboard·
  이벤트 수·**IndexedDB 원시 row 불변**, 성공 시 이벤트 1개만 남고 타이 0·마디 8개 유지·revision 정확히 +1·clipboard 교체·선택 해제,
  Undo 1회 후 저장 Part가 원본과 동일하고 clipboard는 유지, Redo, 5마디에 붙여넣기(새 ID·타이 재구성), 새로고침 후 유지,
  모바일 hasTouch tap으로 Cut→Paste와 가로 넘침 없음.
- NOT RUN: Safari/WebKit/Firefox, 모바일 실기기, 스크린리더, 대형 악보 성능, Cut 전용 두 탭 OCC/Tombstone E2E, 수동 사용 확인.


## P3-10 — Phase 3 통합 인수 (2026-11-12, Claude Code)

- 단위·통합 **51파일/832개 PASS**(변경 없음). typecheck/lint/architecture(68모듈/219의존성/61파일 위반0) PASS.
- Chromium E2E **70/70 PASS**(기존69+신규1, 프로덕션 build 포함). `tests/e2e/phase3-integration.spec.ts`:
  입력(온음표, 마디 경계 타이) → 조옮김 C→D 확정(저장 음높이·fifths 2) → letter 라벨이 조옮김된 음을 표시 →
  2–3마디 선택·복사 → 5마디 붙여넣기 → 1마디 잘라내기 → 7마디 붙여넣기(저장 이벤트 5개·타이 2개·ID 고유) →
  150% + A–B 반복 5–6마디 재생 중 재생 tick이 [15360, 23040) 유지와 재생 하이라이트 1개 →
  라벨/선택/clipboard/rate/loop 후 **IndexedDB 원시 row 불변** → JSON 백업 = 저장 Score, 연습·UI 키 없음 →
  Undo 4회로 단계별 복원(조표 0 포함)·Redo 4회 후 저장 Score 동일 → 새로고침 후 연습·UI 상태 기본값 복귀 →
  악보함에서 재열기 후 저장 Score 동일.
- 인수 테스트라 실패 선확인 없음(첫 실행 통과). 재현된 결함 없음, 제품 수정 없음.
- 이 흐름에 미포함: 두 탭 OCC, Tombstone, 손상 row, 거부/no-op. 기능별 기존 E2E 통과로 유지 확인.
- NOT RUN: 수동 UAT-C/S/A/T/R 전부(Mac Chrome 수동, Safari, 실제 청취, iPhone/Android 실기기, hidden/강제 종료 복구),
  WebKit/Firefox 자동화, 스크린리더, 대형 악보 성능(H-03).


## H-03 — 대형 악보 브라우저 측정 (2026-11-12, Claude Code)

측정 전용이며 PASS/FAIL 기준이 아니다. 재현: `npm run perf:browser`(환경변수 `PERF_SAMPLES`, `PERF_OUT`).
환경: Apple M2 / 16GB / macOS 27.0.1, Playwright Chromium 158.0.8127.18(headless), Node v22.22.3, 프로덕션 build,
제품 코드 `39c636f`. 합성 fixture(마디마다 4분음표 C4 D4 E4 G4, tied는 마디 끝 G4를 다음 마디 첫 G4에 연결).
각 항목 5회, 표기는 중앙값[최소–최대] ms. "편집"은 마디 추가, "추천"은 넓은 목표(MIDI 62–74)의 long task 최대값이다.

| fixture | 음표/타이 | 악보 SVG 노드 | CPU | 열기 wall | 라벨 전환 long task | 편집 입력 지연 | Undo 입력 지연 | 추천 long task | 추천 더블클릭 long task 합 |
|---|---|---:|---:|---|---|---|---|---|---|
| small 8마디 | 32/0 | 290 | 1× | 62[55–262] | 0[0–0] | 24[16–48] | 24[16–24] | 0[0–0] | 0[0–0] |
| small | | | 4× | 184[179–222] | 0[0–0] | 32[24–32] | 24[24–24] | 0[0–0] | 0[0–0] |
| medium 64마디 | 256/0 | 2292 | 1× | 104[92–204] | 0[0–55] | 40[40–56] | 40[40–40] | 0[0–0] | 0[0–0] |
| medium | | | 4× | 303[294–358] | 137[132–190] | 136[136–144] | 136[128–144] | 112[105–161] | 182[178–185] |
| large 256마디 | 1024/0 | 9156 | 1× | 144[136–259] | 172[163–195] | 144[136–160] | 152[136–152] | 86[83–94] | 159[157–167] |
| large | | | 4× | 634[605–725] | 747[724–814] | 632[608–656] | 624[608–696] | 385[367–398] | 696[679–709] |
| multi 64마디×4Part | 1024/0 | 2292 | 1× | 80[76–166] | 0[0–0] | 40[40–56] | 40[40–40] | 80[77–90] | 158[156–159] |
| multi | | | 4× | 301[295–422] | 149[144–210] | 144[136–160] | 136[136–144] | 364[347–392] | 660[640–673] |
| tied 256마디 | 1024/255 | 9537 | 1× | 153[148–409] | 170[166–196] | 152[152–176] | 152[144–152] | 431[428–459] | 851[849–857] |
| tied | | | 4× | 698[635–784] | 791[724–893] | 672[632–736] | 632[624–640] | 1888[1855–1925] | 3725[3637–3752] |

- 좁은 목표(60–62) 추천은 넓은 목표와 같은 수준이다(large 1× 96, tied 1× 441, tied 4× 1933). 목표 폭은 계산량을 줄이지 않는다.
- 추천 버튼 더블클릭은 계산이 두 번 실행되어 약 2배다.
- 20ms 타이머의 최대 지연은 각 long task 길이와 거의 같다(예: tied 4× 추천 1889ms). 자동 저장 타이머도 그만큼 늦는다.
- heap(GC 후): 열기 직후 6.7–8.4MB, 추천 후 9–22.4MB. 문서 전체 노드는 최대 11851개(tied).
- multi는 첫 Part만 그리므로 화면 비용은 medium과 같고 추천 비용만 전체 Part 기준으로 커진다.
- 0은 50ms 미만이라 long task로 잡히지 않았다는 뜻이다. select 변경은 Event Timing 대상이 아니어서 라벨 전환 입력 지연은 측정되지 않았다.
- 4종은 한 번의 실행, tied는 측정 스크립트 기대값(타이 뒷 세그먼트는 라벨 없음, 769개) 수정 후 같은 세션에서 따로 실행했다.
- NOT RUN: Safari/Firefox, 실제 모바일·저사양 기기(4× 감속은 근사), 재생 중 부하, 256마디 초과, 긴 단일 타이 체인,
  Undo 이력 누적 메모리, 실제 사용자 악보. 표본 5회는 백분위나 SLA의 근거가 아니다.
- 수용 조건(기준 기기·최대 악보·허용 지연)은 합의되지 않았다. 이 측정으로 성능 PASS나 지원 상한을 선언하지 않는다.

## H-03 개선 — 256마디급 (2026-11-13, Claude Code)

측정 전용이며 PASS/FAIL 기준이 아니다. 환경은 위 "H-03"과 같다(Apple M2, Chromium 158 headless, 프로덕션 build, 5회, 중앙값 ms).
"이전"은 `9bc3631`, "이후"는 미커밋 작업 트리. 같은 세션에서 연달아 측정했다.

**프로브 수정 안내:** 1차 측정은 클릭을 `getByRole`로 수행해 Playwright의 접근성 이름 계산(256마디에서 약 115ms)이
타이머 지연과 wall에 섞였다. 지금은 미리 잡은 요소 핸들로 클릭한다. 아래 "이후" 값은 수정된 프로브 기준이다.
long task와 입력 지연은 두 프로브에서 같은 의미다.

| fixture | CPU | 편집 long task 이전→이후 | 편집 입력 지연 이전→이후 | Undo long task 이전→이후 | 추천 long task 이전→이후 | 더블클릭 long task 합 이전→이후 |
|---|---:|---|---|---|---|---|
| medium 64마디 | 4× | 179 → 0 | — → 56 | — → 0 | 159 → 113 | 300 → 110 |
| large 256마디 | 1× | 225 → 0 | 232 → 24 | 224 → 0 | 140 → 91 | 268 → 89 |
| large | 4× | 1091 → 70 | 1112 → 80 | 1082 → 68 | 628 → 388 | 1192 → 387 |
| multi 64마디×4Part | 1× | 0 → 0 | — → 24 | — → 0 | 136 → 89 | 257 → 84 |
| multi | 4× | — → 0 | — → 56 | — → 0 | 563 → 399 | 1093 → 369 |
| tied 256마디(타이 255) | 1× | 235 → 0 | — → 32 | — → 0 | 725 → 120 | 1432 → 112 |
| tied | 4× | 1144 → 85 | — → 104 | — → 72 | 3102 → 492 | 7851 → 487 |

- "—"는 이전 회차에서 그 값을 따로 기록해 두지 않았다는 뜻이다(측정하지 않은 것이 아니라 비교 표에 옮기지 않음).
- 이후 코드의 편집 후 20ms 타이머 최대 지연(수정된 프로브): large 1× 17[7–28], 4× 77[59–81], tied 1× 20, 4× 88.
  편집 wall은 large 1× 48, 4× 126.
- **변하지 않은 항목(전체 그리기):** large 열기 wall 1× 256 / 4× 989, long task 135 / 560. 라벨 전환 long task 1× 288 / 4× 1241.
  tied도 같은 수준(열기 259 / 1066, 라벨 281 / 1333).
- 악보 SVG 노드는 줄 그룹만큼 늘었다(large 9156 → 9220). 추천 후 heap은 large 22.6 → 17.3MB, tied 19.9 → 16MB.
- 수정된 프로브로 기준선을 다시 잰 회차는 기기 부하로 전반적으로 느렸다(변경하지 않은 large 열기 long task가 257로
  이후 회차 135의 약 1.9배). 그래서 표의 "이전" 값은 같은 세션의 앞선 회차(1차 프로브, long task 기준) 값을 썼다.
  부하가 걸린 회차의 값(large 1× 편집 long task 293, 4× 1278, tied 4× 추천 3697)은 참고로만 남긴다.
- 회귀 테스트: `tests/unit/staff-row-reuse.test.ts`(같은 Score는 SVG·줄 노드 유지, 한 마디 편집은 그 줄만 교체, 줄 추가·삭제,
  라벨/조표 변경·실패 시 전체 무효화, 다른 요소와 공유 없음, 떼어진 SVG 재사용 금지, 줄을 넘는 타이),
  `tests/e2e/staff-row-reuse.spec.ts`(실제 브라우저에서 커서 이동·음표 입력·Undo/Redo·라벨 변경 시 줄 노드 유지/교체).
- 실행 결과(최종 코드): typecheck/lint PASS, unit·integration 52파일/838개 PASS, architecture 위반 0, build PASS,
  Chromium E2E 71/71 PASS.
- NOT RUN: Safari/Firefox, 실제 모바일·저사양 기기, 실제 청취, 재생 중 부하, 256마디 초과, 긴 단일 타이 체인,
  Undo 이력 누적 메모리, 수동 UAT. 허용 지연 수치가 합의되지 않아 성능 PASS를 선언하지 않는다.

## 수동 UAT 사전 점검 — WebKit 자동 실행 (2026-11-13, Claude Code)

수동 UAT-S/A/T의 **대체가 아니다**. 제품 코드 `6b70db9`, Playwright 1.65.0, WebKit 27.2(build 2388), macOS 27.0.1.
기존 E2E 71개를 프로젝트 "Desktop Safari"와 "iPhone 15"(에뮬레이션)로 실행. 임시 설정 파일은 실행 후 삭제했다.

| 조건 | PASS | FAIL | 실패 내용 |
|---|---:|---:|---|
| WebKit Desktop Safari | 69 | 2 | `editor.spec.ts:157` JSON 다운로드, `storage-concurrency.spec.ts:30` 패자 JSON 백업 |
| WebKit iPhone 15 에뮬레이션 | 69 | 2 | 위와 같은 2개 |

- 4건 모두 `download.suggestedFilename()`이 한글 NFD로 와서 NFC 기대값과 달랐다(NFC 정규화 후 동일). 기대값은 약화하지 않았다.
  해당 두 테스트의 단언 이후 단계(JSON 내용 확인·복원, Undo/Redo·새 ID 저장)는 WebKit에서 실행되지 않았다.
- NOT RUN(사람·실기기 필요): UAT-S 실제 Mac Safari 27.0.1 수동, UAT-A 실제 청취(A-01~05와 rate/loop 경계),
  UAT-T 실제 iPhone Safari/Android Chrome, UAT-C Mac Chrome 수동, UAT-R 이탈/강제 종료. Firefox도 실행하지 않았다.
- 후속 재실행(NFD 처리 후, 같은 날): Chromium 71/71 PASS, 단위·통합 840 PASS. WebKit 142개 중 141 PASS / 1 FAIL.
  NFD 4건은 해소. 남은 1건은 `piano-preview.spec.ts:70`의 WebKit Desktop 간헐 실패(단독 8회 반복 중 1회, 음표 3개 기대·2개 저장)로
  원인 미조사·미해결이며 Chromium에서는 재현되지 않았다.

## WebKit 간헐 실패 수정 — 첫 악보 그리기 중 건반 밀림 (2026-11-13, Claude Code)
대상: `piano-preview.spec.ts:70`(같은 건반 3회 연속 클릭 → 음표 3개). 원인은 TASKS §17 참조
(첫 악보가 그려지며 건반이 303px 밀려 `pointerup`이 건반 밖에 떨어짐 → `click` 유실).

| 실행 | 조건 | 결과 |
|---|---|---|
| 수정 전 재현(임시 진단 spec) | WebKit Desktop, 40회 / 60회 반복 | 각 1회 실패(UI·저장 모두 음표 2개) |
| 수정 후 재현(같은 spec) | WebKit Desktop, 120회 반복 | 120 PASS |
| 수정 후 원래 테스트 반복 | WebKit Desktop + iPhone 15 에뮬레이션, 각 40회 | 80 PASS |
| 단위·통합 | `npm run test` | 52파일 / 841 PASS(높이 예약 테스트 1개 추가) |
| E2E | Chromium | 71 / 71 PASS |
| E2E | WebKit Desktop Safari + iPhone 15 에뮬레이션 | 142 / 142 PASS |

- typecheck, lint, architecture(위반 0), `git diff --check` PASS. 테스트 삭제·skip·기대값 약화 없음. 임시 진단 spec과 임시 WebKit 설정은 삭제했다.
- NOT RUN: 실제 Mac Safari·실기기·실제 청취(UAT-S/A/T/C/R), Firefox. WebKit 자동 실행은 실제 Safari 앱의 대체가 아니다.

## 공개 시험 주소 자동 점검 (2026-11-13, Claude Code)
대상 `https://00musiccode.vercel.app`(코드 `9a8b3dc`). 기존 E2E 71개, 로컬 서버 없이 배포 주소로 실행. 임시 설정은 삭제했다.

| 조건 | PASS | FAIL |
|---|---:|---:|
| Chromium | 71 | 0 |
| WebKit Desktop Safari | 71 | 0 |
| WebKit iPhone 15 에뮬레이션 | 71 | 0 |

- NOT RUN: 수동 UAT-S/A/T/R/C 전부, Firefox. 이 실행은 실제 Safari·실기기·청취의 대체가 아니다.

## Phase 4 P4-01 — 합성 허밍 fixture와 채점기 (2026-11-13, Claude Code)
정의는 [PHASE4_MASTER_PLAN](PHASE4_MASTER_PLAN.md) §5. 제품 코드 변경 없음.

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `transcription-score.test.ts` (10) | 완전 일치, 누락/추가, 옥타브·그 밖의 음높이 오류 분리, 시작 위치 허용 오차 경계(120/119), 일대일 대응, 길이 일치, 빈 입력, 입력 순서·불변, 잘못된 음표 거부, micro 평균 | PASS |
| `humming-fixture.test.ts` (10) | A4=440Hz, 주기 수·길이·빠르기·표본화율, 쉼표·앞뒤·음 사이 무음, 전체 어긋남·비브라토·끌어올림, seed 결정성, 잘못된 입력 거부, 40개 사례 전부 30초 이내·범위 내 | PASS |

- 전체: `npm run test` 54파일/861 PASS, typecheck·lint·architecture·build PASS.
- 이후 P4-02~04는 이 fixture와 채점기로 수치를 보고한다. 합성음 수치는 실제 허밍 품질을 보증하지 않는다.
- NOT RUN: 실제 허밍·마이크·Safari·실기기. E2E(UI 변경 없음).

### 결정 4 변경 — 녹음 상한 30초 → 8마디 (2026-11-13)
- `humming-fixture.test.ts`의 마지막 사례 검사를 "30초 이내"에서 "각 멜로디가 자기 박자 기준 8마디 이내"로 바꿨다(정책 변경에 따른 기대값 교체, 개수 그대로 10).
- 실행: 대상 파일 10/10 PASS, `npm run test` 54파일/861 PASS, typecheck·lint·architecture(69모듈/221의존성, 경계 62파일 위반 0)·build PASS.
- 현재 사례는 2–4마디뿐이라 이 검사는 상한 근처를 시험하지 않는다. 8마디·느린 템포 사례는 P4-02에서 추가한다.

## Phase 4 P4-02 — 음높이 추정 (2026-11-13, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `pitch-track.test.ts` (11) | 순수 사인 10센트 이내, 표본화율 16/22.05/44.1/48kHz 일치, G2–C6 배음 음성 기본음·옥타브 오류 없음, 무음·잡음(0.05/0.5)에서 유성 0, 고정 hop·중심 시각·쉼표 무성, 옥타브 튐 보정과 실제 도약 유지, 짧은 입력, 잘못된 입력 거부, 결정성·입력 불변, 합성 40사례 정확도 하한 | PASS |
| `humming-fixture.test.ts` (+1) | `downbeatSeconds` | PASS |

- 정확도 하한(구현 전 고정): 유성 검출 ≥ 0.95, 50센트 이내 ≥ 0.95, 옥타브 오류 0, 무음 오검출 0. 실측은 모두 1.000/0(TASKS §23).
- 분석 시간은 `npm run perf:pitch`로 따로 측정하며 통과 기준이 아니다. 수치는 TASKS §23.
- 전체: `npm run test` 55파일/873 PASS, typecheck·lint·architecture·build PASS.
- NOT RUN: 실제 허밍·마이크·브라우저 측정·저사양 기기. E2E(UI 변경 없음).

## Phase 4 P4-03 — 음 분할 (2026-11-13, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `note-segmentation.test.ts` (11) | 단일 음 음높이·경계, 음높이 변화 분리, 반복음 dip 분리(실제 신호·유성 유지 프레임), 쉼표 빈 구간, 끌어올림·비브라토·음정 어긋남(겹침 포함) 유지, 짧은 튐 병합·짧은 조각 제거, 레가토 미끄러짐·음 끝 떨어짐 병합과 짧은 안정음 유지, 빈 입력, 시간 역순·잘못된 옵션 거부·입력 불변, 합성 40사례 하한 | PASS |

- 하한(구현 전 고정): 같은 MIDI·시작 50ms 이내 precision·recall ≥ 0.95, 시작 오차 중앙값 ≤ 30ms, 끝 오차 중앙값 ≤ 50ms, 반복음 멜로디 개수 일치.
  실측: 370/370, 시작 8ms(최대 18), 끝 7ms(최대 24), 개수 불일치 0(TASKS §24).
- 미끄러짐 규칙을 끄면(최대 길이 0) 해당 단위 테스트와 fixture 테스트가 실패함을 확인했다.
- 전체: `npm run test` 56파일/884 PASS, typecheck·lint·architecture·build PASS.
- NOT RUN: 실제 허밍·마이크·브라우저. E2E(UI 변경 없음).

## Phase 4 P4-04 — 격자 맞춤과 후보 변환 (2026-11-13, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `transcription-quantize.test.ts` (13) | 조표 철자(음계음·C♭·E#·반음계 샵/플랫·범위 거부), 첫 박 기준 16분 격자 반올림, 최소 1격자·이동량, 첫 박 이전 버림·걸친 음 자름, 단선율 끊기·같은 시작 충돌, 빈 입력·잘못된 설정 거부, 음표·쉼표·ID·철자·provenance, 마디 경계 쉼표 분할, 빈 악보 PasteEvents 1회·검증·타이, 빈 payload, 합성 40사례 전체 흐름 하한 | PASS |

- 하한(구현 전 고정): note F1 ≥ 0.95, 옥타브 오류 0, 길이 일치 ≥ 0.9, 붙여넣기·검증 실패 0. 실측 F1 1.000, 길이 일치 370/370, 실패 0(TASKS §25).
- 전체: `npm run test` 57파일/897 PASS, typecheck·lint·architecture·build PASS.
- NOT RUN: 실제 허밍·마이크·브라우저. E2E(UI 변경 없음).

## Phase 4 P4-05 — 마이크 캡처 포트·adapter·유스케이스 (2026-11-13, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `microphone-capture.test.ts` (12) | 가짜 getUserMedia·AudioContext·worklet 노드로 녹음 수명, 상한 자동 정지, 레벨, 오류 코드 매핑, UNSUPPORTED, 설정 실패 해제, DEVICE_LOST, 취소, 반복 stop, 네트워크·저장소 미호출, 상한 검증, 처리기 코드 실행 | PASS |
| `transcription-usecase.test.ts` (5) | 8마디 초 계산과 거부, 합성 음계 후보, SILENT, NO_NOTES | PASS |

- 전체: `npm run test` 59파일/914 PASS, typecheck·lint·architecture·build PASS.
- 가짜 장치 검증은 실제 마이크·브라우저의 대체가 아니다. NOT RUN: 실제 브라우저 AudioWorklet, 권한 창, Safari, 실기기. E2E(UI 변경 없음).

## Phase 4 P4-06 — 녹음 UI (2026-11-13, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `microphone-capture.test.ts` (+4, 총 16) | 캡처 시계 위 클릭 예약 시각·강박·녹음 기준 첫 클릭 위치(latency 포함), 녹음 중 메트로놈 끔, 메트로놈 없음, 잘못된 메트로놈 거부, 처리기의 chunk 시작 프레임 | PASS |
| `transcription-usecase.test.ts` (+2) | `planRecording`(4/4·6/8), `recordingDownbeatSeconds` | PASS |
| `recording-progress.test.ts` (4) | 대기·카운트인·마디/박·상한 고정, m:ss 표기 | PASS |
| `tests/e2e/recording.spec.ts` (3, Chromium 가짜 마이크) | 동의 전 시작 불가, 카운트인 후 녹음 단계, 입력 레벨 > 0, 상한 표시, 8마디 자동 정지 후 분석 결과, 악보 불변·편집 계속; 정지→결과, 다시 녹음→취소→처음 상태; 권한 거부 안내·편집 계속 | PASS |

- 전체: `npm run test` 60파일/924 PASS, typecheck·lint·architecture·build PASS, **`npm run test:e2e` 74/74 PASS**.
- 가짜 마이크는 허밍이 아니다. NOT RUN: 실제 마이크·허밍·박 정렬·Safari·iPhone·Android(최종 수동 UAT).

## Phase 4 P4-07 — 후보 검토와 원자 확정 (2026-11-13, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `paste-new-measures.test.ts` (5) | ID 없으면 기존처럼 용량 거부, 필요한 만큼만 새 마디·ID·index, 맞으면 추가 없음, ID 부족·기존·중복 거부와 불변, 빈 대상 규칙 유지 | PASS |
| `transcription-commit.test.ts` (4) | 끝 이어쓰기 위치와 새 마디 수, 빈 악보 1마디, 커서 마디 시작, 커서 없음·빈 후보 거부 | PASS |
| `tests/e2e/recording.spec.ts` (+1, 총 4) | 440Hz 입력으로 후보·미리보기·위치 선택·확정·마디 추가·저장·Undo 1회 복원 | PASS |

- 전체: `npm run test` 62파일/933 PASS, typecheck·lint·architecture·build PASS, **`npm run test:e2e` 75/75 PASS**.
- NOT RUN: 실제 허밍·마이크·Safari·실기기(최종 UAT).

## Phase 4 P4-08 — 통합 인수 (2026-11-13, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/e2e/phase4-integration.spec.ts` (1) | 녹음→후보 순서→커서 마디 확정→피아노 편집→재생→Undo/Redo→새로고침·재열기→DB 구조 불변→JSON 무녹음 | PASS |
| 녹음 E2E 반복 | `recording` 4 + `phase4-integration` 1을 `--repeat-each=3` | 15/15 PASS |

- 전체: `npm run test` 62파일/933 PASS, typecheck·lint·architecture·build PASS, **`npm run test:e2e` 76/76 PASS**.
- 수동 절차: [MANUAL_UAT_CHECKLIST](MANUAL_UAT_CHECKLIST.md) §5A UAT-H. 상태 NOT RUN.

## Phase 5 P5-01~08 — 출력 (2026-11-13, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/unit/score-export.test.ts` (6) | 파일 이름 규칙 공유(JSON 백업과 동일), NFD→NFC·80자·빈 제목, writer에 독립 사본 전달(원본 불변), writer 오류 전달, 잘못된 Score는 writer 미호출 | PASS |
| `tests/unit/midi-export.test.ts` (18) | 헤더 바이트, 템포·박자·조표(음수 fifths)·제목 meta, 전체 길이(gate 없음), 타이 합침(300개 체인 포함), 11개 Part 채널(10번 제외)·program 0, 같은 음 연속, 기보 불가 tick, velocity 0→1, 트랙 끝=마지막 마디 끝, 빈/쉼표만 악보, fixture 6종 독립 파서 왕복 | PASS |
| `tests/unit/musicxml-export.test.ts` (19) | 공식 4.0 XSD 검증(`/usr/bin/xmllint --nonet`, 로컬 카탈로그), 제목·Part 이름 특수문자·제어문자, 조표·박자·음자리표·템포, 철자(♯·♭·𝄫), type/dot, 쉼표, 한 이벤트 조각 타이, `Part.ties` 마디 넘김, `<forward>` 빈 구간, 다중 Part, 기보 불가 거부(마디 번호), fixture 6종 되읽기(마디 수·철자·마디별 길이 합) | PASS |
| `tests/unit/print-rows.test.ts` (4) | 인쇄 줄 viewBox: 공통 폭, 기본 줄 영역, 덧줄·라벨 확장, 좌우 확장 | PASS |
| `tests/e2e/export.spec.ts` (4) | 편집기 MIDI·MusicXML 다운로드 이름·내용·XSD, 저장 행(revision 포함) 불변·Undo 정상 / 저장 후 새 탭 인쇄 화면 → `page.pdf()` A4 1쪽, 제목·머리글·페이지 번호, 도구 막대 비인쇄 / 64마디 3쪽·줄 `break-inside: avoid` / 라벨 반영, 기보 불가·없는 악보 오류, MIDI는 기보 불가도 출력 | PASS, `--repeat-each=3` 12/12 |
| `tests/e2e/phase5-integration.spec.ts` (1) | 피아노 입력→반음 편집→D장조 조옮김→연습 속도 50%·음이름 라벨→MIDI(원래 템포 120·조표 2)·MusicXML(XSD·철자·가사 없음)·PDF(D 장조·라벨 D4 E4 G4 A4)→저장 불변→Undo | PASS, `--repeat-each=3` 3/3 |

- 전체: `npm run test` 66파일/980 PASS(통합 E2E 추가 전 측정), typecheck·lint PASS, architecture 91 modules/295 deps 위반 0·boundaries 84파일 위반 0, build PASS(`/print/[scoreId]` 동적 경로), **`npm run test:e2e` 80/80 PASS**(통합 E2E 추가 전). 통합 E2E 추가 후 최종 수치는 TASKS §31.
- 시각 확인: 64마디 PDF를 이미지로 바꿔 3쪽 모두 줄이 페이지 사이에서 잘리지 않음을 눈으로 확인했다(Chromium).
- 독립 도구: MIDI는 이 Mac에 외부 파서(mido·MuseScore·GarageBand)가 없어 테스트용 독립 파서만 썼다. 외부 프로그램 열기는 UAT-X.
- 수동 절차: [MANUAL_UAT_CHECKLIST](MANUAL_UAT_CHECKLIST.md) §5B UAT-X. 상태 NOT RUN.

## Phase 6 P6-01 — 커서부터 재생·구간 삭제·실시간 음높이 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/unit/playback.test.ts` (+6) | `fromTick` 시작 위치·남은 길이·이후 음 간격, 반복 구간 안/밖, 잘못된 시작 위치 4종은 오디오 생성 전 거부 | PASS |
| `tests/unit/delete-range.test.ts` (3) | Cut과 같은 Command·클립보드 없음, 1회 Undo/Redo·빈 자리 유지, 빈 구간·타이 체인 절단 거부 | PASS |
| `tests/unit/live-pitch.test.ts` (3) | 440/261.63 Hz ±3센트, +20센트 표시, 44.1 kHz 110 Hz, 무음·잡음·너무 짧은 창은 null | PASS |
| `tests/unit/microphone-capture.test.ts` (+1) | `recent()`가 여러 chunk에 걸친 꼬리를 사본으로 주고, 녹음 결과는 그대로, 종료 후 빈 배열 | PASS |
| `tests/e2e/prd-gaps.spec.ts` (3) | 커서부터 재생(비활성→3마디부터·악보 불변·마지막 음 뒤 안내), 구간 삭제(클립보드 유지·Undo), 녹음 중 A4 표시·취소 후 악보 불변 | PASS, `--repeat-each=3` 9/9 |

- 테스트 작성 중 바로잡은 것: 재생 시작 지연을 0.1초로 잘못 적음(실제 0.2초, 기존 테스트와 동일), 표시 음높이 기대값을 정확히 0센트로 둔 것(±3센트 표시 정밀도로 정함).
- 전체: `npm run test` 68파일/993 PASS, typecheck·lint PASS, architecture 92 modules/298 deps·boundaries 85파일 위반 0, **`npm run test:e2e` 84/84 PASS**(build 포함).
- 실제 목소리의 실시간 표시 안정성은 수동 UAT(UAT-H)에서만 확인된다.

## Phase 6 P6-02 — 홈·시작 흐름 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/e2e/home.spec.ts` (4) | 첫 방문(시작 버튼·빈 최근 목록·로컬 저장 안내·고정 데모 링크와 "Phase 1" 문구 없음), 피아노로 시작(더블클릭에도 악보 1개·건반이 화면 안), 허밍으로 시작(녹음 패널이 화면 안·동의 체크 포커스·자동 녹음 없음), 최근 3개(최신순·열기·악보함 링크) | PASS |

- 화면 확인: 1280×800·375×812 스크린샷 육안 확인(가로 스크롤 없음, 한글 단어 단위 줄바꿈).

## Phase 6 P6-03 — 모바일 편집기 탭 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/e2e/mobile-editor.spec.ts` (2) | 390×844 터치: 악보가 첫 화면·탭 막대 위, 탭 4개, 입력 탭에서 건반·녹음, 재생 중 탭 전환 후에도 재생·50% 유지, 악보 음표 터치 → 편집 탭 자동 전환·선택 편집, 라벨, 파일 탭 MIDI, 모든 탭 가로 넘침 없음, Undo 상시 / 데스크톱 1280에는 탭 없음·모든 영역 표시 | PASS, `--repeat-each=3` |
| 기존 모바일 터치 E2E 6개 | `ab-loop`, `copy-paste`, `cut`, `edit-cursor`, `practice-rate`, `range-selection`의 모바일 테스트에 **탭 누르기 단계만 추가**(기대값·검증 동작 변경 없음). 탭 구조로 숨겨진 컨트롤을 실제 사용자처럼 탭을 눌러 연다 | PASS |

- 전체: `npm run test` 68파일/993 PASS, typecheck·lint PASS, architecture 위반 0, **`npm run test:e2e` 90/90 PASS**.
- 화면 확인: iPhone 13 크기 4개 탭·1280 데스크톱 스크린샷 육안 확인. 데스크톱 배치는 이전과 같다.
- 알려진 제한(P2): 휴대폰에서 악보는 한 줄 4마디 폭(900px)이라 상자 안 가로 스크롤로 약 1.5마디씩 보인다. 줄 위아래 여백도 크다.
  화면 폭에 맞춘 축소는 음표가 너무 작아져 이번에 하지 않았다. 실기기 UAT에서 읽기 불편 정도를 기록한 뒤 결정한다.

## Phase 6 P6-04 — 접근성 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/e2e/a11y.spec.ts` (3) | axe(`@axe-core/playwright` 4.14.0, 개발 의존성) WCAG 2.0/2.1/2.2 A·AA 태그로 홈·악보함·편집기·조옮김 미리보기·인쇄 화면·모바일 탭 4개 — **모든 영향도 위반 0건** | PASS |
| `tests/e2e/keyboard-journey.spec.ts` (1) | 실제 Tab 키 이동만으로 홈 시작 → 컴퓨터 키보드 입력 → 목록 선택·반음 올리기 → Undo/Redo → 연습 속도(←)·A–B(Space)·Play/Stop(Enter) → 커서·구간 복사·붙여넣기 → 저장 → MIDI 출력, 포커스 표시 확인 | PASS |

- 처음 측정에서 나온 위반과 수정: 검은 건반 16px → 24px(흰 건반 26 → 34px, WCAG 2.5.8 `target-size`, 편집기 36곳), 휴대폰에서 가로 스크롤되는 악보 영역을 포커스 가능 영역으로(`scrollable-region-focusable`).
- 한계: 헤드리스 macOS Chromium은 기본 `<select>` 목록 창에 키를 전달하지 않아, 그 한 단계만 `selectOption`으로 값을 바꾼다(포커스 도달은 실제 Tab). 수동 UAT-K K-02.
- `npm audit` moderate 8건은 설치 전과 동일한 개발 도구(eslint 계열 `minimatch`) 문제로 axe와 무관하다. P6-06 라이선스·의존성 점검에서 다시 본다.
- 전체: `npm run test` 68파일/993 PASS, lint PASS, **`npm run test:e2e` 94/94 PASS**.
- 문서: [KEYBOARD_AND_ACCESSIBILITY](KEYBOARD_AND_ACCESSIBILITY.md), 수동 [MANUAL_UAT_CHECKLIST](MANUAL_UAT_CHECKLIST.md) §5C UAT-K(NOT RUN).

## Phase 6 P6-05 — 오류·복구 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/unit/storage-availability.test.ts` (3) | 목록이 되면 사용 가능, 저장소 자체 실패만 불가, 대체 저장소는 모든 읽기·쓰기 거부 | PASS |
| `tests/e2e/recovery.spec.ts` (5) | IndexedDB 없음: 홈 안내·"저장 없이 편집기 열기" → 메모리 편집, "저장 실패"·"저장됨" 없음, PDF 비활성, JSON 백업·MIDI 정상 / 손상 기록은 기존처럼 열기 차단(메모리 모드로 가지 않음) / 없는 주소 404 화면 / 화면 오류(렌더 중 예외 모의) 후 오류 화면에서 편집 중 악보 JSON 백업 / 저장 공간 보호 요청 | PASS, `--repeat-each=3` 15/15 |

- 회귀 1건 수정: 악보함 안내를 처음에 `role="status"`로 넣어 기존 `editor.spec`의 상태 메시지 찾기가 두 개를 찾았다. 안내를 `aria-live`로 바꿔 해결(기존 테스트 무변경).
- 전체: `npm run test` 69파일/996 PASS, typecheck·lint·architecture PASS, **`npm run test:e2e` 99/99 PASS**.
- 미검증: 실제 Safari 사생활 보호 모드·iPhone 저장 공간 보호 동작(수동 UAT).

## Phase 6 P6-07 — 보안 헤더 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/e2e/security-headers.spec.ts` (2) | 홈·악보함·편집기·인쇄·404 응답의 CSP·권한 정책·nosniff·referrer·X-Frame-Options, 운영 빌드에 `unsafe-eval`·외부 URL 없음 / 입력·라벨(글꼴)·재생·녹음(AudioWorklet)·MusicXML·저장·인쇄 전 과정 `securitypolicyviolation` 0건 | PASS |

- 검사의 유효성 확인: 정책에서 `blob:`을 일부러 빼면 녹음이 시작되지 않아 위반 검사 테스트가 실패했다(확인 후 원복).
- 개발 서버(`npm run dev`) 편집기 로드·입력 콘솔 오류 0건.
- 전체: **`npm run test:e2e` 101/101 PASS**(운영 빌드, CSP 적용 상태). Safari·iPhone에서의 CSP 동작은 수동 UAT.

## Phase 6 P6-06(일부) — 오픈소스 라이선스 화면 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/unit/licenses.test.ts` (2) | `package.json` 런타임 의존성이 모두 목록에 있고, 표시 버전이 설치 버전과 같다(의존성 변경 시 실패) | PASS |
| `home.spec`·`a11y.spec`·`security-headers.spec` 추가 확인 | 홈 바닥글 링크 → `/licenses`, 14개 구성 요소 표, OFL 전문 / axe 위반 0건 / 보안 헤더 | PASS |

- 조사: 브라우저로 가는 패키지(Next·React·scheduler·styled-jsx·@swc/helpers·Tone.js·standardized-audio-context·automation-events·@babel/runtime·tslib·VexFlow)와
  VexFlow 5.0.0 기본 빌드에 내장된 글꼴 5종(Bravura·Academico·Petaluma·Petaluma Script = SIL OFL 1.1, Steinberg / Gonville = Simon Tatham, 사용 제한 없음).
  글꼴 라이선스는 `@vexflow-fonts/*` npm 패키지의 LICENSE 파일에서 확인(VexFlow 내장본과 같은 글꼴로 판단, 내장본 자체의 메타데이터는 미확인).
- 전문(MIT·Apache-2.0·0BSD·OFL·Gonville)은 원본 파일에서 그대로 생성(`src/app/licenses/texts.ts`). 법률 검토는 아니다.
- 전체: `npm run test` 70파일/998 PASS, **E2E 101/101 PASS**.

## Phase 6 P6-08 — 실제 허밍 평가 도구 (2026-11-14, Claude Code)

- 도구 자체 검증(`tests/unit/humming-eval.test.ts`, 21개): WAV 16/24/32-bit·float·스테레오 평균·알 수 없는 청크 건너뛰기·비WAV/8-bit 거부, 정답 JSON 검증(템포·박자·음·downbeat·octaveShift), 합성 허밍 WAV F1 = 1(downbeat 지정·first-note 정렬·첫 음이 tick 0 뒤), 틀린 정답 TP 0, 무음 테이크는 정답 전체 FN, 짝 없는 파일 오류 행, 판정 PASS/FAIL/INSUFFICIENT 경계, 템플릿 20개(기존 파일 보존).
- CLI 실행: 합성 22테이크 → 보고서 생성, PASS(F1 1.000). 저장소 안 폴더(`tests`) 거부.
- 합성 신호 점수는 실제 허밍 품질을 말하지 않는다. 실제 결과(C-09, 결정 9): **NOT RUN**. 절차: `docs/HUMMING_EVAL.md`.

## Phase 6 P6-09(일부) — 제품 이름·파비콘 (2026-11-14, Claude Code)

- E2E `home.spec.ts`: 문서 제목 "허밍버드 — 흥얼거린 멜로디를 악보로", 홈 상단 표기, `link[rel=icon]` SVG 응답, `og:site_name`, 라이선스 화면 제목 "오픈소스 라이선스 · 허밍버드".
- 단위 `musicxml-export.test.ts`: `<software>허밍버드</software>`.
- 미확인: 실제 공유 미리보기(카카오톡·슬랙 등)와 iPhone 홈 화면 아이콘 — 배포 후 UAT.

## Phase 6 P6-09 공개 주소 E2E (2026-11-14, Claude Code)

대상 `https://00musiccode.vercel.app`(코드 `0a2fcfd`), 전체 E2E 101개 × 3환경. iPhone 구간은 실패마다 60초 대기라 55/101에서 중단했다.

| 환경 | 실행 | 실패 | 분류 |
|---|---|---|---|
| Chromium | 101 | 0 | — |
| WebKit Desktop Safari | 101 | 12 | 전부 테스트 환경: 한글 파일 이름 NFD 4(테스트를 NFC 비교로 보정), `page.pdf` Chromium 전용 3, 가짜 마이크 Chromium 전용 5(녹음·CSP 녹음 단계) |
| WebKit iPhone 15 에뮬레이션 | 55(중단) | 37 | 대부분 데스크톱 전제 테스트가 휴대폰 탭에 숨은 컨트롤을 찾지 못함(제목 입력·조옮김·Play 등), 위 환경 제약 동일, 데스크톱 전용 테스트 1. **실제 결함 1**: 건반이 A0부터 보여 가온 도가 화면 밖(`home.spec` "피아노로 시작") → 수정·E2E 추가 |

- 이것은 실제 Safari·실기기 PASS가 아니다. 휴대폰 동작은 `mobile-editor.spec.ts`(Chromium 모바일 에뮬레이션)와 UAT-B/UAT-T로 확인한다.
- 데스크톱 전제 테스트를 휴대폰 폭에서 돌리도록 고치는 일은 하지 않았다(탭 조작을 넣으면 테스트 의미가 바뀐다). WebKit 정식 대상화는 P6-10 이후 판단.
- 재실행(배포 `40c2db3`, Chromium + WebKit Desktop Safari, 204개): **Chromium 102/102 PASS**, WebKit 93/102. WebKit 실패 9건 전부 환경 제약: `page.pdf` Chromium 전용 3(export 2, phase5 통합 1), 가짜 마이크 Chromium 전용 6(recording 3, phase4 통합, 실시간 음높이, CSP 녹음 단계). 파일 이름 NFC 보정 4건은 PASS로 바뀜. 실제 Safari·실기기 PASS가 아니다.

## Phase 7 A-2~A-4·A-6 — 시작 흐름과 편집기 작업 모드 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/unit/score-setup.test.ts` (9) | 기본값 4/4·90·C장조·"새 악보", 값 읽기, 제목·박자·템포·조성 거부, 악기는 피아노만 선택 가능 | PASS |
| `tests/unit/score-library.test.ts` (+2) | `createNewScore` 설정값 저장, 잘못된 값은 쓰기 0회 | PASS |
| `tests/unit/transcribed-score.test.ts` (2) | 설정·채보를 1마디부터 넣고 마디 확장·검증 통과, 1회 저장, 빈 후보 거부 | PASS |
| `tests/e2e/record-flow.spec.ts` (3) | 설정→마이크→녹음→확인→악보 만들기(연속 클릭 1개), 설정·A4 채보 저장, 오디오 비저장 / 기본값으로 시작·취소·다시 녹음·중간 이탈 무저장 / 권한 거부 안내 | PASS |
| `tests/e2e/home.spec.ts` | `/new` 기본값·검증·설정 저장·입력 모드 건반, 이탈 무저장, 옛 `?start=hum` | PASS |
| `tests/e2e/mobile-editor.spec.ts` | 휴대폰 아래 고정 모드 막대·상태 보존 / 데스크톱 4모드·화살표 키·모드 무저장 | PASS |
| 기존 E2E 26파일 | 조작에 모드 전환(`openMode`)·제목 변경(`renameScore`)만 추가, 기대값 변경 없음 | PASS |

- 전체: unit 73파일/1033, **E2E 107/107 PASS**, axe 0건. 실제 마이크·Safari·실기기 미검증.

## Phase 7 A-5 — 편집기 "허밍 추가" 단계 흐름 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/e2e/recording.spec.ts` 새 1 | 접힌 패널 → "허밍 추가" → 단계 목록 "1 설정 ✓"·②에 aria-current, 제목 포커스, 악보 템포·박자 표시·입력란 없음, 동의 전 녹음 시작 비활성, 닫기 후 악보 불변 | PASS |
| `recording.spec.ts` 기존 4 | 조작에 "허밍 추가" 열기 추가. 취소 → ② 마이크(안내 없음, 다시 녹음 가능) → 닫기 → 처음 상태로 기대값 변경 | PASS |
| `phase4-integration`, `prd-gaps`, `security-headers` | "허밍 추가" 열기 단계만 추가. prd-gaps 취소 후 상태 `idle` → `mic` | PASS |
| `home.spec.ts` 옛 `?start=hum` | 입력 모드, 패널 화면 안, 동의 체크 포커스, `data-state="mic"`, 녹음 표시 없음 | PASS |
| `record-flow.spec.ts`, `a11y.spec.ts` | 공통 모듈로 바꾼 `/record` 회귀, axe 0건 | PASS |

- 전체: unit 73파일/1033, **E2E 108/108 PASS**. 실제 마이크·Safari·실기기 미검증.

## Phase 7 B-2 — 악기 정보·schemaVersion 3 (2026-11-14, Claude Code)

| 대상 | 확인 내용 | 결과 |
|---|---|---|
| `tests/unit/instrument.test.ts` (9) | 새 악보 v3·피아노, v2 → v3 이동(붙임줄 포함 나머지 동일), v1 이동, 악기별 v3 왕복(이동 없음), 모르는 악기·숫자 악기 거부, 필드 없음 = 피아노, `SetInstrument`·`SetClef` 음 불변·오류 코드, 프로필(피아노 확정, 국악기 값 없음) | PASS |
| `tests/unit/score-backup.test.ts` +1 | 악기·음자리표 Command 각 Undo 1회, JSON 백업 → 가져오기 왕복 | PASS |
| `tests/integration/score-open-preservation.test.ts` +1 | 저장된 v2(악기 없음)를 쓰기 없이 열고 피아노로 보이며 원본 그대로, 편집 후 v3 저장 | PASS |
| `tests/e2e/score-open-preservation.spec.ts` | 정상 v1·v2·v3 직접 열기: 원본 보존, 편집 저장은 v3·피아노 | PASS |
| 기존 테스트 | `schemaVersion` 기대값 2 → 3만 변경(결정 6) | PASS |

- 전체: unit 74파일/1044, **E2E 109/109 PASS**.

## 공개 주소 E2E — 739f81c (2026-11-14, Claude Code)

대상 `https://00musiccode.vercel.app`(코드 `739f81c`), 전체 E2E 109개 × 2환경, 218개 중 206 PASS.

| 환경 | 실행 | 실패 | 분류 |
|---|---|---|---|
| Chromium | 109 | 0 | — |
| WebKit Desktop Safari | 109 | 12 | 가짜 마이크 Chromium 전용 8(recording 3, record-flow 2, phase4 통합, 실시간 음높이, CSP 녹음 단계), `page.pdf` Chromium 전용 3(export 2, phase5 통합), WebKit 기본 Tab 순서 1 |

- 지난 실행(`40c2db3`, WebKit 9건)보다 3건 늘었다. record-flow 2건은 A-3 `/record` 흐름 테스트가 새로 생겨 가짜 마이크 제약에 걸린 것이다.
- `keyboard-journey`는 홈에서 Tab으로 "피아노로 시작" 링크에 닿지 못해 실패했다. WebKit·Safari는 설정("Tab 키로 모든 컨트롤 이동")을 켜지 않으면 Tab이 링크를 건너뛰고 Option+Tab으로 이동한다. 같은 흐름이 Chromium에서는 PASS다. 제품 결함으로 보지 않았지만 실제 Safari 키보드 사용(Option+Tab)은 UAT에서 확인해야 한다.
- 실제 Safari·실기기·실제 마이크 PASS가 아니다.

## 휴대폰 다듬기 모드 시안 B (2026-11-15, Claude Code)

- `mobile-editor.spec` "다듬기(P2 시안 B)": 닫힌 줄 3개와 요약, 닫힌 도구는 숨김, 전체 높이 < 844×1.4, 줄 열고 닫기, 음 선택 시 편집이 `position: fixed`로 모드 막대 바로 위(±1px)에 붙고 악보가 그 위에 보임, ‹ › 이동과 순번, 반음 편집 저장, 닫기, Undo로 원래 악보.
- 데스크톱 4모드 테스트: `.refine-toggle` 숨김, 구간·악보 설정 도구가 바로 보임.
- 휴대폰 터치 테스트 6개는 `openRefineSection`(editor-modes.ts)으로 줄을 연 뒤 기존 확인을 그대로 수행한다.
- 결과: E2E 110/110(Chromium). 실제 휴대폰·Safari 미검증.

## UAT 결함 수정 — 끝 입력 시 마디 자동 추가 (2026-11-15, Claude Code)

- 단위 `append-auto-measure.test.ts` 5개, E2E `auto-measure.spec.ts` 1개. 기존 `append-note.test.ts`의 "가득 찬 악보 거부"(마디 ID 생성기 없을 때)와 `edit-cursor.spec`의 커서 범위 밖 안내는 기대값 그대로 유지.

## 25현 큰보표·악보 글꼴 대기 (2026-11-15, Claude Code)

- 단위: `grand-staff.test.ts`(악기별 큰보표 여부, C4 기준 위·아래, 쉼표 규칙, 붙임줄 같은 보표), `grand-staff-rendering.test.ts`(한 voice·음표별 보표, 보표 간격, 시작 x 일치, 괄호·마디선 연결, 피아노·12현 한 줄, 행 높이), `musicxml-export.test.ts`(staves·clef 번호·staff, XSD).
- E2E `grand-staff.spec.ts` 4개. 마지막 테스트는 피아노와 25현 모두 첫 로드에서 기둥과 머리 간격 < 3px(글꼴 대기 회귀 방지).
- 결과: unit 1064, E2E 115/115(Chromium).

## 악기에 맞추기 B-3 (2026-11-15, Claude Code)

- 단위 `instrument-fit.test.ts`: 선택 가능 악기(확인된 것만), 범위 밖 수(붙임줄 한 번), 악기 음역 → 기존 추천기의 full/partial 일치·원본 불변, 음자리표 제안(중앙값·큰보표·빈 악보), 미확인 악기는 음역 없음.
- E2E `instrument-fit.spec.ts` 2개: 악기 선택·저장·음 불변, 추천 미리보기 목표 43–74, 확정과 Undo 단위, 음자리표 제안 적용·Undo. 결과 unit 1069, E2E 117/117(Chromium).

## 조율 추천·누름 표시 B-4 (2026-11-15, Claude Code)

- 단위 `tuning.test.ts` 6, E2E `tuning-press.spec.ts` 2. 누름 표시는 저장 행(revision 포함)이 바뀌지 않고 Undo로 사라지지 않음을 확인. `grand-staff.spec.ts` 기둥 검사는 음표 머리 글리프만 잰다(Annotation이 notehead 그룹 안에 그려지기 때문). 결과 unit 1075, E2E 119/119(Chromium).

## 출력의 악기 이름 B-5 (2026-11-15, Claude Code)

- 단위 `musicxml-export.test.ts` +3과 part-name 기대값 1건 변경(결정 9 출력 변화). E2E 인쇄 머리글 `print-instrument`. unit 1078, E2E 119/119.

## 시작 흐름의 악기 B-6 (2026-11-15, Claude Code)

- 단위: `score-setup.test.ts`(악기 읽기·거부·목록), `score-library.test.ts`·`transcribed-score.test.ts`(새 악보에 악기). E2E `home.spec.ts`(25현으로 만들기), `record-flow.spec.ts`(12현 산조, ④ 음역 문구). ④의 범위 밖 문구는 E2E 미확인. unit 1082, E2E 119/119.

## 향피리 → 산조대금 (2026-11-15, Claude Code)

- 단위: 산조대금 값·경계(B3 밖, C4·F6 안, F#6 밖), 목록에서 향피리 제외, 향피리 JSON 왕복 유지. E2E: 산조대금 선택 가능, 향피리 옛 악보 열기와 다른 악기로 변경. unit 1083, E2E 120/120.

## 로컬 WebKit 전체 E2E — `13f5c81` 직전 코드 (2026-11-16, Claude Code)

| 환경 | PASS | FAIL | 분류 |
|---|---|---|---|
| WebKit Desktop Safari(로컬 운영 빌드, 임시 설정은 실행 후 삭제) | 108 | 12 | 가짜 마이크 Chromium 전용 8(recording 3, record-flow 2, phase4 통합, 실시간 음높이, CSP 녹음 단계 — 모두 마이크 단계에서 멈춤), `page.pdf` Chromium 전용 3(export 2, phase5 통합), WebKit 기본 Tab 순서 1(keyboard-journey) |

- 실패 12건은 `739f81c`(TASKS §47)와 같은 항목·같은 원인이다. Phase 7 B-3~B-6·산조대금 변경으로 새로 생긴 WebKit 실패는 없다(악기에 맞추기·조율·누름·큰보표·시작 흐름 테스트 모두 PASS).
- 실제 Safari·iPhone·Android, 실제 마이크·청취는 이 실행으로 확인되지 않는다(UAT-S·T·H·A).

## 악보 올리기 Phase 8 1·2단계 (2026-11-16, Claude Code)

- 단위: `.mxl` 읽기(저장·deflate, 비zip·zip64·암호·크기 거절), MusicXML 읽기(제목·템포·박자·조, backup·화음, divisions 변경, 셋잇단·꾸밈음·큐·붙임줄, 못갖춘마디·변화·무시 표시, timewise·비MusicXML·파트 없음 거절, UTF-8/UTF-16/기타 인코딩), 선율 추출(그대로 통과, 위 단·화음 최고음, 겹치는 두 성부, 겹치지 않는 두 단 합침, 셋잇단 반올림, 못갖춘마디·변화 보고, 템포 자르기, 지원 밖 조·박자·빈 파트, 파트 선택, 제목), 파일 읽기 오류 문구, 25현 B♭장조 짓기, 낮은 선율 낮은음자리표, 25현 내보내기→읽기 왕복, 저장 한 번·실패 시 0, 바뀐 점 문장(모든 코드).
- 최종 리뷰 뒤 추가: 밀린 아래 성부와 다음 선율 음, `implicit` 없는 못갖춘마디, 32분음표 유지(단위), 파트 선택 유지(E2E).
- E2E `import-flow.spec.ts` 6항목(위 TASKS §61). unit 1124, E2E 126/126(Chromium).
- 테스트 파일: `tests/fixtures/musicxml-import/`(직접 쓴 짧은 곡 4개, 저작권 없음), XML 파서는 단위 테스트 전용 `tests/fixtures/xml-lite.ts`(앱은 브라우저 DOMParser).
- 미검증: WebKit/Safari·실기기 실행, 외부 악보 프로그램이 만든 실제 파일(UAT-U).

## 악보 올리기 MIDI Phase 8 3단계 (2026-11-16, Claude Code)

- 단위: `midi-reader.test.ts`(12: 앱 MIDI 왕복, running status·velocity 0, 같은 음 겹침 짝짓기, 형식 0 채널별 파트·드럼, 조표 철자·없음, 트랙 이름·제목·마디, 형식 2·SMPTE·잘림·비MIDI 문구, 트랙 끝 없음, 템포 기본 120, 14만 음, 마디 상한, 1/4 못갖춘마디), `melody-extract.test.ts`(+6: 연주 기록 전체 맞춤, 악보 MIDI 그대로, 드럼·조표 보고, 소수 템포, 짧은 연주 음 최소 16분, 셋잇단), `score-import.test.ts`(+2: MIDI 판별·오류 문구), `import-notices.test.ts`(+1).
- E2E `import-flow.spec.ts` +1: MIDI → 25현, 드럼 제외, 템포·조 저장. 전체 127/127 PASS(재실행). 첫 실행 108/127의 실패 19건은 오디오 시계 정지(환경)로, 재실행에서 모두 통과 — TASKS §62.

## 이조악기 악보 Phase 8 4단계 (2026-11-20, Claude Code)

- 단위 `written-pitch.test.ts`(19: 10개 악기 기보음·기보 조, 이조 정보, 이명동음 조(B장조 → D♭장조), 단조, 저장본 불변·피아노 같은 객체, 철자 불가 파트, 한 음자리표, 테너·바리톤 높은음자리표, 음역 출처값, 화면 요약), `transposed-musicxml.test.ts`(9: 트럼펫 `<transpose>`·기보 조·기보음, 테너·바리톤 octave-change, C악기·피아노 출력 불변, 철자 불가 파트 실제 소리, MIDI 실제 소리, 외부 트럼펫·테너 파일 실제 소리로 읽기·보고, 왕복), `import-notices.test.ts` +1. 기존 악기 목록 테스트는 새 목록으로 갱신, "알 수 없는 악기" 예시는 `violin`이 실제 악기가 되어 `tuba`로 바꿈.
- E2E `transposing-instruments.spec.ts`(2): 피아노 MusicXML → B♭ 트럼펫(③ 기보 조 문구, 편집기 기보음·`data-pitch`, 토글은 저장 안 됨·새로고침 후 꺼짐, 건반 MIDI 60 저장, MusicXML `<transpose>`·fifths 3·첫 음 A, 인쇄 악기 줄·A장조), 트럼펫 MusicXML 올리기 → 실제 소리·보고. 그림을 일부러 실제 소리로 되돌리면 첫 E2E가 실패함을 확인.
- 미검증: 실제 연주자가 출력 악보로 연주(UAT U-05), Safari·실기기.

## 사진·PDF 악보 인식 Phase 8 5단계 (2026-12-06, Claude Code)

- 서버 pytest `omr/tests/test_service.py`(6): 형식 아님 `BAD_TYPE`, 40 MP 초과 `TOO_MANY_PIXELS`, 직접 그린 공개 곡 `twinkle.png`(VexFlow로 생성, `make_twinkle.mjs`) → 음 42개·첫 음 C4·fifths 0, 성공·실패 뒤 임시 폴더 `omr-*` 남지 않음, PDF 쪽 수·없는 쪽·11쪽·4 MB 초과, 핸들러 오류 코드·상태.
- 단위 `import-pages.test.ts`(7: 두 쪽 잇기·번호·tick, 빈 마디 지우기, 같은/다른 조, 없는 파트, 제목·템포, ignored 합산, `EMPTY_MEASURES_REMOVED` 보고), `omr-client.test.ts`(9: fitWithin, 성공·서버 문구·429·413·504·연결 실패·abort·PDF 쿼리), `photo-import.test.ts`(5: 실패 쪽 유지·진행, 동시 1개, 중단 시 남은 쪽 안 보냄, 음 없는 쪽, 읽을 수 없는 결과), `import-notices.test.ts` +1, `licenses.test.ts` +1(서버 패키지 버전·라이선스·소스).
- E2E `photo-import.spec.ts`(9, 서버는 `page.route`로 흉내): 사진 2장 순서 바꾸기 → 동의 전 요청 0 → 진행 → 원본·미리보기·안내·빈 마디 보고·제목 기본값 → 만들기(동의·확인 화면 axe 위반 0), 동의 취소, 쪽 실패 → 빼고 계속, 다시 시도, 11장 거절, 4 MB 초과 PDF, PDF는 동의 뒤 쪽 수·쪽마다, 429 문구, 인식 중 취소. `import-flow.spec.ts`의 "준비 중" 기대는 새 입구로 바꿈(기능이 생김).
- 정확도: 사용자 실제 사진은 저작권 때문에 저장소에 넣지 않는다. 4쪽 「출강」 homr 결과를 잇는 것이 158마디(28+28+57+45)·선율 추출 통과임을 로컬에서만 확인.
- 미검증: 실제 Vercel 배포에서 인식(모델 포함 여부·콜드 스타트·비용), 실제 사진 UAT(U-06), Safari·실기기 카메라 선택.

## 악보 화면 배치·사진 마디 보정 (2026-12-08, Claude Code)

- 단위 `staff-layout.test.ts`(8: 꼬리 묶음 4/4·12/8·끊는 자리·마디 시작 기준, 줄 나누기 4마디·음 많은 마디·폭 맞춤·한 줄보다 넓은 마디), `import-pages.test.ts` +9(추측한 박자 3, 마디 길이 보정 6).
- 기존 렌더 테스트의 VexFlow 대역에 `Beam`, React 대역에 `useState`를 더함(기대값은 그대로).
- E2E `photo-import.spec.ts` +2: 음이 많은 12/8 악보가 1280px·700px에서 옆으로 넘치지 않고, 꼬리 18묶음, 이웃 음표 머리 간격 12px 초과.
- 사용자 사진 3장(자바자이브, 15·16쪽)은 저장소에 넣지 않고 로컬에서 원본과 눈으로 비교.
- E2E `photo-import.spec.ts` +1: 25현 가야금 ③ 미리보기(원래 조·E·Db)와 편집기(누름 표시, 음이름)에서 모든 음표 머리가 자기 마디 줄 안에 있다. 고치기 전 코드에서 실패함을 확인.

## 원본과 똑같이 (2026-12-08, Claude Code)

- 단위·통합 1237개, E2E 142개(프로덕션 빌드, Chromium) 통과. typecheck·lint·check:architecture·build 통과.
- 새 테스트: `as-written.test.ts`(데이터·명령·이동), `as-written-import.test.ts`(가져오기·MusicXML 왕복·XSD), `staff-layout.test.ts`(원본 줄), `staff-row-reuse.test.ts`(꾸밈음·이음줄 그리기), E2E "원본의 줄 배치·꾸밈음·이음줄·쉼표·한 단…".
- 바뀐 기대: `melody-extract.test.ts`의 "꾸밈음을 버린다"는 "본음에 남는다"로 바꿨다(ADR-012). 버전 번호 기대는 3 → 4.
- E2E로 찾아 고친 것: 꾸밈음이 있는 음의 투명한 클릭 영역이 악보를 덮어 다른 음을 고를 수 없던 문제.
- 실제 악보 비교(눈으로, 저장소에 없는 사용자 샘플): 가야금 독주 16쪽은 2마디씩 7줄·한 단·꾸밈음·붙임줄이 원본과 같다. 15쪽도 2마디씩 5줄.
- 미검증: Safari, 휴대폰 실기기, 실제 청취(꾸밈음 소리), 종이 인쇄.

## 사진 악보 2차 수정 (2026-12-09, Claude Code)

- 단위 1241개, E2E 143개(프로덕션 빌드) 통과. 새 테스트: `note-marks.test.ts`(저장·명령·붙여넣기·MusicXML·XSD), `staff-row-reuse.test.ts`(기호 그리기), E2E "원본의 줄 배치…"에 기호·지우기·"악보 전체 보기" 추가.
- 실제 엔진으로 16·15쪽 두 장을 올려 편집기에서 12줄이 모두 나오는 것을 화면으로 확인했다. 미검증: Safari, 휴대폰 실기기.

## 가야금 기호 (2026-12-09, Claude Code)

- 단위 1244개, E2E 143개(프로덕션 빌드) 통과. 새 테스트: `note-marks.test.ts` 가야금 기호(SetMarks·MusicXML·XSD·바꾸기), `staff-row-reuse.test.ts` 기호 그리기, E2E에 가져오기 바꾸기·버튼으로 붙이기·되돌리기.
- 실제 엔진으로 16쪽을 올려 ⌒ 세로줄·×·물결이 원본 자리에 나오는 것을 화면으로 확인. 미검증: Safari, 휴대폰, 인쇄 화면의 기호 크기.

## 장구 줄 (2026-12-09, Claude Code)

- 단위 1252개, E2E 144개(프로덕션 빌드) 통과, typecheck·lint·architecture·build 통과. 새 테스트: `janggu.test.ts`(붙이기·저장·마디 맞춤·조옮김 제외·MusicXML 타악기 XSD), `janggu-rendering.test.ts`(한 줄 보표, 같은 박 같은 x, 줄기 방향, 세로줄, 행 높이), E2E `janggu-line.spec.ts`(설정에서 붙이기 → 장구 줄 입력 → 가야금 박 아래 정렬 → 눌러서 칠 자리 바꾸기 → 빼기, axe).
- `instrument.test.ts`: 악기 id 수 15 → 16, 악기별 왕복은 혼자 악보가 될 수 없는 장구를 빼고, 장구 혼자인 악보는 거부되는지 확인하도록 고쳤다.
- 브라우저에서만 드러난 문제: 장구 줄 음이 가야금 박보다 60px 앞에 그려졌다(보표 폭을 바꾸면 VexFlow가 시작 위치를 다시 계산). 단위 테스트는 글꼴이 가짜라 폭이 0이어서 잡지 못했고 E2E가 잡았다.
- 미검증: Safari, 휴대폰, 인쇄 화면, 다른 프로그램(MuseScore 등)에서 장구 파트를 연 모습.
