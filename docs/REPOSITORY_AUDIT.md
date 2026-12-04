# 저장소 분석 (Repository Audit)

- 분석일: 2026-12-01
- 분석 기준 커밋: `e6680107` (main), 작업 브랜치 `feat/ai-native-editor`
- 분석자: Claude Code (Phase 0)

## 1. 핵심 결론

1. **`main`은 OpenCut "재작성(rewrite)" 스캐폴드다.** 실제 소스는 약 1,400줄이고 편집 엔진, 타임라인, 미리보기, 내보내기가 모두 없다.
   - `apps/web`: TanStack Start + shadcn UI 스캐폴드. `/editor` 라우트는 "Coming soon." 문구만 있다.
   - `apps/desktop`: Rust/GPUI 창과 빈 패널 4개(browser, preview, inspector, timeline)뿐이다.
   - `apps/api`: Cloudflare Workers용 Elysia hello world다.
   - `crates/media/setup`: FFmpeg 8.1.3(LGPL shared) 바이너리 다운로드 설정과 CI 워크플로뿐이다.
2. **기능을 갖춘 편집기는 같은 저장소 히스토리의 classic 버전(`d6622dc6`, 2026-05-02)에 있다.** 업스트림은 `b3d35fbc "chore: clean state"`에서 이 코드를 지우고 rewrite로 넘어갔다.
3. 사용자 결정(2026-12-01)에 따라 classic 웹 편집기를 **`apps/editor`로 복원**하고 이를 AI Native Video Editor의 기반으로 삼았다. rewrite 스캐폴드(`apps/web`, `apps/desktop`, `apps/api`, `crates/`)는 수정하지 않고 보존한다. 근거는 [DECISIONS.md](DECISIONS.md)의 D-001을 본다.

## 2. 디렉터리 구조 (현재)

```text
apps/
  editor/    ← classic 편집기 복원본 (Next.js 16, React 19, TS). 본 프로젝트의 주 개발 대상
  web/       ← rewrite 웹 스캐폴드 (TanStack Start). 미사용, 보존
  desktop/   ← rewrite GPUI 데스크톱 스캐폴드 (Rust). 미사용, 보존
  api/       ← rewrite API 스캐폴드 (Elysia/Workers). 미사용, 보존
crates/media ← FFmpeg 배포 설정 (LGPL shared builds)
docs/        ← 본 프로젝트 문서
```

### apps/editor 주요 모듈

| 경로 | 역할 |
|---|---|
| `src/core/` | `EditorCore` 싱글턴과 매니저(timeline, scenes, project, media, playback, renderer, save, audio, selection, clipboard, command, diagnostics) |
| `src/commands/` | Command 패턴 편집 명령 39종과 `BatchCommand`. undo/redo 단위 |
| `src/actions/` | 사용자 액션 정의, 단축키 바인딩, 액션 → 매니저 호출 |
| `src/timeline/` | 타임라인 타입, 배치(placement), 드래그/트림/스냅 컨트롤러, UI 컴포넌트 |
| `src/preview/` | 미리보기 캔버스, 변형 핸들, 오버레이 |
| `src/services/renderer/` | 씬 트리 빌드, Canvas/GPU(WASM wgpu) 렌더러, 내보내기(`scene-exporter`) |
| `src/services/storage/` | IndexedDB(프로젝트) + OPFS(미디어 파일) 저장, 스키마 마이그레이션 v0→v28 |
| `src/services/transcription/` | transformers.js Whisper 웹워커 (로컬 STT) |
| `src/transcription/`, `src/subtitles/` | 캡션 생성, SRT/ASS 파싱 및 삽입 |
| `src/effects/`, `src/masks/`, `src/graphics/`, `src/stickers/` | 효과(가우시안 블러), 마스크 10종, 도형 그래픽 5종, 스티커(Iconify 등) |
| `src/animation/` | 키프레임, 보간 곡선, 그래프 에디터 |
| `src/retime/` | 배속(rate, maintainPitch) |
| `src/ripple/` | 리플 편집 |
| `src/export/` | 내보내기 옵션 (mp4/webm, 품질 4단계) |
| `src/wasm/` | `opencut-wasm`(Rust→WASM, MIT) 시간 연산 래퍼. `MediaTime` = 정수 tick |

## 3. 기술 스택

| 영역 | 기술 | 비고 |
|---|---|---|
| 프레임워크 | Next.js 16.1.3 (Turbopack), React 19 | `output: "standalone"` |
| 언어 | TypeScript 5.8.3 | classic이 쓰던 버전으로 고정 |
| 상태 | `EditorCore` 매니저 + 구독(useSyncExternalStore), 일부 zustand | |
| 미디어 디코드/인코드 | mediabunny 1.29.1 (WebCodecs) | MPL-2.0 |
| 렌더링 | Canvas2D + `opencut-wasm` wgpu 컴포지터(WebGPU), 저하 모드 존재 | |
| STT | @huggingface/transformers 3.8.1 + onnxruntime-web, Whisper ONNX | 브라우저 로컬 |
| 오디오 | Web Audio, soundtouchjs(피치 유지), wavesurfer.js(파형) | |
| 저장 | IndexedDB + OPFS | 로컬 우선 |
| 서버(선택) | better-auth + Postgres(drizzle), Upstash Redis, Marble CMS, Freesound | 모두 선택 사항으로 변경함 |
| 패키지/태스크 | bun 1.3.x, moon 2.3.3, proto | |
| 린트/포맷 | Biome 2.4.8 | |
| 테스트 | `bun test` | |

## 4. 빌드 및 실행 검증 결과 (2026-12-01)

| 항목 | 명령 | 결과 |
|---|---|---|
| 의존성 설치 | `bun install` (apps/editor) | 성공, 710 패키지. `onnxruntime-node`, `protobufjs` postinstall은 차단 상태(브라우저 STT에는 불필요) |
| 타입 검사 | `bun run typecheck` | 통과 (수정 후) |
| 단위 테스트 | `bun test` | **174 pass / 0 fail** (수정 후. 수정 전 137 pass / 4 fail / 4 error) |
| 린트 | `bunx biome lint src` | 오류 0, 경고 16, info 4 (모두 classic에 원래 있던 것) |
| 프로덕션 빌드 | `bun run build` | 성공 (수정 후. 수정 전에는 env 검증과 TS 버전 문제로 실패) |
| 서버 실행 | `next start` 후 curl | `/`, `/projects`, `/editor/<id>`, `/api/health`는 200. 외부 서비스 미설정 API는 503 |
| 브라우저 E2E | — | **미실행.** 미디어 가져오기, 편집, 재생, 내보내기는 브라우저 검증 전이다 (UNVERIFIED) |
| rewrite 데스크톱 | `cargo` | 미실행. 이 환경에 Rust 툴체인이 없다 |

### 복원 과정에서 발견하고 수정한 문제

1. **의존성 드리프트**: 범위 지정(^) 의존성이 최신으로 풀려 better-auth 1.7, mediabunny 1.66, TypeScript 6이 설치되면서 타입 오류가 났다. classic `bun.lock`의 해석 버전으로 직접 의존성 77개를 고정했다.
2. **TypeScript 버전**: classic 웹앱은 TS 5.8.3을 썼다(루트는 6.0.2). TS 6에서는 `bun:test` 타입과 CSS side-effect import가 실패한다.
3. **필수 env 검증**: Postgres, Auth secret, Upstash, Marble, Freesound 키가 없으면 빌드 단계(페이지 데이터 수집)에서 실패했다. 로컬 우선 원칙에 맞게 모두 선택 사항으로 바꿨다.
4. **bun test와 WASM**: wasm-bindgen `bundler` 타깃의 `.wasm` ESM import를 Bun이 지원하지 않는다. 테스트 preload 플러그인을 추가했다(`apps/editor/test/wasm-esm-plugin.ts`).
5. **bun test와 Canvas**: 텍스트 측정에 필요한 `OffscreenCanvas`를 `@napi-rs/canvas`로 제공했다(`apps/editor/test/canvas-polyfill.ts`).
6. **오래된 테스트 3건**: 비정수 tick 입력 1건, de Casteljau 분할 핸들 기대값 1건, `MediaTime` 타입 단언 2곳을 고쳤다.

## 5. 편집 명령 및 상태 관리 구조

- 모든 편집은 `Command`(`execute`/`undo`/`redo`) 객체로 표현하고 `editor.command.execute({ command })`로 실행한다.
- `CommandManager`는 history와 redo 스택, 선택 영역 스냅샷 복원, 리플 편집 후처리, reactor(빈 트랙 정리)를 관리한다.
- 명령 대부분은 실행 전 `SceneTracks`를 통째로 저장하고 undo 때 복원하는 **스냅샷 방식**이다. 그래서 undo 안정성이 높다.
- `TimelineManager` 등은 UI가 쓰는 고수준 API이고 내부에서 명령을 만든다(`splitElements`, `deleteElements`, `moveElements`, `updateElements`, `upsertKeyframes`, `addClipEffect` 등).
- 상태 변경은 매니저 `subscribe()`로 UI에 전파된다. `SaveManager`가 변경을 감지해 800ms 디바운스로 IndexedDB에 자동 저장한다.
- **AI 통합에 유리한 점**: UI와 독립된 명령 계층이 이미 있어서 AI가 같은 명령을 호출하면 원칙 6~8(동일 명령 체계, 타임라인 반영, 사용자 수정/취소)이 자동으로 충족된다.
- **AI 통합 전에 보완할 점**:
  - `BatchCommand`는 부분 실패 시 롤백하지 않는다. 앞의 명령이 적용된 채로 예외가 전파된다.
  - 프로젝트 revision(버전) 카운터가 없어 사용자 편집과 AI 편집의 충돌을 감지할 수 없다.
  - 명령 입력 검증(ID 존재, 시간 범위)이 호출자 책임이다.
  - 명령이 `EditorCore.getInstance()` 싱글턴에 의존한다. 헤드리스 bun 테스트에서도 생성은 가능함을 확인했다.

## 6. 기존 AI 기능 및 MCP

- LLM, 에이전트, MCP 관련 코드는 **없다**. README의 "MCP server" 항목은 rewrite의 계획일 뿐이다.
- AI성 기능은 브라우저 로컬 Whisper 자동 자막(transformers.js) 하나다. 세그먼트(청크) 단위 타임스탬프만 있고 단어 단위 타임스탬프는 없다.

## 7. 라이선스 검토

| 대상 | 라이선스 | 판단 |
|---|---|---|
| OpenCut (classic, rewrite) | MIT | 자유롭게 수정과 재배포 가능. 저작권 고지 유지 |
| opencut-wasm | MIT | 문제없음 |
| mediabunny | MPL-2.0 | 파일 단위 copyleft. 수정 없이 사용하면 문제없음. 수정하면 해당 파일 소스 공개 |
| soundtouchjs | LGPL-2.1 | 별도 모듈로 동적 사용하므로 허용. 정적 병합·수정 시 주의 |
| FFmpeg (crates/media) | LGPL-2.1+ (shared) | GPL 구성(x264 등)은 피한다. shared 링크 유지 |
| transformers.js | Apache-2.0 | 문제없음 |
| onnxruntime-web | MIT | 문제없음 |
| Whisper 모델 가중치 | MIT | 문제없음 |
| wavesurfer.js | BSD-3 | 고지 유지 |
| 스티커/아이콘 (Iconify 등) | 아이콘 세트별로 다름 | 배포 시 세트별 라이선스 확인 필요 (KNOWN_ISSUES K-006) |
| Freesound 효과음 | 음원별 CC 라이선스 | 검색 시 라이선스 필터 있음. 삽입 시 출처 표기 필요 |

치명적 라이선스 충돌은 **없다**. 향후 객체 감지 모델을 고를 때 YOLO(Ultralytics, **AGPL-3.0**)는 피한다. 근거는 DECISIONS D-007이다.

## 8. 테스트 및 CI

- 단위 테스트 26개 파일, 174개(애니메이션, fps, 마스크 스냅, retime, 저장소 마이그레이션, 스티커, 타임라인 placement/update).
- E2E, 렌더링, 성능 테스트는 없다.
- CI: `.github/workflows/bun-ci.yml`이 `moon ci`를 3개 OS에서 실행한다. `apps/editor/moon.yml`에 `typecheck/lint/test/build` 태스크를 추가해 CI 대상이 된다.
- `media-deps.yml`: FFmpeg 빌드 아티팩트 워크플로(rewrite 쪽).

## 9. 성능 및 확장성 관찰

- 디코딩/인코딩이 WebCodecs 기반이라 Chromium 계열 브라우저에서 가장 잘 동작한다. 비 Chrome에서는 "degraded" 배너가 뜬다.
- 프록시 편집과 백그라운드 분석 큐가 없다. 장시간·대용량 영상은 미검증이다.
- 미디어를 OPFS에 복사해 저장하므로 원본 파일은 변경되지 않는다(비파괴). 대신 저장 공간을 두 배로 쓴다.

## 10. 미완성 기능 및 알려진 문제

[KNOWN_ISSUES.md](KNOWN_ISSUES.md)와 [FEATURE_MATRIX.md](FEATURE_MATRIX.md)를 본다.
