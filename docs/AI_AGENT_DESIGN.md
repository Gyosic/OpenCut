# AI 에이전트 설계

## 1. 목표

- 사용자가 수동으로 할 수 있는 편집을 AI도 **같은 명령 체계**로 수행한다.
- AI가 만든 결과는 일반 타임라인 데이터이므로 사용자가 그대로 수정하거나 취소할 수 있다.
- AI 없이도 편집기는 완전하게 동작한다. 외부 API 키는 선택 사항이다.

## 2. 구성 요소

```text
[AI 패널 UI] ──► [AgentRunner (브라우저)] ──► /api/agent/turn (로컬 서버) ──► LLM Provider
      ▲                 │  ▲                              │
      │                 │  └──── 도구 호출 요청 ◄────────────┘
      │                 ▼
      │        [AgentToolRegistry] ──► Command ──► EditorCore
      └── 진행 상황·편집 계획·작업 이력
```

| 구성 요소 | 상태 | 위치 |
|---|---|---|
| 도구 레지스트리, 검증, 트랜잭션, revision | **구현됨** | `apps/editor/src/agent/` |
| LLM Provider 인터페이스와 구현 | **구현됨** (T2.6, 실제 API 미검증) | `apps/editor/src/agent/llm/`, `src/app/api/agent/` |
| 에이전트 루프 (반복, 취소, 진행률) | **구현됨** (T2.7, D-016) | `apps/editor/src/agent/runner/runner.ts`, `http-model.ts` |
| AI 패널 UI | **구현됨** (T2.8/T2.12, Claude/Codex 구독·계정·모델 선택 D-018/D-019) | `apps/editor/src/agent/runner/agent-chat-panel.tsx`, `chat-store.ts` (자산 패널 "AI 채팅" 탭) |
| 편집 계획 | **구현됨** (T2.9, D-017) | `apps/editor/src/agent/plans/` |
| MCP 브리지 | **구현됨** (T2.11) | `apps/editor/scripts/opencut-mcp.ts`, `src/agent/mcp/`, `src/agent/bridge/`, `src/app/api/agent/bridge/` |

## 3. 안전성 설계 (프롬프트 §5.4 대응)

| 요구 | 방법 | 상태 |
|---|---|---|
| 편집 전 상태 확인 | 시스템 프롬프트로 `get_project_state`/`get_timeline` 선조회를 유도하고, 결과에 revision 포함 | 구현 (도구) |
| ID 검증 | `requireElement`/`requireTrack`. 없으면 `NOT_FOUND` | 구현 |
| 시간 범위 검증 | 스키마(`min(0)`, `refine`)와 도구별 범위 검사 | 구현 |
| 원본 파일 변경 방지 | 도구는 타임라인 Command만 사용한다. 미디어 바이트에 접근하는 도구 없음 | 구현 |
| 트랜잭션, 부분 실패 롤백 | `AgentTransactionCommand`, `executeEditBatch` | 구현, 테스트 |
| AI 작업 취소 | 작업 1건 = history 1항목 → Ctrl+Z 또는 `undo` 도구 | 구현, 테스트 |
| 충돌 감지 | `expectedRevision` → `STALE_REVISION` | 구현, 테스트 |
| 진행률, 장시간 작업 취소 | `runAgent`의 AbortSignal과 `onEvent`(model_request/assistant/tool_result). 중지 시 실행하지 않은 도구 호출엔 CANCELLED 결과 | 구현(T2.7) |
| 중복 작업 방지 | 채팅 실행 중에는 새 요청을 거부(보내기 버튼 → 중지 버튼). 사용자가 그 사이 편집하면 revision 불일치로 STALE_REVISION | 구현(T2.8) |
| 편집 계획 미리보기, 사용자 확인 | 프롬프트 규칙: 삭제·구간 제거·3개 초과 편집은 `create_edit_plan` → 미리보기 요약 → 동의 후 적용. 편집기 헤더 AI 팝오버에서 적용/버리기/되돌리기 | 구현(T2.9). 강제가 아닌 지침이다(K-026) |
| 작업 로그 | 헤더 최근 AI 도구 실행 30건(MCP+채팅), 채팅 대화 기록(세션 한정) | 구현. 대화 영속 저장은 미구현(K-024) |

## 4. LLM Provider (T2.6 구현, D-011)

요청 하나가 모델 턴 하나다. 루프와 도구 실행은 브라우저가 맡는다(D-005).

```
브라우저 AgentRunner (T2.7)                     로컬 Next 서버
  messages + registry.definitions()  ──POST /api/agent/turn──►  zod 검증, same-origin 검사
                                                               runModelTurn → anthropic | openai-compatible
  ◄──────── { text, toolCalls, stopReason, native } ───────────
  toolCalls → registry.execute (zod 재검증) → tool_results 추가 → 다시 POST
```

- 공용 타입: `src/agent/llm/types.ts` (`AgentMessage`, `ModelTurn`, `AgentToolSpec`). SDK를 import하지 않으므로 클라이언트에서 써도 된다.
- 서버 전용: `src/agent/llm/server/` (config, provider, anthropic, openai-compatible, guard, system-prompt).
- **Anthropic** (`@anthropic-ai/sdk` 1.15.0):
  - 설정: `claude-opus-5-5`가 기본이고, `ANTHROPIC_MODEL`과 `ANTHROPIC_EFFORT`(기본 high)로 바꾼다.
  - 요청: 스트리밍 요청 후 `finalMessage()`로 받는다. 도구에는 `eager_input_streaming`을 켠다.
  - 캐시: `cache_control` 자동 캐시. 시스템 프롬프트와 도구 목록은 고정이다.
  - 거절 폴백: 지원 모델에서는 `fallbacks: "default"`를 보낸다.
  - 응답 원본: 어시스턴트 응답 원본(`native`)을 다음 요청에 그대로 되돌려 보낸다. thinking/fallback 블록 보존용이다.
- **OpenAI 호환**: `fetch`로 `{OPENAI_BASE_URL}/chat/completions`를 호출한다. 비스트리밍, `tool_choice: "auto"`. 인자 JSON을 파싱하지 못하면 원문을 넘겨 브라우저 zod 검증이 INVALID_INPUT으로 보고하게 한다.
- **입력 검증**: 스트리밍 도구 입력은 서버가 검증하지 않을 수 있다. 그래서 모든 도구 호출은 브라우저 레지스트리의 zod 스키마로 실행 전에 검증한다. `stopReason`이 `max_tokens`나 `refusal`이면 그 턴의 도구를 실행하지 않는다(T2.7 러너 규칙).
- **키**: `apps/editor/.env.local`에만 둔다(`.env.example` 참고). `/api/agent/config`는 provider ID와 모델명만 반환한다. 오류 메시지와 로그에 키를 넣지 않는다(테스트로 확인).
- **보호**: `/api/agent/turn`은 `content-type: application/json`과 같은 Origin만 받는다. 다른 사이트가 로컬 서버를 통해 사용자의 키를 쓰지 못하게 하기 위해서다.
- 미설정: config는 `available:false`를, turn은 503 `NOT_CONFIGURED`를 반환한다. 편집기의 나머지 기능은 영향받지 않는다.
- Vision/STT/TTS/Detect provider 인터페이스는 해당 Phase에서 추가한다.

## 5. 도구 로드맵

| 단계 | 도구 |
|---|---|
| 2차 (Phase 2) | `add_media_to_timeline`, `trim_clip`, `duplicate_clip`, `add_keyframe`, `apply_effect`(blur), `seek`, `select_clips` |
| 편집 계획 (구현됨) | `create_edit_plan`, `preview_edit_plan`, `list_edit_plans`, `apply_edit_plan`, `rollback_edit_plan`, `discard_edit_plan` |
| Phase 3 | `generate_subtitles`(Whisper), `get_transcript`, `detect_silence`, `remove_transcript_words` |
| Phase 4 | `draw_overlay`, `add_graphic`, `apply_mosaic`, `track_object`, `add_sound_effect`, `add_background_music`(ducking), `generate_voiceover` |
| Phase 5 | `analyze_video`, `detect_scenes`, `find_highlights` |
| 공통 | `save_project`, `render_video` (장시간 작업: 진행률, 취소) |

## 6. MCP 브리지 (T2.11 구현, D-012)

구독형 AI 앱(Claude Desktop, Claude Code, Codex)이 편집기를 도구로 쓴다. 설정 방법은 [MCP_SETUP.md](MCP_SETUP.md)에 있다.

```
MCP 클라이언트 ─stdio─► opencut-mcp (bun) ─POST /api/agent/bridge/call─► Next 서버 BridgeHub
                                                                          │ SSE `call` 이벤트
                        편집기 탭 AgentBridge ◄───────────────────────────┘
                          handleBridgeRequest → AgentToolRegistry → Command → EditorCore
                          └─ POST /api/agent/bridge/result ─► BridgeHub가 대기 중인 call에 응답
```

- **도구 목록**: `tool-definitions.generated.json`(레지스트리에서 생성, 테스트로 동기화 검사)과 `apply_edit_batch`다. MCP 프로세스는 편집기 코드나 WASM을 로드하지 않는다.
- **편집 도구 공통 필드**: `expectedRevision`(선택)이 붙는다. MCP 계층이 이 값을 도구 입력에서 떼어 `registry.execute`의 인자로 넘긴다.
- **annotations**: 조회 도구는 `readOnlyHint`, 편집 도구는 `destructiveHint`를 단다.
- **instructions**: 공용 시스템 프롬프트에 MCP용 규칙(NO_EDITOR, revision, batch)을 덧붙인다.
- **BridgeHub**: `globalThis`에 하나만 둔다.
  - 연결된 탭은 하나뿐이고, 새 탭이 연결되면 이전 탭에 `superseded`를 보낸다.
  - 연결된 탭이 없으면 큐잉하지 않고 즉시 `NO_EDITOR`를 반환한다.
  - 30초 안에 응답이 없으면 `TIMEOUT`, 탭 연결이 끊기면 `EDITOR_DISCONNECTED`다.
- **보안**: 모든 브리지 라우트는 Host가 루프백인 요청만 받는다(DNS 리바인딩 차단). Origin이 있으면 같은 출처여야 한다. POST는 JSON 요청만 받는다. `OPENCUT_URL`은 로컬 주소만 허용한다.
- **도구 실행**: 탭은 EventSource 이벤트 순서대로 하나씩 동기 실행한다. 상태를 브라우저 밖에 복제하지 않는다.

## 연결·인증·계정·모델 (T2.12)

헤더 “AI 계정”(T2.13/D-020)은 공식 Claude/Codex CLI 계정(이메일·구독), 화면 로그인·취소·확인 후 로그아웃과 계정 연결을 제공한다. API provider/모델 선택은 AI 채팅의 “연결·모델 선택”에 둔다. 기본 채팅 화면에는 현재 계정·선택 모델을 표시한다. CLI 인증과 채팅은 전역 프로세스 슬롯을 공유한다. 인증 정보는 공식 CLI가 저장하고 편집기는 계정 메타데이터만 받아 메모리에 둔다. 외부 MCP의 최근 호출 앱과 내장 채팅 계정·모델을 혼동하지 않는다(D-019, MCP_SETUP.md).

## T3.4 구현된 음성 분석 도구

`transcribe_media`/`generate_subtitles`는 비동기 job을 시작하고 `get_transcription_job`/`get_transcript`로 조회하며 `cancel_transcription_job`으로 취소한다. 자막 작업의 완료 시점 revision 검증과 한 번 undo를 적용한다(D-024). 소스 전사 단어를 읽을 수 있지만 영상 프레임/화면 동작 이해는 Phase 5로 남는다. 자세한 입력·수명은 EDITING_COMMANDS.md §5.
