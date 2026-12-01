# 시스템 아키텍처

## 1. 전체 구조 (목표)

```text
┌──────────────────────────── Electron 셸 (D-004, 예정) ────────────────────────────┐
│                                                                                    │
│  Renderer (Chromium) — apps/editor Next.js 클라이언트                              │
│  ┌──────────────────┐   ┌──────────────────────┐                                    │
│  │ Manual Editor UI │   │ AI Agent Panel       │                                    │
│  │ (timeline,       │   │ (chat, plan preview, │                                    │
│  │  preview, props) │   │  progress, history)  │                                    │
│  └────────┬─────────┘   └──────────┬───────────┘                                    │
│           │ actions                │ tool calls (validated)                         │
│           ▼                        ▼                                                │
│  ┌──────────────────────────────────────────────┐                                   │
│  │ Editing Command API                           │  TimelineManager 등 + src/agent/ │
│  │  ├ 입력 검증 (ID, 시간 범위, 타입)            │  tools                           │
│  │  ├ AgentTransactionCommand (롤백)             │                                  │
│  │  └ revision 충돌 검사                         │                                  │
│  └──────────────────────┬───────────────────────┘                                   │
│                         ▼                                                           │
│  ┌──────────────────────────────────────────────┐                                   │
│  │ CommandManager (history/undo/redo, ripple)    │                                   │
│  │ EditorCore 매니저: scenes/timeline/project/…  │                                   │
│  └──────────────────────┬───────────────────────┘                                   │
│                         ▼                                                           │
│  ┌──────────────────────────────────────────────┐   ┌──────────────────────────┐    │
│  │ Renderer: scene-builder → Canvas/WebGPU       │   │ Storage: IndexedDB+OPFS  │    │
│  │ Export: mediabunny (WebCodecs)                │   │ (자동 저장, 마이그레이션)│    │
│  └──────────────────────────────────────────────┘   └──────────────────────────┘    │
│                                                                                    │
│  Local server — Next.js route handlers (/api/agent/*)                              │
│  ┌──────────────────────────────────────────────┐                                   │
│  │ Provider 레이어 (LLM / Vision / STT / TTS /   │── 외부 API(선택), Ollama 등 로컬  │
│  │ Detect), API 키 보관                          │                                   │
│  └──────────────────────────────────────────────┘                                   │
│  (예정) 분석 사이드카: FFmpeg(LGPL) / Python(faster-whisper, Silero VAD, …)         │
└────────────────────────────────────────────────────────────────────────────────────┘
          ▲
          │ (예정) MCP 서버 브리지: 외부 에이전트(Claude Code, Codex)가 같은 도구 호출
```

## 2. 계층별 책임

| 계층 | 위치 | 책임 |
|---|---|---|
| UI | `components/`, `timeline/components`, `preview/components` | 렌더링과 입력. 상태를 직접 바꾸지 않고 액션이나 매니저를 호출한다 |
| 액션 | `actions/` | 단축키와 메뉴 → 매니저 호출 |
| 에이전트 도구 | `agent/` (신규) | LLM 도구 스키마, 검증, 트랜잭션, 결과 직렬화 |
| 매니저 | `core/managers/` | 고수준 편집 API. 내부에서 Command를 생성한다 |
| 명령 | `commands/` | 원자적 상태 변경과 undo 정보 |
| 도메인 | `timeline/`, `animation/`, `retime/`, `masks/`, `effects/` … | 순수 로직 (단위 테스트 대상) |
| 서비스 | `services/` | 렌더러, 저장소, 전사 워커, 캐시 |
| 서버 | `app/api/` | 선택적 서버 기능, LLM 프록시 |

## 3. 핵심 불변 조건

1. **모든 편집은 Command를 거친다.** UI와 AI 모두 같은 경로를 쓴다. UI 전용 상태(선택, 줌)는 예외다.
2. **비파괴 편집**: 원본 미디어는 OPFS에 복사된 바이트로만 읽는다. 편집 결과는 타임라인 데이터(trim, retime, effects 등)로만 표현한다.
3. **시간 좌표**: 타임라인 시간과 소스 시간은 모두 `MediaTime`(정수 tick)이다. 소스 내 위치는 `trimStart + (t - startTime) * rate`로 계산한다. 에이전트 도구는 초 단위로 입출력한다(D-008).
4. **AI 작업은 하나의 history 항목**이고 실패하면 롤백한다(D-006).
5. **AI 없이도 완전한 편집기**: `agent/` 모듈이 없거나 Provider가 설정되지 않아도 다른 기능은 영향을 받지 않는다.

## 4. 저장 구조

[DATA_MODEL.md](DATA_MODEL.md)를 본다.

## 5. 관련 문서

- 에이전트 상세 설계: [AI_AGENT_DESIGN.md](AI_AGENT_DESIGN.md)
- 명령 인터페이스: [EDITING_COMMANDS.md](EDITING_COMMANDS.md)
- 결정 근거: [DECISIONS.md](DECISIONS.md)
