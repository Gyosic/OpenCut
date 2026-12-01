# 단계별 개발 계획

세부 작업과 의존성은 [TASKS.md](TASKS.md), 진행 현황은 [PROGRESS.md](PROGRESS.md)에 있다.

## 진행 원칙

- 기존 classic 기능을 먼저 검증하고 유지한다. 신규 기능은 기존 Command 체계 위에 쌓는다.
- 각 작업은 구현 → 테스트(타입 검사, 단위, 빌드, 가능하면 E2E) → 문서 갱신 → 커밋 순서로 닫는다.
- 외부 비용, 업로드, 원격 Push, 파괴적 작업은 사용자 승인 후에만 한다.

## Phase 0 — Repository Audit ✅

저장소 분석, 빌드 검증, 라이선스 검토, 기능 매트릭스, 아키텍처 결정(D-001~D-008).

## Phase 1 — Editor Foundation

목표: classic 편집기를 안정적으로 독립 실행하고 한국어 사용 기반을 마련한다.

1. classic 복원과 독립 빌드 (완료)
2. Playwright 브라우저 E2E 하네스와 추가 검증(T1.2/T1.7 완료): 가져오기·분할·삭제·재열기, 양쪽 트림·재생, MP4/WebM 출력 파일 검증
3. 한국어 STT 언어 추가, 자막 기본 폰트 한글 확인
4. i18n 기반(ko/en)과 편집기 셸 한국어화(T1.4 완료). 상세 패널·대화상자는 T1.8에서 점진 진행
5. 프로젝트 파일 내보내기/가져오기(T1.5 완료, `.opencut` 미디어 포함 백업·이동). 외부 자산/폰트·대용량은 제한이 있고 비정상 종료 복구 확인은 남아 있다(K-022/K-023)
6. ~~Electron 셸 PoC~~ — 하지 않음 (D-009, 로컬 웹앱으로 실행)

## Phase 2 — AI Agent Foundation

목표: 수동 편집과 같은 명령 체계를 쓰는 대화형 편집.

1. 에이전트 도구 계층 `src/agent/`: 스키마(zod), 검증, 초↔tick 변환, 결과 직렬화
2. `AgentTransactionCommand`(롤백)와 프로젝트 revision(충돌 감지)
3. 조회 도구: 프로젝트, 타임라인, 미디어, 선택, 재생 헤드
4. 편집 도구: 분할, 트림, 구간 삭제(리플), 이동, 복제, 배속, 변형, 트랙, 텍스트/자막, 볼륨, undo/redo
5. Provider 추상화: LLM 인터페이스, Anthropic, OpenAI 호환(OpenAI/Ollama/LM Studio), 서버 프록시 라우트, 키 관리
6. 에이전트 루프(도구 호출 반복, 취소, 진행률)
7. AI 채팅 패널 UI, 작업 이력, 편집 계획 미리보기 후 적용
8. 모델·연결·계정 설정(T2.12): Claude/Codex 구독 로그인·연결 해제, 이메일·구독 정보, API provider·모델 선택. 키 입력은 서버 `.env.local` 유지(D-005/D-019).

## Phase 3 — Subtitle & Audio Intelligence

단어 타임스탬프(Whisper word-level), 자막 편집 패널, SRT/VTT 내보내기, VTT 가져오기, 대본 기반 편집, 무음 감지(Web Audio RMS → Silero VAD 검토), 음량 정규화, 페이드, 인식 결과 캐싱.

## Phase 4 — Graphics & Effects

자유 그리기·화살표·말풍선 그래픽 객체, 모자이크(픽셀화) 효과, 색 보정 효과, 전환 효과, 효과음 라이브러리, BGM 덕킹, TTS Provider, 얼굴/객체 감지·추적(D-007).

## Phase 5 — Intelligent Editing

장면 감지, 대표 프레임 + Vision 분석, 분석 결과 저장 스키마, 하이라이트/불필요 구간 탐지, 복합 편집 계획, 스타일 프리셋, 쇼츠 생성.

## Phase 6 — Optimization & Release

성능(대용량·장시간), 프록시, GPU 검증, 회귀 테스트, 로컬 실행·사용자 문서. 설치 패키지는 D-009에 따라 현재 범위에서 제외한다.
