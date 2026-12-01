# 기술 결정 기록 (Decision Log)

각 항목은 결정, 근거, 검토한 대안, 상태를 기록한다. 결정을 뒤집을 때는 항목을 지우지 말고 새 항목을 추가해 이전 항목을 대체(Superseded)로 표시한다.

---

## D-001. classic 편집기를 `apps/editor`로 복원해 개발 기반으로 삼는다

- 날짜: 2026-12-01 / 상태: **승인됨 (사용자 결정)**
- 배경: `main`은 OpenCut rewrite 스캐폴드라 편집 기능이 없다. 기능을 갖춘 classic 편집기(MIT)는 저장소 히스토리 `d6622dc6`에 있다.
- 결정: classic `apps/web`을 원본 그대로 `apps/editor`에 복원한 뒤(커밋 `af9531bb`) 그 위에서 개발한다. rewrite 스캐폴드(`apps/web`, `apps/desktop`, `apps/api`, `crates/`)는 수정하지 않고 둔다.
- 근거: 프롬프트의 "기존 기능 최대 재사용"과 "편집 명령 체계 우선 활용"을 만족하는 유일한 코드다. Command/undo, 타임라인, 키프레임, 마스크, 로컬 Whisper, 내보내기, 저장 마이그레이션이 이미 있다.
- 대안:
  - (a) rewrite(Rust/GPUI) 위에 새로 개발: 편집 엔진 전체를 처음부터 만들어야 하므로 기각.
  - (b) `apps/web` 교체: 업스트림 rewrite와 계속 충돌하므로 기각.
- 영향: 업스트림 rewrite를 병합해도 `apps/editor`와는 충돌하지 않는다. 업스트림의 향후 Rust 코어로 이전하는 것은 별도 결정 사항이다.

## D-002. 직접 의존성을 classic lockfile 해석 버전으로 고정한다

- 날짜: 2026-12-01 / 상태: 적용
- 근거: `^` 범위가 최신으로 풀리면서 better-auth 1.7, TypeScript 6 등이 설치되어 타입과 빌드가 깨졌다. 검증된 버전 조합을 재현한다.
- 영향: 업그레이드는 개별 PR로 진행하고 테스트와 빌드로 검증한다. `apps/editor/bun.lock`을 커밋한다.

## D-003. 호스팅 서비스(계정, DB, Redis, CMS, Freesound)는 선택 사항이다

- 날짜: 2026-12-01 / 상태: 적용
- 근거: 원칙 9(로컬 우선)와 10(외부 서비스는 선택)에 따른다. env가 없으면 빌드 자체가 실패했다.
- 결정: env 스키마를 optional로 바꾼다. 미설정 시 해당 API는 503을 반환하고, rate limit은 동작하지 않는다(no-op).

## D-004. 데스크톱 패키징: Electron 권장 (확정 보류)

- 날짜: 2026-12-01 / 상태: **대체됨 → D-009**
- 근거: 편집기는 WebCodecs, WebGPU, OPFS에 의존한다.
  - Electron은 Chromium을 내장하므로 모든 OS에서 이 API를 보장한다. Next `output: "standalone"` 서버를 메인 프로세스에서 띄울 수 있다. 로컬 Python/FFmpeg 사이드카를 실행하기도 쉽다.
  - Tauri는 OS 웹뷰를 쓴다. Linux(WebKitGTK)와 macOS(WKWebView)는 WebCodecs와 WebGPU 지원이 불완전해서 렌더링·내보내기가 저하 모드로 떨어진다.
- 대안: rewrite의 GPUI 네이티브 앱은 편집기 전체를 다시 구현해야 하므로 기각. 브라우저 전용 PWA는 로컬 사이드카(FFmpeg, Python 분석) 연동이 어렵다.
- 진행: Phase 1 후반(T1.6)에 Electron 셸 PoC를 만든 뒤 확정한다.

## D-005. AI 에이전트: 도구 실행은 브라우저, LLM 호출은 로컬 서버가 프록시한다

- 날짜: 2026-12-01 / 상태: 적용 (Phase 2)
- 결정:
  - 에이전트 도구는 `EditorCore`가 사는 브라우저(렌더러 프로세스)에서 같은 Command API로 실행한다.
  - LLM 호출은 Next 서버 라우트(`/api/agent/*`)를 거친다. API 키는 서버 측 로컬 설정에만 두고 브라우저 번들, 로그, 프로젝트 데이터에 넣지 않는다.
- 근거: 편집 상태는 브라우저 메모리에 있다. 키를 클라이언트에 노출하지 않는다(시나리오 14). 데스크톱(Electron)에서는 이 서버가 로컬에서 돌므로 로컬 우선이 유지된다.
- 대안: 브라우저에서 직접 호출하면 키가 노출되므로 기각. 서버에서 도구를 실행하려면 상태 동기화가 필요해 복잡하므로 기각.

## D-006. AI 작업 하나 = undo 히스토리 항목 하나 (트랜잭션 + 롤백)

- 날짜: 2026-12-01 / 상태: 적용 (Phase 2)
- 결정: 에이전트의 편집 묶음을 `AgentTransactionCommand`로 감싸 한 번에 실행한다. 중간에 실패하면 이미 실행한 하위 명령을 역순으로 undo한 뒤 오류를 보고한다. 성공하면 history에 한 항목으로 남아 Ctrl+Z 한 번으로 취소된다.
- 근거: 원칙 8(AI 작업 취소)과 5.4(부분 실패 롤백)를 따른다. 기존 `BatchCommand`는 실패 시 롤백하지 않는다.

## D-007. 객체 감지 모델은 AGPL 계열을 배제한다

- 날짜: 2026-12-01 / 상태: 지침 (Phase 4에서 확정)
- 결정: Ultralytics YOLOv5/v8/v11(AGPL-3.0)은 쓰지 않는다.
- 후보: MediaPipe Face Detector(Apache-2.0), YOLOX(Apache-2.0), RT-DETR(Apache-2.0). 모두 ONNX Runtime(MIT)으로 실행한다.

## D-008. 에이전트 도구의 시간 단위는 "초(실수)"이고 내부는 프레임 정렬 tick이다

- 날짜: 2026-12-01 / 상태: 적용 (Phase 2)
- 근거: LLM은 tick 단위를 다루기 어렵다. 입력받은 초를 `mediaTimeFromSeconds`로 tick으로 바꾸고 프로젝트 FPS 프레임 경계로 반올림한다. 출력도 초 단위로 보고한다.

## D-009. 데스크톱 패키징은 하지 않는다. 로컬 웹앱으로 실행한다

- 날짜: 2026-12-01 / 상태: **승인됨 (사용자 결정)**, D-004 대체
- 결정: 당분간 `apps/editor`를 로컬에서 Next 서버(`bun run dev` 또는 `bun run build && bun run start`)로 띄우고 Chromium 계열 브라우저에서 쓴다. Electron/Tauri 패키징은 하지 않는다.
- 영향: LLM 프록시는 같은 로컬 Next 서버에서 돈다(D-005 유지). API 키는 `apps/editor/.env.local`(gitignore 대상)에 둔다.

## D-010. LLM Provider 1차 범위: Anthropic + OpenAI 호환

- 날짜: 2026-12-01 / 상태: **승인됨 (사용자 결정)**
- 결정: Anthropic Messages API와 OpenAI 호환 Chat Completions(OpenAI 및 base URL을 바꿔 쓰는 호환 서비스)를 구현한다. 로컬 LLM(Ollama)은 OpenAI 호환 경로로 나중에 붙일 수 있지만 지금은 검증 대상이 아니다.

## D-011. LLM 프록시는 "요청 1개 = 모델 턴 1개"로 하고 루프는 브라우저가 돈다

- 날짜: 2026-12-01 / 상태: 적용 (T2.6)
- 결정: `/api/agent/turn`은 대화와 도구 스펙을 받아 모델 턴 하나(텍스트, 도구 호출, 종료 사유)를 JSON으로 돌려준다. 도구 실행과 반복은 브라우저 AgentRunner(T2.7)가 맡는다. Anthropic 호출은 서버에서 스트리밍으로 받아 `finalMessage()`로 모은다. 브라우저로의 토큰 단위 스트리밍은 하지 않는다.
- 근거: 도구는 `EditorCore`가 있는 브라우저에서만 실행할 수 있다(D-005). 서버가 상태를 가지지 않으므로 취소는 fetch abort, 재시도는 같은 요청 재전송으로 처리한다. 설계 초안(§4의 AsyncIterable 스트림)보다 단순하고 테스트하기 쉽다.
- 대안: SSE로 텍스트 델타를 브라우저에 중계하는 방식. 채팅 UX상 필요해지면 같은 경로에 추가할 수 있으므로 보류.
- 함께 정한 사항:
  - 같은 Origin의 JSON 요청만 받는다.
  - Anthropic 기본 모델은 `claude-opus-5-5`, effort는 high다.
  - 서버 측 거절 폴백을 기본으로 켠다.
  - OpenAI 호환은 SDK 없이 fetch로 호출한다. 의존성을 추가하지 않고, 아무 base URL에서나 동작하게 하기 위해서다.

## D-012. 구독형 AI 앱은 MCP 브리지로 연결한다 (구독 토큰을 프록시에 쓰지 않는다)

- 날짜: 2026-12-01 / 상태: **승인됨 (사용자 결정: "MCP 브리지 먼저")**
- 배경: 사용자는 API 종량 과금 대신 구독(Claude Pro/Max 등)으로 에이전트를 쓰고 싶어 한다. 구독 로그인 토큰을 외부 앱이 대신 쓰는 것은 제공사 정책상 허용되지 않으므로 `/api/agent/turn` 프록시에 붙일 수 없다.
- 결정:
  - 편집기를 MCP 도구 서버로 노출한다. 구독형 앱이 에이전트 루프를 돌고, 편집기는 도구만 제공한다.
  - 경로: stdio MCP 프로세스 `scripts/opencut-mcp.ts` → 로컬 Next 서버 릴레이(`/api/agent/bridge/*`, SSE + POST) → 편집기 탭의 `AgentToolRegistry`.
  - API 경로(D-011)는 키가 있을 때 쓰는 선택 기능으로 유지한다.
  - 작업 순서를 바꿔 T2.11을 T2.7보다 먼저 했다.
- 근거:
  - 도구, 트랜잭션, undo, revision 검사를 그대로 재사용한다.
  - 상태는 브라우저 한 곳에만 둔다(D-005).
  - MCP를 지원하는 앱이면 어느 것이든 쓸 수 있다.
- 대안:
  - (a) WebSocket: Next 라우트 핸들러가 지원하지 않아 별도 서버가 필요하므로 기각. SSE + POST로 충분하다.
  - (b) Next 안의 Streamable HTTP MCP 엔드포인트: Claude Desktop은 로컬 stdio 설정이 기본이므로 stdio를 먼저 구현했다. 필요하면 추가한다.
  - (c) 서버에서 헤드리스로 도구 실행: 상태 복제가 필요하므로 기각.
- 의존성: `@modelcontextprotocol/sdk` 1.32.2(MIT)와 하위 의존성(MIT/BSD/ISC). 저수준 `Server` API를 쓴다. 이미 JSON Schema가 있어서 zod 기반 `McpServer`를 쓸 필요가 없다.

## D-013. 편집기 UI 언어는 ko/en 정적 카탈로그와 브라우저 설정으로 관리한다

- 날짜: 2026-12-01 / 상태: 적용 (T1.4)
- 결정: `apps/editor/src/i18n/messages.ts`에 타입으로 키 일치를 강제하는 ko/en 카탈로그를 두고, 편집기 경로의 React Context에서 제공한다. 기본은 한국어, 헤더의 기본 HTML `select`로 전환한다.
- 설정은 `localStorage`의 `opencut-locale`에 저장한다. 읽기/쓰기 실패 시 세션 내 선택은 유지하며, 알 수 없는 저장 값은 한국어로 처리한다. 프로젝트 스키마·revision·undo 이력은 바꾸지 않는다.
- 접근성: 명시적인 `label`, 선택지별 `lang`, 선택 언어에 맞는 문서 `html.lang`을 제공한다. 편집기 밖으로 나가면 기존 문서 언어를 복원한다. 기본 `select`에 포커스가 있을 때 편집 단축키가 실행되지 않도록 기존 입력 판정을 확장했다(실제 실패 재현 E2E 포함).
- 근거: 두 언어와 점진 번역에 라우팅·서버 번역·새 의존성이 필요하지 않다. 도구명·오류 코드·사용자 텍스트·프로젝트 이름은 번역 대상에서 제외한다.
- 범위: 헤더/자산 탭/재생 버튼/내보내기/AI 상태 문구. 상세 패널·대화상자는 T1.8에서 이어간다. 언어 선택은 탭별로 즉시 반영되고 다른 탭은 재열기 시 저장 값을 읽는다.
- 대안: 별도 i18n 패키지와 언어별 URL. 현재 로컬 편집기에 불필요한 의존성과 구조 변경이므로 도입하지 않았다.
