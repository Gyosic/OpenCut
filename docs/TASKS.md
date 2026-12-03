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

## Phase 4 — Graphics & Effects

순서는 의존성과 위험도 기준이다(D-028). 그래픽 정의는 TypeScript Canvas 2D라 바로 확장 가능하지만, 기존 효과(블러)는 prebuilt `opencut-wasm` 셰이더를 쓰고 GPU가 없으면 효과를 건너뛴다. 그래서 새 영상 효과는 T4.3에서 경로를 먼저 정한다.

| ID | 작업 | 상태 | 선행 | 비고 |
|---|---|---|---|---|
| T4.1 | 주석 그래픽: 화살표·직선·곡선 화살표, 말풍선(둥근/타원/생각), AI `add_graphic`/`update_graphic` | done | T2.5 | D-028. 도형 패널·속성 패널 재사용, 렌더 크기 비례 선 굵기. 단위 390·E2E 40 |
| T4.2 | 자유 그리기(펜·형광펜·지우개) 그래픽 객체 | done | T4.1 | D-031: 미리보기 그리기 모드, 획마다 undo 1단계, 재생 위치의 "그리기" 클립에 누적, 2048px 원본, 획 기준 선택 영역. 단위 411·E2E 43 |
| T4.3 | 영상 효과 경로 결정 + 모자이크(픽셀화)·색 보정(밝기/대비/채도) | done | — | D-029: Canvas 2D 클립 효과 경로. 영역 모자이크·색 보정, AI `apply_effect`/`remove_effect`, 효과 패널이 미리보기를 가로채던 기존 버그 수정. 단위 398·E2E 41 |
| T4.4 | 전환 효과(크로스페이드·페이드 투 블랙) | done | T4.3 | D-030: 들어오는 클립에 `transitionIn` 저장, 클립 시간 불변(앞 클립 꼬리 연장·마지막 프레임 유지). 전환 패널·블렌딩 탭·타임라인 표시·AI `set_transition`. 단위 405·E2E 42 |
| T4.5 | BGM 덕킹(말소리 구간에서 배경음 자동 감소) | done | T3.6, T3.7 | D-032: 음악을 뺀 믹스다운에서 소리 구간을 찾아 음악 클립에 볼륨 키프레임(감소량·attack·release)을 Command 1개로 작성. 오디오 탭 "덕킹" + `duck_music` job. 단위 418·E2E 44 |
| T4.6 | 효과음 라이브러리·삽입(로컬, 라이선스 확인된 소스만) | done | — | D-033: 코드로 합성한 효과음 12종(외부 녹음·다운로드 없음). 사운드 패널 "기본 효과음" 탭(검색·미리 듣기·추가), AI `list_sound_effects`/`add_sound_effect`. 단위 423·E2E 45 |
| T4.7 | TTS 나레이션 Provider(선택형) | done | T2.6 | D-034: 로컬 서버 `/api/tts`(TTS_COMMAND → 시스템 엔진 → 선택형 유료 API), 나레이션 job이 WAV를 미디어+클립으로 Command 1개 삽입. 사운드 패널 "나레이션" 탭, AI `generate_narration`. 단위 432·E2E 46(가짜 엔진) |
| T4.8 | 얼굴·객체 감지·추적 그래픽/모자이크 | done | T4.3 | D-035: YuNet(MIT) 얼굴, YOLOS-tiny(Apache-2.0) 객체, 기기 내 추론, IoU 추적, 키프레임 모자이크. 클립 "블렌딩" 탭·AI `track_objects`/`apply_tracked_mosaic`. 단위 440·E2E 47(+실모델 1 선택). 추적 그래픽은 후속 |

## Phase 5 — Intelligent Editing

| ID | 작업 | 상태 | 선행 | 비고 |
|---|---|---|---|---|
| T5.1 | 로컬 장면 전환 감지·대표 이미지 목록·검토 후 분할 | done | T4.8 | D-036. 기존 프레임 디코더·공간 색 분포 비교, UI/MCP job·변경 보호·한 번 undo 분할. 단위 446·E2E 49(+1 skip) |
| T5.2 | 승인한 대표 프레임의 AI 이미지 조회 경로 | done | T5.1 | D-037. 분석별 UI 동의/철회, MCP image·내장 API 멀티모달 전달, stale 자동 철회·채팅 재전송 차단, 3장/640px/400k base64 제한. 단위 451·E2E 50(+1 skip) |
| T5.3 | Vision 내용 분석·설명 자막·분석 결과 저장 | done | T5.2, T3.4 | D-038. 사용 중인 AI 클라이언트가 승인 프레임을 보고 `save_visual_descriptions`로 원본 초·모델·신뢰도 구조화 저장(스키마 v29, 백업 포함·v28 백업 가져오기). 블렌딩 탭 검토·자막 넣기 undo 1단계. 단위 456·E2E 51(+1 skip) |
| T5.4 | 하이라이트·불필요 구간 탐지·복합 편집 계획 | done | T5.3, T2.9 | D-039. 로컬 근거(혼합 음량 무음, 대본 머뭇거림·반복, 화면 설명 검색어 하이라이트)를 이유·점수와 함께 제안 → 제거/하이라이트만 남기기 편집 계획 미리보기·undo 1단계·rollback. 자막 패널 "편집 제안"·AI 도구 4개. 단위 462·E2E 52(+1 skip) |
| T5.5 | 편집 스타일 프리셋 저장·적용 | done | T2.9 | D-040. 텍스트/모양(불투명도·블렌드·효과)/배치/오디오 그룹, 브라우저 사용자 라이브러리(최대 50), 클립 타입별 적용 검증·여러 클립 undo 1단계. 속성 패널·AI 도구 4개. 내장 채팅 도구 상한 64→128 수정. 단위 466·E2E 53(+1 skip) |
| T5.6 | 쇼츠 구성(세로 캔버스·하이라이트·자막) | done | T5.4, T5.5 | D-041. 프로젝트+미디어 복사 후 복사본만 1080×1920 변환(undo 1단계), 하이라이트 남기기, contain+흐린 배경/cover, 텍스트·PiP 비율 유지. 미리보기 흐린 배경 누락 버그 수정 |

## Phase 6 — Optimization & Release

| ID | 작업 | 상태 | 선행 | 비고 |
|---|---|---|---|---|
| T6.1 | 성능 기준선(긴 미디어·많은 클립)·프레임 정확도 | done | T5.6 | D-042. `bun run test:perf`, docs/PERFORMANCE.md. 이동 후 옛 프레임·WebM 프레임 건너뜀·출력 마지막 프레임 누락 수정, frame-accuracy E2E |
| T6.2 | 많은 클립 타임라인 렌더링 최적화 | done | T6.1 | D-043. 보이는 범위±1화면만 마운트(선택·드래그·드롭 대상 유지). 600 클립 첫 렌더 634→88ms, 편집 왕복 61→19ms, 힙 173→47MB |
| T6.3 | 프록시 미디어(고해상도 미리보기용 사본, 출력은 원본) | done | T6.1 | D-044. 1080p 초과 자동, 720p VP8(WebCodecs), OPFS·백업 제외, 미리보기 토글. K-054 |
| T6.4 | 비정상 종료 복구 흐름 | done | — | D-045. 저장 상태 표시·실패 재시도, 숨김/닫힘/프로젝트 전환 시 즉시 저장, 미저장 종료 알림, 다중 탭 경고. K-055 |
| T6.5 | MP4/H.264·이미지·고해상도 가져오기/출력·A/V 싱크 회귀 | done | T6.1 | `av-sync.e2e.ts`(1080p60, MP4/WebM/재가져오기, 싱크 ≤1.5ms), `high-res.e2e.ts`(4K PNG·4K MP4). 실제 카메라 파일·VFR·HEVC는 UNVERIFIED(K-056) |
| T6.6 | GPU(WebGPU) 경로 검증·폴백 안내 | done | T6.1 | D-046. GPU 없을 때 멈춤 버그 수정(Canvas 2D 대체 컴포지터), 경로 판별·소프트웨어 표시, `gpu-fallback.e2e.ts`. 하드웨어 WebGPU는 UNVERIFIED(K-057) |
| T6.7 | 사용자 문서(로컬 실행·기능 안내) | done | T6.1~T6.6 | `docs/USER_GUIDE.md`. 설치 패키지는 범위 제외(D-009) |

장면 후보는 의미를 해석한 장면 설명이 아니다. 대표 이미지를 AI에 전달하는 경로는 T5.2이며, 구조화된 내용 분석·설명 자막 생성/저장은 T5.3에서 구현한다. Phase 6은 DEVELOPMENT_PLAN 순서다.
