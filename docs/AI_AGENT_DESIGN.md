# AI 에이전트 설계

## 1. 목표

- 사용자가 수동으로 할 수 있는 편집을 AI도 **같은 명령 체계**로 수행한다.
- AI가 만든 결과는 일반 타임라인 데이터이므로 사용자가 그대로 수정하거나 취소할 수 있다.
- AI 없이도 편집기는 완전하게 동작한다. 외부 API 키는 선택 사항이다.

## 2. 구성 요소

```text
[AI 패널 UI] ──► [AgentRunner (브라우저)] ──► /api/agent/chat (로컬 서버) ──► LLM Provider
      ▲                 │  ▲                              │
      │                 │  └──── 도구 호출 요청 ◄────────────┘
      │                 ▼
      │        [AgentToolRegistry] ──► Command ──► EditorCore
      └── 진행 상황·편집 계획·작업 이력
```

| 구성 요소 | 상태 | 위치 |
|---|---|---|
| 도구 레지스트리, 검증, 트랜잭션, revision | **구현됨** | `apps/editor/src/agent/` |
| LLM Provider 인터페이스와 구현 | 예정 (T2.6) | `apps/editor/src/agent/providers/`, `src/app/api/agent/` |
| 에이전트 루프 (반복, 취소, 진행률) | 예정 (T2.7) | `apps/editor/src/agent/runner.ts` |
| AI 패널 UI | 예정 (T2.8) | `apps/editor/src/components/editor/panels/agent/` |
| 편집 계획 | 예정 (T2.9) | `apps/editor/src/agent/plan.ts` |
| MCP 브리지 | 예정 (Phase 2 이후) | 별도 패키지 |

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
| 진행률, 장시간 작업 취소 | AgentRunner의 AbortController, 도구별 진행 이벤트 | 예정 |
| 중복 작업 방지 | 실행 중에는 같은 세션의 새 요청을 큐잉 또는 거부 | 예정 |
| 편집 계획 미리보기, 사용자 확인 | 파괴적 도구(삭제·구간 제거)가 일정 규모를 넘으면 계획 모드로 전환 | 예정 |
| 작업 로그 | 요청, 도구 호출, 결과, revision 기록 (API 키 제외) | 예정 |

## 4. Provider 추상화 (예정, T2.6)

모달리티마다 인터페이스를 따로 두고 서로 교체할 수 있게 한다.

```ts
interface LLMProvider {
  id: string;                       // "anthropic" | "openai-compatible" | "gemini" ...
  chat(req: {
    system: string;
    messages: AgentMessage[];
    tools: AgentToolDefinition[];   // registry.definitions()
    signal?: AbortSignal;
  }): AsyncIterable<AgentStreamEvent>; // text delta | tool_use | stop
}
interface STTProvider { transcribe(audio, opts): Promise<Transcript> }   // 기존 Whisper 워커를 1순위로 래핑
interface TTSProvider { synthesize(text, voice, opts): Promise<AudioBuffer> }
interface VisionProvider { describeFrames(frames, prompt): Promise<...> }
interface DetectionProvider { detect(frame, classes): Promise<Box[]> }
```

- LLM 1차 구현: Anthropic Messages API, OpenAI 호환 Chat Completions. 후자 하나로 OpenAI, Ollama, LM Studio, vLLM을 지원한다.
- 키 관리: 서버 측 로컬 설정 파일 또는 env에 둔다(D-005). 클라이언트는 provider ID와 모델명만 안다. 로그에 키를 남기지 않는다.
- Provider가 설정되지 않으면 AI 패널에 설정 안내만 표시하고 편집기의 나머지 기능은 영향받지 않는다.

## 5. 도구 로드맵

| 단계 | 도구 |
|---|---|
| 2차 (Phase 2) | `add_media_to_timeline`, `trim_clip`, `duplicate_clip`, `add_keyframe`, `apply_effect`(blur), `seek`, `select_clips` |
| 편집 계획 | `create_edit_plan`(검증된 호출 목록 + 근거), `preview_edit_plan`, `apply_edit_plan`(`executeEditBatch`), `rollback_edit_plan`(undo) |
| Phase 3 | `generate_subtitles`(Whisper), `get_transcript`, `detect_silence`, `remove_transcript_words` |
| Phase 4 | `draw_overlay`, `add_graphic`, `apply_mosaic`, `track_object`, `add_sound_effect`, `add_background_music`(ducking), `generate_voiceover` |
| Phase 5 | `analyze_video`, `detect_scenes`, `find_highlights` |
| 공통 | `save_project`, `render_video` (장시간 작업: 진행률, 취소) |

## 6. MCP 확장 (예정)

`AgentToolRegistry.definitions()`가 MCP 도구 스키마와 같은 JSON Schema를 내보낸다. 외부 에이전트(Claude Code, Codex)용 MCP 서버를 브리지로 만들어 편집기 탭(또는 Electron 렌더러)과 WebSocket으로 연결하고, 같은 `registry.execute`를 호출하게 한다. 브라우저 밖에서 상태를 복제하지 않는다.
