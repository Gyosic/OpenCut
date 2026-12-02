# 작업 목록

상태: `todo` / `doing` / `done` / `blocked`. "선행"은 먼저 끝나야 하는 작업이다.

## Phase 1 — Editor Foundation

| ID | 작업 | 상태 | 선행 | 비고 |
|---|---|---|---|---|
| T1.1 | classic 복원, 의존성 고정, env 선택화, 테스트 preload | done | — | 커밋 af9531bb, 70bcb4da |
| T1.2 | Playwright E2E 하네스 + 핵심 시나리오(가져오기/분할/삭제/재열기/MCP) | done | T1.1 | `e2e/`. 내보내기 시나리오는 T1.7로 분리 |
| T1.7 | E2E 추가: 내보내기(출력 파일 검증), 트림, 재생 | done | T1.2 | `export-playback.e2e.ts`. 양쪽 트림·undo, 재생, 트림 후 MP4/WebM 파일 디코딩·오디오 검증. K-001 잔여 범위는 유지 |
| T1.3 | STT 언어 목록에 한국어 추가 | done | T1.1 | |
| T1.4 | i18n 기반(ko/en) + 편집기 셸 한국어화 | done | T1.1 | `src/i18n/`, 한국어 기본·언어 선택 저장, 헤더/자산 탭/재생/내보내기/AI 상태. D-013. 상세 화면은 T1.8 |
| T1.8 | 상세 자산·속성 패널, 온보딩·프로젝트/단축키 대화상자, 타임라인 잔여 문구 번역 | done | T1.4 | `src/i18n/catalog/detail.ts`(키 220여 개), Provider를 루트 레이아웃으로 이동, 컴포넌트 밖 토스트는 `translateActive`. D-015. 남은 범위는 K-009 |
| T1.5 | 프로젝트 파일 내보내기/가져오기 | done | T1.1 | 미디어 포함 `.opencut` v1, 해시 검증·새 ID 복원·저장 실패 정리. `project-backup.e2e.ts`. 외부 사운드/스티커·폰트·대용량 제한은 K-022 및 PROJECT_BACKUP.md |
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
| T2.7 | 에이전트 루프(반복 호출, 취소, 진행률) | done | T2.6 | `src/agent/runner/`. D-016. 모의 모델 테스트, 실제 API 호출은 미검증(K-013) |
| T2.8 | AI 채팅 패널 UI + 작업 이력 | done | T2.7 | 자산 패널 "AI 채팅" 탭, 프로젝트별 세션 대화, 헤더 활동 기록. E2E `agent-chat.e2e.ts`(모의 `/api/agent/turn`). 영속 저장은 K-024 |
| T2.9 | 편집 계획(create/preview/apply/rollback) | done | T2.5 | `src/agent/plans/`, 도구 6개, 헤더 AI 팝오버 검토 UI. D-017. E2E `edit-plans.e2e.ts` |
| T2.10 | 편집기 헤더 AI 상태 팝오버: MCP 연결 상태, "Use this tab", 최근 AI 작업, API provider 표시 | done | T2.6, T2.11 | 키 입력 UI는 두지 않음(키는 서버 `.env.local`, D-005). 문구는 ko/en(T1.4) |
| T2.12 | AI 연결·계정 확인, 모델 선택, Claude/Codex 화면 구독 로그인·연결 해제 | done | T2.6, T2.8, T2.10, T2.11 | D-019. 공식 CLI 인증·Codex 채팅·이메일/구독·모델 선택·외부 MCP 최근 호출 앱. 단위 328·전체 E2E 24 통과. 실제 계정 로그인/로그아웃은 K-028, 모델 권한 목록은 K-029 |
| T2.13 | 구독 계정 관리를 헤더로 이동, Codex 로그인 후 채팅 연결·상태 갱신 수정 | done | T2.12 | D-020. 기존 로그인 재사용, 성공 후 Codex 선택, 공유 상태·포커스 갱신, 탭 전환 중 인증 유지. 단위 330·E2E 26 통과 |

## Phase 3 — Subtitle & Audio Intelligence

| ID | 작업 | 상태 | 선행 | 비고 |
|---|---|---|---|---|
| T3.1 | Whisper 단어 타임스탬프·시간 기반 자막, 모델 선택·취소·오래된 결과 보호 | done | T1.3, T2.2 | D-021. 단위 344·E2E 28, 실제 Tiny CPU 영어 22단어 검증. 한국어/다른 모델 실측은 K-031 |
| T3.2 | 자막 트랙 편집 패널과 SRT/VTT 가져오기·내보내기 | done | T3.1 | D-022. 선택 트랙의 내용/시간 수정·삭제·undo·재열기, 실제 SRT/VTT 파일 다운로드. 단위 351·E2E 30 |
| T3.3 | 소스별 전사 결과 저장·캐시·타임라인 시간 매핑 | done | T3.1 | D-023. 프로젝트별 파생 IndexedDB v1·SHA-256·모델/언어/버전 검증. 트림/배속/반복 매핑·한 번 undo. 프로젝트 스키마 v28 유지 |
| T3.4 | AI 전사 조회·자막 생성 도구와 장시간 작업 수명 | done | T3.3, T2.7 | D-024. job 시작/조회/취소·페이지 전사·완료 후 guarded 자막 트랜잭션, UI/MCP 공유. 단위 361·E2E 34 |
| T3.5 | 대본 기반 구간 삭제·복원 | done | T3.3, T3.4, T2.5 | D-025. 선택 클립/단어 → 전 트랙 구간 계획 → 검토·적용·한 번 undo/직후 복원. 임의 과거 단어 재삽입은 K-035 |
| T3.6 | 무음 감지·미리보기·제거 | done | T3.1, T2.9 | D-026. 로컬 RMS·설정/후보 선택·stale/취소·전 트랙 제거 계획/복원. VAD/장시간 품질은 K-036 |
| T3.7 | 음량 정규화·페이드 | done | T3.1 | D-027. 클립 fadeIn/fadeOut(스키마 v28 유지·백업 포함)·분할 처리, 로컬 BS.1770 정규화 job·Command 1개 undo, AI 도구 3개·volumeDb 단위 수정, 출력 디코딩 E2E. 한계 K-037 |

## Phase 4 이후

[DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md)의 순서대로 진행한다. 영상 프레임/Vision 설명 자막은 Phase 5에 유지한다.
