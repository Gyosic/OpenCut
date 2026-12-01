# 작업 목록

상태: `todo` / `doing` / `done` / `blocked`. "선행"은 먼저 끝나야 하는 작업이다.

## Phase 1 — Editor Foundation

| ID | 작업 | 상태 | 선행 | 비고 |
|---|---|---|---|---|
| T1.1 | classic 복원, 의존성 고정, env 선택화, 테스트 preload | done | — | 커밋 af9531bb, 70bcb4da |
| T1.2 | Playwright E2E 하네스 + 핵심 시나리오(가져오기/분할/삭제/재열기/MCP) | done | T1.1 | `e2e/`. 내보내기 시나리오는 T1.7로 분리 |
| T1.7 | E2E 추가: 내보내기(출력 파일 검증), 트림, 재생 | todo | T1.2 | K-001 |
| T1.3 | STT 언어 목록에 한국어 추가 | done | T1.1 | |
| T1.4 | i18n 기반(ko/en) + 편집기 셸 한국어화 | todo | T1.1 | 문자열 추출 범위 큼, 점진 진행 |
| T1.5 | 프로젝트 파일 내보내기/가져오기 | todo | T1.1 | |
| T1.6 | ~~Electron 셸 PoC~~ | dropped | — | D-009: 로컬 웹앱으로만 실행 |

## Phase 2 — AI Agent Foundation

| ID | 작업 | 상태 | 선행 | 비고 |
|---|---|---|---|---|
| T2.1 | `AgentTransactionCommand` (롤백) + 단위 테스트 | done | T1.1 | |
| T2.2 | 프로젝트 revision 카운터 (`CommandManager`) | done | T1.1 | |
| T2.3 | 도구 레지스트리·스키마·검증·실행기 | done | T2.1 | `src/agent/` |
| T2.4 | 조회 도구 5종 | done | T2.3 | |
| T2.5 | 편집 도구 1차(분할, 구간 삭제, 요소 삭제, 이동, 배속, 트랙, 텍스트, 볼륨, undo/redo) | done | T2.3 | |
| T2.6 | LLM Provider 인터페이스 + Anthropic + OpenAI 호환 + 서버 프록시 | done | T2.3 | D-010, D-011 |
| T2.11 | MCP 브리지(구독형 AI 앱 연동): stdio MCP 서버 + 서버 릴레이 + 편집기 탭 연결 | done | T2.3 | D-012, docs/MCP_SETUP.md. 사용자 요청으로 T2.7보다 먼저 진행 |
| T2.7 | 에이전트 루프(반복 호출, 취소, 진행률) | todo | T2.6 | D-011 |
| T2.8 | AI 채팅 패널 UI + 작업 이력 | todo | T2.7 | |
| T2.9 | 편집 계획(create/preview/apply/rollback) | todo | T2.5 | |
| T2.10 | 편집기 헤더 AI 상태 팝오버: MCP 연결 상태, "Use this tab", 최근 AI 작업, API provider 표시 | done | T2.6, T2.11 | 키 입력 UI는 두지 않음(키는 서버 `.env.local`, D-005). 문구는 영어(T1.4에서 번역) |

## Phase 3 이후

[DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md)의 항목을 Phase 2가 끝날 때 세분화한다.
