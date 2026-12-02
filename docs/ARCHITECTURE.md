# 시스템 아키텍처

## 1. 전체 구조 (현재 구현과 예정 영역)

D-009에 따라 로컬 Next.js 웹앱으로 실행한다. Electron/Tauri 패키징은 하지 않는다.

```text
Chromium 브라우저 — apps/editor
  Manual Editor UI ──────────┐
  MCP AgentBridge ───────────┤
  AI 채팅 패널/AgentRunner ──┤
                            ▼
  Manager / AgentToolRegistry (검증, revision, 트랜잭션)
                            ▼
  CommandManager → EditorCore (scenes / timeline / project / …)
       ├─ Canvas/WebGPU 미리보기, mediabunny/WebCodecs 내보내기
       └─ IndexedDB 프로젝트 + OPFS 미디어 복사본 (자동 저장)

로컬 Next.js 서버
  /api/agent/turn → LLM Provider (Anthropic / OpenAI 호환, 선택 사항)
  /api/agent/config → 키를 제외한 provider 설정 + Claude/Codex 설치·로그인·계정·모델 후보
  /api/agent/cli/turn → 사용자 Claude/Codex CLI 실행(구독, D-018/D-019) → opencut MCP → 브리지
  /api/agent/cli/auth → 공식 CLI 구독 로그인·로그아웃, 인증 URL/기기 코드만 스트리밍
  /api/agent/bridge/* → BridgeHub (SSE + POST) → 브라우저 AgentBridge
             ▲
  stdio MCP 서버 scripts/opencut-mcp.ts ← 외부 MCP 클라이언트

(예정) 분석 사이드카: FFmpeg(LGPL) / Python / Whisper / Silero 등
```

- API 키는 로컬 서버 `.env.local`에만 둔다(D-005). MCP 경로에는 키가 필요 없다(D-012).
- 브라우저 UI 언어는 `src/i18n/`의 ko/en 카탈로그와 React Context로 처리한다(D-013). 프로젝트 데이터와 독립된 `localStorage` 설정이다.
- 프로젝트 백업: `project/archive/`가 `.opencut` manifest/미디어 청크 무결성을 검증하고 새 ID 아래 미디어 → 프로젝트 순서로 복원한다. UI는 `ProjectManager.exportBackup/importBackup`을 호출한다. [PROJECT_BACKUP.md](PROJECT_BACKUP.md).
- 내장 채팅(T2.8)은 브라우저 `runAgent`(T2.7)가 `/api/agent/turn`을 반복 호출하고 도구를 같은 레지스트리로 실행한다(D-016). 외부 MCP 클라이언트도 같은 레지스트리를 쓴다. 두 경로 모두 헤더 AI 작업 목록에 기록된다.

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

- 계정 관리와 모델 선택(T2.12): `agent/cli/`는 공식 CLI로 인증하고 계정 메타데이터만 반환한다. `runner/cli-accounts.tsx`는 화면 로그인·취소·확인 후 로그아웃을 제공한다. 연결·모델 선택 및 성공한 계정 변경은 채팅 세션만 초기화하며 프로젝트 스키마는 바꾸지 않는다(D-019). 외부 MCP의 최근 호출 앱은 clientInfo.name이며 모델/계정 정보와 구분한다.

- T2.13/D-020: 구독 계정 관리는 헤더 `AgentAccountsButton`으로 이동했다. 헤더와 채팅은 비영속 `useAgentConnectionStore`의 계정 상태·인증 진행 상태를 공유한다. 로그인 완료 후 최신 계정을 재조회하고 채팅 대상을 전환한다. 자산 탭의 수명과 인증 요청 수명을 분리했다.

- T3.1/D-021: `transcription/generate.ts`가 프로젝트·씬·revision과 타임라인을 스냅샷으로 고정하고 믹싱 오디오를 16kHz로 준비한다. 로컬 Worker에서 timestamped Whisper의 단어 시간을 받아 자막을 묶는다. 각 비동기 단계 후 취소·revision을 검사하고, 마지막에만 기존 `AgentTransactionCommand`로 트랙과 요소를 원자적으로 추가한다. 서비스는 동시 인식 1개와 모델 재사용을 관리하며 취소/실패 시 Worker를 종료한다.

- T3.2/D-022: `subtitles/components/track-editor.tsx`는 선택한 TextTrack을 표시한다. `subtitles/edit.ts`가 입력을 검증한 뒤 기존 TimelineManager의 Command 경로로 내용/시간을 바꾼다. `vtt.ts`/`serialize.ts`는 DOM 없이 파일 교환을 수행하며 프로젝트 스키마를 바꾸지 않는다.

- T3.3/D-023: `transcription/source.ts`는 파일 SHA-256과 모델/언어/인식 버전으로 프로젝트별 IndexedDB 파생 캐시를 검증·재사용한다. `source-mapping.ts`는 소스 단어와 각 클립의 트림·배속 교집합을 계산하며 원본 인식과 타임라인 편집을 분리한다. 자막 패널의 SourceTranscriptPanel에서 분석/불러오기·재분석·단어 시간 확인·현재 매핑 자막 생성을 제공한다.

- T3.4/D-024: `transcription/jobs.ts`는 UI/MCP 공유 비동기 작업 수명·취소·문맥/버전 보호를 맡는다. registry의 `job` 도구는 ID를 즉시 반환하고 완료 시 Command 트랜잭션으로 자막을 적용한다. 읽기 도구는 페이지 단위 전사/매핑과 작업 상태를 반환하며 자막 패널에서도 동일 상태를 표시한다.

- T3.5/D-025: `transcription/editing.ts`는 현재 소스 단어 매핑에서 선택 구간을 만들고 기존 편집 계획/구간 삭제를 재사용한다. 소스 전사는 그대로이며 모든 트랙 시간 구간을 함께 닫는다. 계획은 projectId와 sceneId에 묶고 적용/복원은 기존 트랜잭션 history를 사용한다. `TranscriptEditing`은 클립·단어 선택과 PlanCard 검토를 제공한다.

- T3.6/D-026: `transcription/silence.ts`는 타임라인 믹스 오디오와 기존 RMS 버킷 계산을 재사용해 취소 가능한 창 단위 후보를 만든다. 프로젝트/씬/revision 스냅샷 검사를 거쳐 `SilenceEditing`에서 후보를 선택하고 기존 편집 계획으로 전 트랙 구간 제거/복원을 검토한다.

- T5.1/D-036: `vision/scene-cuts.ts`는 공간 RGB 분포로 컷 후보를 찾고, `scene-jobs.ts`는 기존 로컬 프레임 디코더·클립 시간 매핑·취소·원본/문맥 보호를 관리한다. SceneSection은 대표 이미지·시간을 보여주며 분할은 기존 Command 트랜잭션을 쓴다. get_scene_job은 이미지 바이트를 제외한다. 승인형 이미지 공유는 T5.2, 결과 저장/구조화된 내용 해석은 T5.3이다.


T5.2/D-037: SceneJobs가 UI에서만 부여 가능한 분석별 프레임 공유 권한을 보유한다. `get_scene_frames`는 현재/허용된 분석의 최대 3장 JPEG와 시간 메타데이터를 반환한다. 공통 `agent/frame-content.ts`가 이미지와 텍스트를 분리하며 MCP `image`/내장 API의 네이티브 이미지 블록으로 변환한다. 내장 runner는 기록에 원본 대신 참조를 남기고 매 모델 요청 직전에 현재 동의를 검사해 최신 최대 6장을 공급한다. 서버도 이미지 형식·길이·전체 개수를 검증한다. 철회는 미래 접근/내장 재전송에만 적용되며 전송 완료된 외부 클라이언트 기록은 회수하지 못한다.
