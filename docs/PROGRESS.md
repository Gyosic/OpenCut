# 진행 상황

최신 항목을 위에 추가한다.

## 2026-12-01 — 세션 1 (계속): T2.6 LLM Provider 완료

브랜치: `feat/ai-native-editor` (원격 push 승인됨)

### 완료

- **T2.6 LLM Provider + 서버 프록시** (D-010, D-011)
  - `src/agent/llm/types.ts`: provider 중립 대화 형식.
  - `src/agent/llm/server/`:
    - `anthropic.ts`: SDK 1.15.0 고정. 스트리밍 후 `finalMessage()`. `eager_input_streaming`, 자동 캐시, `fallbacks: "default"`, native 블록 재전송.
    - `openai-compatible.ts`: fetch로 호출.
    - `config.ts`: env 설정.
    - `guard.ts`: same-origin 검사.
    - `system-prompt.ts`.
  - 라우트 `GET /api/agent/config`, `POST /api/agent/turn`. 키는 `apps/editor/.env.local`에만 둔다. `.env.example`에 항목을 추가했다.
  - 테스트 16개:
    - 메시지 변환.
    - Anthropic은 `Bun.serve` SSE 모의 서버로 SDK 스트리밍 경로, 요청 본문, 401 매핑을 검증.
    - OpenAI 호환은 tool call 파싱과 오류 매핑.
    - 키 비노출, env 설정, 스키마, Origin 검사.
    - 뮤테이션 2건(guard, eager_input_streaming)으로 검출력을 확인했다.
  - 결과: typecheck 통과, 테스트 217/217, 린트 오류 0, env 없이 빌드 성공. 프로덕션 서버에서 config, 503 NOT_CONFIGURED, 403 cross-origin/text-plain, 400 잘못된 본문 응답을 확인했다.

### 미검증

- 실제 Anthropic/OpenAI API 호출(K-013). 키를 `.env.local`에 넣으면 확인할 수 있다.

### 다음 작업 (우선순위)

1. T2.7 브라우저 AgentRunner: `/api/agent/turn` 반복 호출, `registry.execute`, 취소(AbortController), 최대 반복 수, `max_tokens`/`refusal` 시 도구 미실행.
2. T2.8 AI 채팅 패널 (한국어 문자열 포함), T2.10 provider 상태 표시.
3. T1.2 Playwright E2E 하네스.
4. T1.4 i18n 기반.

## 2026-12-01 — 세션 1: Phase 0 완료, Phase 1·2 착수

브랜치: `feat/ai-native-editor` (main에서 분기, 원격 push 안 함)

### 완료

- **Phase 0 저장소 분석**: main이 편집기가 없는 rewrite 스캐폴드라는 것을 확인했다. 사용자 결정에 따라 classic 편집기를 `apps/editor`로 복원했다(D-001). 문서 13종을 작성했다.
- **T1.1 classic 복원과 독립 빌드**
  - 원본 그대로 복원한 커밋과 수정 커밋을 분리했다 (`af9531bb`, `70bcb4da`).
  - 의존성을 classic lock 버전으로 고정하고, 호스팅 서비스를 선택 사항으로 바꾸고, bun test preload(WASM, Canvas)를 추가하고, 오래된 테스트 3건을 고쳤다.
  - 결과: typecheck 통과, 테스트 174/174, 린트 오류 0, 빌드 성공, 프로덕션 서버 라우트 응답 확인.
- **T1.3** STT 언어에 한국어(`ko`) 추가.
- **T2.1–T2.5 에이전트 도구 기반** (`apps/editor/src/agent/`)
  - `CommandManager`에 revision 카운터와 `Command.handlesRipple` 예외를 추가했다.
  - `AgentTransactionCommand`: 롤백, 빈 변경 미기록, redo 시 본문 재실행.
  - `AgentToolRegistry`: zod 검증, JSON Schema 내보내기, 단건·배치 실행, 구조화된 오류 코드.
  - 도구 17종: 조회 5, 편집 10, 히스토리 2.
  - 통합 테스트 27개(실제 EditorCore와 Command 사용). 롤백과 ripple 테스트는 뮤테이션으로 검출력을 확인했다.
  - 결과: 테스트 201/201, typecheck와 빌드 통과.

### 미검증, 미완

- 브라우저 E2E 전체(K-001).
- LLM 연결, 채팅 UI, 편집 계획 UI (T2.6~T2.10).

### 다음 작업 (우선순위)

1. T2.6 LLM Provider 인터페이스 + 서버 프록시 라우트 + Anthropic/OpenAI 호환 구현
2. T2.7 에이전트 루프, T2.8 AI 채팅 패널
3. T1.2 Playwright E2E 하네스 (수동 편집과 AI 경로 모두)
4. T1.4 i18n 기반
