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

## D-014. 프로젝트 백업은 미디어를 포함한 단일 `.opencut` 파일로 저장하고 새 프로젝트로 복원한다

- 날짜: 2026-12-01 / 상태: 적용 (T1.5)
- 결정: 백업 포맷 v1은 44바이트 헤더(`OCUTBKP1`, manifest 길이, SHA-256) + UTF-8 JSON manifest + 원본 미디어 바이트다. 미디어는 4 MiB 청크 SHA-256을 manifest에 기록한다. 무압축이며 새 의존성을 추가하지 않는다.
- 근거: JSON만으로는 IndexedDB/OPFS 밖으로 미디어를 이동할 수 없고, base64는 용량과 메모리 사용을 늘린다. Blob 조각을 조합하고 청크별로 검증하면 미디어 전체를 JS 메모리에 한 번에 복사하지 않아도 된다.
- 복원: 버전·구조·참조·중복 ID·파일 길이·해시를 먼저 검증하고, 새 프로젝트 ID 아래 미디어를 저장한 뒤 프로젝트를 마지막에 등록한다. 실패하면 새 ID의 데이터만 정리한다. 기존 프로젝트는 덮어쓰지 않는다.
- 복원 경계: 다른 프로젝트를 열거나 새 프로젝트를 만들 때 이전 undo/redo·선택·재생 위치를 초기화한다. IndexedDB 쓰기/삭제 완료는 요청 성공이 아닌 트랜잭션 커밋으로 판단한다. 두 문제 모두 실패 재현 테스트를 추가한 뒤 수정했다.
- 저장 호환성: 프로젝트 스키마 v28과 이미 정의된 MediaAssetData 필드를 그대로 쓴다. 백업 컨테이너의 version은 프로젝트의 version과 별개다. 현재는 다른 프로젝트 스키마 버전의 백업을 거부한다.
- 범위: 로컬로 가져온 미디어와 기존 편집 데이터. 외부 라이브러리 오디오/스티커는 로컬 원본 바이트를 확보할 경로가 없어 명시적으로 거부한다. 폰트·UI 설정·API 키·undo 스택은 포함하지 않는다.
- 대안: 새 ZIP 의존성 도입, JSON+미디어 폴더 분리. 현재 의존성 정책과 단일 파일 복원 요구에 맞지 않아 채택하지 않았다.
- 사용 방법과 제한: [PROJECT_BACKUP.md](PROJECT_BACKUP.md).

## D-015. 번역 카탈로그는 영역별 파일로 나누고 Provider는 루트 레이아웃에 둔다

- 날짜: 2026-12-01 / 상태: 적용 (T1.8)
- 결정: 셸 문구는 `messages.ts`, 상세 화면 문구는 `i18n/catalog/detail.ts`에 두고 `messages.ts`에서 병합한다. 단위 테스트가 파트 간 키 중복, ko/en 키 일치, 빈 문구, 자리표시자 일치, 영어 그대로 복사된 한국어 문구를 검사한다.
- `I18nProvider`를 편집기 경로에서 루트 레이아웃으로 옮겼다. 프로젝트 목록의 백업 버튼이 Provider 밖이라 항상 영어로 나오던 문제(locale prop 기본값 "en")를 해결하고 prop을 제거했다.
- `t(key, vars)`는 `{name}` 자리표시자를 채운다. 문장 조합(예: "{date} 생성")은 언어별 어순을 위해 문구 안에서 처리한다. 날짜는 `formatDate({ date, locale })`로 로캘 형식을 쓴다.
- React 밖(매니저·스토어·Command)의 토스트는 `translateActive`를 쓴다. Provider가 언어가 바뀔 때 모듈 변수 `activeLocale`을 갱신한다. 프로젝트 데이터·undo 이력에는 영향이 없다.
- 모듈 상수의 라벨(속성 탭, 블렌드 모드, 글꼴 탭, 정렬, 보기 모드)은 문자열 대신 `MessageKey`를 저장하고 렌더 시 번역한다. 기존 데이터 값(블렌드 모드 value 등)은 바꾸지 않는다.
- 번역하지 않는 것: 사용자 데이터(프로젝트·요소 이름), 에이전트 도구 이름·오류 코드, 효과/그래픽/마스크 정의 파라미터(정의 구조 변경이 필요해 K-009로 남김).
- 부수 변경: 타임라인 도구 모음 아이콘 버튼에 툴팁과 같은 `aria-label`을 붙여 스크린리더와 E2E가 이름으로 찾을 수 있게 했다.

## D-016. 내장 에이전트 루프는 브라우저에서 돌고 안전 규칙을 러너에 둔다

- 날짜: 2026-12-01 / 상태: 적용 (T2.7, T2.8)
- 결정: `runAgent`(`src/agent/runner/runner.ts`)가 브라우저에서 모델 턴 → 도구 실행 → 결과 전달을 반복한다. 모델 호출은 주입 가능한 `CallModel`이고 기본값은 `/api/agent/turn`을 호출하는 `createHttpModelCaller`다. D-011의 "서버는 한 턴만" 구조를 유지한다.
- 안전 규칙(모두 단위 테스트, 두 규칙은 변형 테스트로 검출 확인):
  - `max_tokens`/`refusal` 턴의 도구 호출은 실행하지 않고, 대화에는 텍스트만 남긴다(`native`의 tool_use도 버림). 다음 요청이 짝 없는 tool_use로 깨지지 않게 하기 위함.
  - 편집 호출은 모델이 그 턴을 요청할 때의 revision을 `expectedRevision`으로 보낸다. 같은 턴의 자기 편집 결과로만 갱신하고 읽기 결과로는 갱신하지 않는다(같은 턴의 호출은 읽기 결과를 보기 전에 계획되었으므로).
  - 중지: 다음 모델 요청·도구 호출 전에 확인한다. 실행하지 않은 호출에는 `CANCELLED` 결과를 넣어 대화가 유효하게 남는다. 이미 적용된 편집은 각각 undo 1단계로 남는다.
  - 반복 한도 기본 12턴, 도구 결과 30,000자 초과 시 자름, 예외는 던지지 않고 `status`로 돌려준다.
- 채팅 UI는 새 패널 대신 자산 패널의 첫 탭("AI 채팅")으로 둔다. 기존 레이아웃·리사이즈를 그대로 쓰고 수동 편집 화면과 나란히 보인다. 대화는 프로젝트별 세션 메모리(zustand)이며 `AgentChatSession`이 프로젝트가 바뀌거나 편집기를 나가면 실행을 취소하고 대화를 비운다(AI 편집이 다른 프로젝트에 적용되지 않게).
- 도구 실행 기록은 MCP와 같은 헤더 활동 목록에도 남긴다. provider가 없으면 채팅은 비활성화하고 `.env.local` 설정 또는 MCP 사용을 안내한다.
- E2E는 Playwright `page.route`로 `/api/agent/config`, `/api/agent/turn`을 모의해 실제 편집기·레지스트리·undo를 검증한다. 유료 API 호출은 하지 않는다.
- 대안: 서버에서 루프 실행(편집기 상태가 브라우저에 있어 왕복이 늘고 취소가 복잡), Tool Runner/Agent SDK(브라우저의 레지스트리·revision 규칙을 그대로 쓰기 어려움). 채택하지 않았다.

## D-017. 편집 계획은 시험 실행 미리보기와 undo 1단계 적용으로 구현한다

- 날짜: 2026-12-01 / 상태: 적용 (T2.9)
- 결정: 계획 = 편집 도구 호출 목록 + 제목/근거. `create_edit_plan`은 `AgentToolRegistry.previewEditBatch`로 같은 트랜잭션 본문을 CommandManager 밖에서 실행해 결과 타임라인을 스냅샷한 뒤 즉시 롤백한다. 이력·revision·선택이 바뀌지 않고 동기 실행이라 UI에 중간 상태가 그려지지 않는다. 미리보기는 클립 ID 기준 추가/삭제/변경 필드와 길이 전후다.
- 적용은 `executeEditBatch`(한 트랜잭션, undo 1단계)에 계획의 미리보기 revision을 `expectedRevision`으로 넘긴다. 미리보기 후 사용자가 편집했다면 STALE_REVISION으로 거부하고 다시 미리보기를 요구한다. 사용자가 본 미리보기와 실제 적용 결과가 어긋나지 않게 하기 위함이다.
- 되돌리기는 `CommandManager.peekUndo()`가 그 계획의 명령일 때만 undo한다. 이후 편집이 있으면 CONFLICT(다른 편집을 함께 잃지 않도록). 계획의 이력 상태는 저장값이 아니라 undo/redo 스택에서 계산하므로 사용자가 Ctrl+Z로 되돌려도 "실행 취소됨"으로 보인다.
- 계획 도구는 레지스트리 자신이 필요해 `createDefaultAgentToolRegistry`에서 `register`로 추가한다. 계획 저장소는 모듈 단일 zustand 스토어라 MCP 브리지·채팅·헤더 UI가 같은 계획을 본다. 프로젝트 ID로 범위를 나눈다.
- MCP 사용자를 위해 검토 UI를 헤더 AI 팝오버에 둔다(검토 대기 개수 배지, 단계·근거·요약, 적용/버리기/다시 미리보기/되돌리기). 버튼은 같은 도구를 레지스트리로 실행해 AI 활동 목록에도 남는다.
- 계획 사용 시점은 시스템 프롬프트/MCP 지침으로 정한다(삭제·구간 제거·3개 초과 편집). 도구 수준 강제는 하지 않았다(K-026).
- 대안: 복제 프로젝트에서 미리보기(비용·미디어 참조 복잡), 적용 후 확인(파괴적 편집이 먼저 일어남). 채택하지 않았다.

## D-018. 편집기 채팅의 구독 모드는 사용자의 Claude Code CLI를 로컬에서 실행한다

- 날짜: 2026-12-01 / 상태: 적용
- 배경: 사용자는 API 키 없이 구독으로 쓰고 싶고, Pencil처럼 CLI에서도 편집기 화면 채팅에서도 쓰기를 원한다. MCP는 AI 앱이 편집기를 부르는 방향이라 편집기 화면에서 대화를 시작할 수 없다.
- 결정: 채팅에 "Claude CLI (구독)" 모드를 추가한다. 로컬 서버(`POST /api/agent/cli/turn`)가 사용자의 `claude`를 `-p --output-format stream-json`으로 실행하고 이벤트를 NDJSON으로 패널에 전달한다. 편집은 CLI가 opencut MCP → 브리지 → 열린 탭 경로로 한다. 외부 Claude 세션과 같은 경로라 undo·revision·편집 계획 규칙이 같다.
- 제한: `--tools ""`(셸·파일 도구 없음), `--strict-mcp-config --mcp-config`(opencut만), `--allowedTools mcp__opencut`, `--setting-sources ""`(사용자 hooks·플러그인 미적용), 빈 임시 작업 폴더, 메시지는 stdin. 자식 환경에서 `ANTHROPIC_API_KEY` 등 키를 제거해 `.env.local` 키로 과금되지 않고 구독 로그인을 쓴다. 이어지는 대화는 `--resume <session_id>`. 한 번에 하나만 실행(BUSY), 10분 제한, 요청 중단 시 프로세스 종료.
- 프로세스를 실행하므로 라우트는 루프백 Host + 같은 출처 + JSON만 받는다. config 응답은 CLI 사용 가능 여부(boolean)만 알리고 경로는 노출하지 않는다.
- 모드 선택: API 키가 없고 CLI가 있으면 CLI가 기본, 둘 다 있으면 패널에서 고른다. `CLAUDE_CLI_PATH`로 CLI 위치, `CLAUDE_CLI_MODEL`로 모델을 지정할 수 있다.
- 검증: 단위 테스트와 E2E는 `test/fake-claude.ts`(stream-json을 흉내 내고 실제 브리지로 편집)를 쓴다. 실제 CLI로는 한 번만 확인했다(구독 로그인 실행, opencut 도구가 확인 창 없이 호출됨, 이벤트 스트림 정상).
- 약관: 사용자가 자기 컴퓨터에서 공식 CLI를 실행하는 방식이며 로그인 정보를 읽거나 복사하지 않는다. 구독 사용 정책은 사용자가 확인한다(K-027).
- 대안: 구독 OAuth 토큰을 직접 사용(약관 위반 소지, 채택 안 함), Agent SDK(API 키 필요).


## D-019. AI 연결·계정·모델 선택은 내장 채팅과 외부 MCP를 구분한다

- 날짜: 2026-12-01 / 상태: 적용 (T2.12)
- 배경: 기존 헤더의 “연결됨”은 편집기 탭 ↔ 브리지 연결만 뜻했다. 내장 채팅은 API 또는 Claude CLI만 지원했고, 모델은 서버 환경변수로만 지정할 수 있었다. 사용자는 Claude/Codex 선택, 구독 로그인·연결 해제, 연결 계정 확인을 요청했다.
- 내장 채팅: Claude CLI / Codex CLI / 설정된 API provider를 선택한다. 모델은 기본값, Claude의 안정적인 별칭(sonnet/opus/haiku), 서버의 후보 목록, 사용자 입력 ID 중 고른다. API의 provider/model은 요청에, CLI 모델은 `--model`에 전달한다. 지원 모델의 권한은 호출한 서비스가 최종 검증한다. Codex의 계정별 모델 목록 자동 조회는 하지 않는다.
- 선택과 대화는 메모리에만 있다. 연결·모델 변경이나 성공한 로그인·로그아웃 시 새 대화를 시작하고 CLI session ID와 provider 고유 응답을 버린다. 기존 프로젝트 편집은 유지한다. 인증 취소·실패는 대화를 비우지 않는다.
- Codex 채팅: 공식 `codex exec --json` / `exec resume`를 사용한다. `--ignore-user-config --ignore-rules`, 빈 작업 폴더, read-only sandbox, approval never, shell/view_image/apps/multi_agent/web_search 비활성, 프로젝트 지침 로드 비활성, opencut MCP만 지정한다. 사용자 키 환경변수는 제거한다. Claude와 실행 슬롯·중단·시간 제한을 공유한다. 설치 CLI 버전은 해당 플래그를 지원해야 한다.
- 계정 조회: Claude `auth status --json`의 이메일·구독 종류와 Codex app-server의 `initialize → initialized → account/read(refreshToken:false)`의 이메일·planType만 반환한다. 자격 증명 파일이나 토큰을 직접 읽지 않는다. 키 기반 로그인은 구독 로그인으로 표시하지 않는다. 조회 실패는 unknown으로 표시한다. `/config`는 loopback/same-origin 및 no-store다.
- 화면 로그인: `/api/agent/cli/auth`가 `claude auth login --claudeai` 또는 `codex login --device-auth`를 실행한다. 공식 HTTPS 인증 URL과 기기 코드만 NDJSON으로 전달하고 원문 stdout/stderr는 노출하지 않는다. 인증은 공식 페이지에서 완료하며 CLI가 자신의 인증 저장소를 관리한다. 5분 제한·취소·동시 실행 거부를 둔다. 외부 모델 턴을 시작하지 않는다.
- 연결 해제는 실제 공식 CLI `auth logout`/`logout`이다. 공용 CLI 계정이라 다른 세션에 영향을 줄 수 있음을 native dialog에서 명시하고 확인 후 실행한다. 기존 `useOverlayOpenChange`로 편집 단축키를 막아 Esc 닫기를 보장한다. 브라우저 기본 focus/inert 동작을 사용한다.
- 외부 MCP: initialize의 clientInfo.name을 호출 메타데이터로 전달해 헤더에 “최근 MCP 호출 앱”을 표시한다. 이는 현재 로그인·활성 연결의 증명이 아니다. MCP는 외부 앱의 모델·계정을 전달하지 않으므로 외부 앱에서 선택/확인한다.
- 참조: [Codex 비대화형 실행](https://developers.openai.com/codex/noninteractive/), [설정](https://developers.openai.com/codex/config-reference/), [인증](https://developers.openai.com/codex/auth/), [app-server 계정 RPC](https://developers.openai.com/codex/app-server/), [Claude CLI](https://code.claude.com/docs/en/cli-reference).


## D-020. 구독 계정 관리는 헤더에 두고 로그인과 채팅 대상 선택을 구분한다

- 날짜: 2026-12-01 / 상태: 적용 (T2.13)
- 배경: 사용자는 계정 연결을 헤더로 분리하고 Codex 기기 코드 승인 후 연결 상태가 반영되지 않는 문제를 요청했다. 현재 서버는 Codex authenticated였지만 기존 UI는 계속 로그인 버튼을 표시하고 로그인 성공 후에도 Claude 채팅을 유지했다.
- 헤더의 **AI 계정**에서 계정 확인·구독 로그인·공용 CLI 로그아웃을 관리한다. 채팅에는 연결·모델 선택만 둔다. 로그인된 계정의 **연결**은 인증을 다시 실행하지 않고 채팅 대상을 선택하며, **사용 중**은 현재 선택 상태를 뜻한다.
- 로그인 완료는 CLI 종료만으로 확정하지 않는다. 최신 계정 조회 결과를 확인한 뒤 선택 CLI로 전환하고 대화만 초기화한다. `connection-store.ts`의 비영속 공유 상태를 헤더와 채팅이 읽는다. 인증 완료 시에는 진행 중인 이전 조회가 끝난 뒤 새 조회를 강제한다.
- 계정 컴포넌트는 헤더에 계속 마운트해 설정창 닫기·자산 탭 변경·일시적 조회 오류로 인증을 취소하지 않는다. 인증 중에는 채팅 전송을 막고, 명시적인 취소와 편집기 이탈만 인증 요청을 중단한다. 창 포커스 복귀 시 외부 브라우저에서 바뀐 계정 상태를 다시 읽는다.
- 기존 native dialog와 `useOverlayOpenChange`를 재사용한다. 새 의존성이나 저장 스키마 변경은 없다. 외부 MCP 앱의 계정·모델 관리 범위는 D-019와 같다.


## D-021. Phase 3 자막은 로컬 Whisper 단어 시간과 편집 스냅샷을 사용한다

- 날짜: 2026-12-01 / 상태: 적용 (T3.1)
- 기존 문장 구간의 글자/단어 수 비례 배분을 새 음성 자막의 기준으로 쓰지 않는다. Whisper `return_timestamps: "word"`의 실제 단어 시작·끝을 보존하고 단어 수·문장 경계·0.8초 이상 쉼에서 자막을 나눈다. 최소 표시 시간은 다음 자막 시작/음성 끝을 넘지 않는다. 기존 문장 결과용 경로는 호환을 유지한다.
- 실제 모델 확인에서 기존 `onnx-community/whisper-tiny`는 cross-attention 출력을 제공하지 않아 단어 시간 추출이 실패했다. 네 모델을 같은 계열의 `_timestamped` 변형으로 바꾼다. q4 파일 존재를 공식 Hub 목록으로 확인했다. 새 npm 의존성·외부 유료 API는 없다. Whisper 베이스 모델은 MIT이며 Medium timestamped 변형도 MIT로 표시된다.
- 인식은 Web Worker에 유지한다. 작업 하나만 실행하고 AbortSignal·cancel·오류 시 워커를 종료해 모델 다운로드/인식을 중단하고 대기 Promise를 정리한다. 완료한 같은 모델은 워커를 재사용한다. 사용자 음성은 외부로 전송하지 않는다. 최초 모델 다운로드는 필요하다.
- 입력 음성은 현재 타임라인의 믹스이므로 시간은 타임라인 초다. 프로젝트/씬 ID·revision과 트랙 스냅샷을 시작 때 확보하고 매 비동기 단계 후 확인한다. 변경됐으면 자막을 적용하지 않는다. 향후 대본 편집은 T3.3에서 별도로 소스별 전사·매핑을 추가한다. 이번 결과 단어는 세션 메모리이며 프로젝트 스키마는 바꾸지 않는다.
- 자막 트랙 삽입에는 기존 `AgentTransactionCommand`를 UI에서도 재사용해 한 번 undo·실패 전체 롤백을 보장한다. 기존 classic BatchCommand의 비원자성(K-010)은 다른 사용처에 남는다.
- 참조: [Transformers.js 3.8.1 ASR](https://huggingface.co/docs/transformers.js/v3.8.1/en/api/pipelines), [Tiny timestamped](https://huggingface.co/onnx-community/whisper-tiny_timestamped), [Small timestamped](https://huggingface.co/onnx-community/whisper-small_timestamped), [Medium timestamped](https://huggingface.co/onnx-community/whisper-medium_timestamped).

## D-022. 자막 편집은 선택한 텍스트 트랙과 기존 Command를 사용한다

- 날짜: 2026-12-01 / 상태: 적용 (T3.2)
- 별도 자막 저장 타입을 추가하지 않고 명시적으로 선택한 텍스트 트랙의 TextElement를 자막으로 편집한다. 가져오기/음성 생성 직후에는 새 트랙을 선택하고, 기존 프로젝트를 열면 사용자가 트랙을 고른다. 일반 타이틀 트랙을 자동으로 합치지 않는다.
- 내용·시작/끝 시간은 `UpdateElementsCommand`, 삭제는 `DeleteElementsCommand`를 재사용한다. 입력 중에는 초안을 유지하고 저장할 때만 변경하며, 잘못된 내용/시간과 같은 값 저장은 history를 늘리지 않는다. undo/redo와 외부 편집에 따라 폼을 갱신한다.
- SRT/VTT 출력은 현재 선택한 트랙에서 숨기지 않은 요소의 현재 내용·시작·duration을 시간순으로 직렬화한다. 끝점을 각각 밀리초로 반올림하고 최소 1ms를 보장한다. 스타일·키프레임·위치 정보는 프로젝트에 유지하며 파일에는 텍스트/시간만 내보낸다. 빈 줄은 cue 구분과 혼동되지 않게 단일 줄바꿈으로 정규화한다.
- VTT의 BOM/CRLF, 선택적 식별자, 짧은/긴 시간, NOTE를 지원한다. STYLE/REGION·배치 설정·인라인 강조는 평문으로 가져오고 경고한다. 알려진 cue 태그는 제거하고 엔터티를 디코딩하되 DOM/HTML로 렌더링하지 않는다. 출력에서는 리터럴 태그와 앰퍼샌드를 이스케이프한다. 가져오기 대기 중 프로젝트·씬·revision이 바뀌면 적용하지 않는다.
- 새 의존성·프로젝트 스키마 변경 없음. 참고: [W3C WebVTT](https://www.w3.org/TR/webvtt1/).

## D-023. 소스 전사는 프로젝트별 파생 캐시에 보관한다

- 날짜: 2026-12-01 / 상태: 적용 (T3.3)
- 원본 파일 전체를 16kHz mono로 디코딩해 로컬 Worker에서 인식한다. `decodeSourceAudio`는 기존 영상/오디오 디코더와 native OfflineAudioContext 다운믹스를 재사용하고 AudioContext를 닫는다. 타임라인 믹스 자막(T3.1)과 별도로 제공해 배경음·배속이 전사 원본에 섞이지 않게 한다.
- IndexedDB `video-editor-transcripts-<projectId>`의 `transcripts` 스토어 v1에 보관한다. 키는 미디어 ID·파일 SHA-256·모델 Hub ID·인식 파이프라인 버전·요청 언어다. 레코드에는 프로젝트/미디어 ID, 원본 길이, 원문, 소스 초 단위 단어 시간, 모델/버전·요청 언어·생성일을 둔다. 버전/메타데이터/시간을 zod로 검증하고 손상·구버전 결과는 재분석한다. '다시 분석'은 캐시를 우회한다.
- 이 저장소는 재생성 가능한 파생 데이터다. 프로젝트 스키마 v28과 `.opencut` 형식은 그대로이며 백업에는 전사 캐시를 넣지 않는다. 프로젝트 삭제 시 캐시를 비우고, 캐시 정리 실패는 프로젝트 삭제를 막지 않고 경고한다. 신규 스토어의 초기 버전 1 생성은 IndexedDBAdapter의 upgrade 경로를 사용한다. 기존 프로젝트 필드의 변환은 필요하지 않다.
- 단어는 각 클립의 `sourceIn`·현재 duration·rate로 타임라인 시간에 사상한다. 트림 경계를 걸친 단어 시간은 교집합으로 자르며 반복 배치는 각각 유지한다. 음소거 트랙/클립과 분리된 영상 원음은 제외한다. 현재 매핑으로 자막 생성 시 기존 원자적 삽입 Command를 사용한다. 소스 분석 자체는 편집 history/revision을 바꾸지 않는다.
- 모델 artifact의 Hub main 갱신은 자동 감지하지 않는다. 배포 시 가중치/설정이 바뀌면 `SOURCE_TRANSCRIPT_VERSION`을 올린다. 사용자는 '다시 분석'으로 갱신할 수 있다. 모델 실제 품질 검증 한계는 K-031, 파생 저장/시간 매핑 한계는 K-033.

## D-024. AI 전사·자막은 즉시 반환하는 백그라운드 작업으로 실행한다

- 날짜: 2026-12-01 / 상태: 적용 (T3.4)
- MCP 요청 시간 안에 대형 로컬 모델 다운로드/전사를 끝내려 하지 않는다. `transcribe_media`/`generate_subtitles`는 `job` 종류로 작업 ID를 즉시 반환한다. read·동기 edit/history와 구분하고 시작/취소 자체는 편집 revision/history를 늘리지 않는다. job은 edit batch/편집 계획의 동기 시험 실행에 넣지 않는다.
- `TranscriptionJobs`는 편집기 인스턴스별로 UI/MCP가 공유한다. 한 번에 1작업, 최근 10개 결과, 30분 후 취소, AbortSignal·프로젝트/씬 이탈 취소를 지원한다. UI 소스 분석도 같은 관리자를 사용한다. 자막 패널에서 최근 상태·실패 이유·취소를 표시하며 채팅의 중지/초기화도 진행 중 분석을 취소한다.
- 자막 작업은 시작 시 프로젝트/씬·revision을 고정한다. 소스 전사 완료 후 같은 문맥/버전일 때만 기존 원자적 자막 삽입 트랜잭션(내부 `tx.run` Command)을 실행한다. 실패/취소/충돌은 자막 편집을 만들지 않고, 성공은 한 번 undo/redo된다. 오래된 결과의 소스 캐시는 유효하므로 다시 요청하면 재사용할 수 있다.
- `get_transcription_job`으로 상태를 조회하고 `get_transcript`로 완료한 작업의 원본 단어/현재 타임라인 매핑을 페이지당 최대 500개 읽는다. 긴 원문을 한 번에 모델 컨텍스트로 보내지 않는다. 모델에는 완료 전 완료를 주장하지 않고 과도한 polling 대신 자막 패널 진행 상태를 안내하도록 명시한다. 프레임/Vision 분석 기능과 구분한다.
- 작업 ID와 상태는 탭 메모리에만 있다. 새로고침 후 `transcribe_media`로 소스 캐시를 다시 불러온다. 프로젝트/백업 스키마와 의존성은 변경하지 않는다.

## D-025. 대본 삭제는 한 클립의 단어를 선택해 전 트랙 시간 구간 계획으로 적용한다

- 날짜: 2026-12-01 / 상태: 적용 (T3.5)
- 원본 전사는 수정하지 않는다. 현재 타임라인 매핑에서 편집할 클립 하나와 원본 단어 인덱스를 고른다. 반복 배치된 같은 원본의 모든 복사본을 자동 삭제하지 않는다. 연속 선택한 단어는 사이의 쉼까지 한 구간으로 묶고 비연속 선택은 분리한다. 선택 단어가 현재 클립에서 사라지면 다시 선택하도록 거부한다.
- 삭제는 기존 `create_edit_plan`의 dry-run과 `remove_time_range(closeGap:true)`를 재사용한다. 구간은 오른쪽부터 적용해 앞 구간의 절대 시간을 보존하고, 영상/오디오/자막 등 모든 트랙에서 같은 범위를 제거해 싱크를 유지한다. 최대 50개 분리 구간이며 원본 파일은 변경하지 않는다.
- SourceTranscriptPanel에 기존 PlanCard를 재사용해 구간·길이 변화 검토 → 명시적 적용 → 직후 되돌리기를 제공한다. 전체 적용은 한 번 undo다. 이후 다른 편집이 있으면 rollback은 거부하고 순서대로 undo해야 하므로 나중 편집을 잃지 않는다. 임의의 과거 단어를 재삽입하는 기능은 포함하지 않는다(K-035).
- 기존 계획이 프로젝트 ID만 검사해 다른 씬에서 적용될 수 있는 문제를 보완했다. 탭 메모리 EditPlan에 sceneId를 추가하고 목록/헤더/조회/적용을 같은 씬으로 제한한다. 저장 스키마/의존성 변경은 없다.
- 대본 화면의 stale 계획은 절대 구간을 무작정 다시 미리보기하지 않고, 현재 단어를 다시 선택해 새 계획을 만들도록 안내한다. 일반 AI 계획의 기존 재미리보기 기능은 유지한다.

## D-026. 무음 제거는 로컬 혼합 음량 후보를 검토한 뒤 적용한다

- 날짜: 2026-12-01 / 상태: 적용 (T3.6)
- 현재 타임라인의 혼합 오디오를 로컬 추출/mono 디코딩하고 기존 waveform `computeRmsBuckets`를 20ms 창에 재사용한다. RMS threshold(기본 -40dBFS), 최소 무음(0.5초), 발화 주변 보존(0.15초)을 설정한다. 음성 VAD가 아니므로 음악/작은 목소리에 따른 오탐 가능성을 UI에 명시한다. 모델/API/새 의존성은 필요 없다.
- 연속된 저음량 창을 후보로 묶고 최소 길이를 확인한 다음 발화 쪽 양 끝에 padding을 남긴다. 타임라인 시작/끝에는 불필요한 padding을 남기지 않는다. 128창 단위로 처리·양보하고 취소를 확인한다. NaN/Infinity 입력과 잘못된 설정은 후보를 만들지 않는다.
- 분석 시작 프로젝트/씬/revision을 고정하고 추출·디코딩·분석 후 검사한다. 사용자가 바꾼 타임라인에는 오래된 후보를 적용하지 않는다. 설정 변경은 이전 후보를 지운다. 디코딩에 쓴 AudioContext는 finally에서 닫아 반복 분석/음성 자막의 자원 누적을 줄인다.
- 사용자가 후보를 고른 뒤 기존 편집 계획을 미리 보고 명시적으로 적용한다. 모든 트랙을 같은 시간만큼 제거/당기며 한 번 undo 또는 직후 rollback으로 복원한다. 오른쪽부터 제거해 앞 구간 시간을 보존한다. 직접 자동 삭제하지 않는다.
- 프로젝트/백업 스키마는 그대로이고 분석·선택·계획은 탭 메모리다. 신호/성능 한계는 K-036이며 Silero 등 음성 기반 VAD는 후속 검토다.

## D-027. 페이드는 클립의 선택 필드, 음량 정규화는 로컬 BS.1770 측정 후 볼륨 Command로 적용한다

- 날짜: 2026-12-02 / 상태: 적용 (T3.7)
- **페이드**: 오디오/영상 요소에 선택 필드 `fadeIn`/`fadeOut`(MediaTime tick, 클립 타임라인 양 끝 기준)를 둔다. 없으면 페이드 없음. 선형 이득 램프이며 볼륨(dB, 키프레임 포함)과 곱한다. 둘의 합이 트림된 클립보다 길면 비율대로 줄여 항상 유효하다. 분할하면 왼쪽은 fadeIn만, 오른쪽은 fadeOut만 유지한다.
- 볼륨 키프레임 대신 필드를 택했다. 키프레임은 트림/길이 변경 때 클립 끝 기준 위치를 따라가지 않고 사용자의 볼륨 키프레임과 섞인다.
- **미리보기 = 출력**: 미리보기(AudioManager gain automation)와 출력 믹스다운은 이미 같은 `resolveEffectiveAudioGain`을 쓴다. 페이드를 이 함수에 넣고 "시간에 따라 변하는 이득" 판정을 `hasGainEnvelope`(키프레임 또는 페이드)로 바꿔 두 경로가 같은 엔벨로프를 따른다. E2E는 실제 WebM 출력을 디코딩해 확인한다.
- **스키마**: 버전을 올리지 않는다(v28 유지). 선택 필드 추가라 기존 v28 데이터는 그대로 유효하다. `.opencut` 가져오기는 프로젝트 버전이 정확히 같아야 하므로 v29로 올리면 기존 v28 백업을 가져올 수 없게 된다. 백업 스키마(zod strip)에는 두 필드를 추가해 왕복을 보존한다(단위 테스트로 확인).
- **정규화**: ITU-R BS.1770-4 integrated loudness(K-weighting, 400ms 블록/75% 겹침, 절대 -70 LUFS·상대 -10 LU 게이트)를 로컬에서 직접 계산한다. 필터 계수는 RBJ biquad 식과 pyloudnorm 파라미터로 샘플레이트마다 만든다. 채널 가중치는 1(모노/스테레오), 서라운드 가중치는 적용하지 않는다. 새 의존성은 없다.
- 각 클립의 트림된 원본 구간을 디코딩·측정해 볼륨(dB) = 목표 - 측정값으로 정한다. 샘플 피크가 상한(기본 -1 dBFS)을 넘지 않도록 줄이고, 볼륨 범위 -60~+20 dB로 제한하며, 제한된 이유를 결과에 남긴다. 원본 파일은 바꾸지 않는다.
- 측정은 비동기라 T3.4와 같은 job 방식이다(`LoudnessJobs`: 1개 실행, 최근 10개, 10분 제한, 프로젝트/씬 이탈·취소). 끝날 때 revision이 시작과 같을 때만 모든 클립 볼륨을 `UpdateElementsCommand` 하나로 적용한다(undo 1단계). UI(속성 패널)와 AI 도구(`normalize_loudness`/`get_loudness_job`/`cancel_loudness_job`)가 같은 관리자를 쓴다. 채팅 중지·초기화는 이 작업도 취소한다.
- 볼륨 키프레임이 있는 클립, 라이브러리(URL) 오디오, 소리가 꺼진 영상 클립은 거부한다(UNSUPPORTED).
- **AI 볼륨 단위 수정**: `set_clip_properties`는 `volume`을 "0–2, 1 = 원래"라고 설명했지만 실제로는 dB 필드에 그대로 썼다(예: 0.5 → +0.5 dB). `volumeDb`(-60~+20)로 바꾸고 조회 결과도 `volumeDb`로 보고한다. `fadeIn`/`fadeOut`(초)을 같은 도구에 추가했다.

