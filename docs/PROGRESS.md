# 진행 상황

최신 항목을 위에 추가한다.

## 2026-12-01 — T3.6 로컬 RMS 무음 감지·검토·제거

- 자막 패널의 **무음 편집**에서 혼합 타임라인 음량을 로컬 RMS로 분석한다. threshold(dBFS), 최소 무음 길이, 발화 주변 보존을 조절하고 후보를 개별 선택한다. 기존 waveform RMS 계산을 재사용하고 128창씩 나눠 처리·취소를 확인한다. 음성 VAD가 아님을 안내한다(D-026).
- 프로젝트/씬/revision을 추출·디코딩·분석 후 검사해 오래된 결과를 거부하고 설정 변경 시 이전 후보를 지운다. 선택 후보는 기존 계획/PlanCard로 검토·전 트랙 구간 제거·한 번 undo/직후 복원한다. 자동으로 삭제하지 않는다. 새 의존성/저장 스키마 변경은 없다.
- 반복 분석에서 자원을 누적하지 않도록 혼합 오디오 디코딩 AudioContext를 finally에서 닫는다. 음성 자막/소스 전사·계정/편집/출력 기존 회귀도 통과했다.
- 검증: 단위·통합 **368/368**(50개 파일), 전체 E2E **37/37**(프로덕션 빌드 포함), 타입 검사·환경 변수 설정 없는 별도 빌드 통과, lint 오류 0(기존 경고 16/info 4), `git diff --check` 통과. 신규 E2E는 모의 모델 없이 실제 WAV 디코딩/RMS로 조용한 꼬리 감지·후보 선택·미리보기 무변경·제거/원상 복원·stale/설정 변경 보호를 확인했다.
- 제한(K-036): 음악/노이즈/작은 목소리의 구분은 못하며 기본값으로 정확도를 보장하지 않는다. 분석 목록은 500개, 한 계획은 50구간까지다. 장시간 디코딩/정밀 음성 VAD는 미검증이다. 처음 생성한 전사/무음 상태는 탭/로컬 저장 범위로 구분한다.
- 다음: T3.7 음량 정규화·페이드. 프레임/Vision 설명 자막은 Phase 5 순서를 유지한다.

## 2026-12-01 — T3.5 대본 단어 선택 기반 구간 삭제·복원

- 소스 대본에서 클립 하나를 선택하고 단어를 골라 삭제 계획을 미리 본다. 연속 단어 사이 쉼은 묶고 비연속 선택은 별도 구간으로 만든다. 현재 매핑에서 사라진 단어는 거부한다. 같은 원본의 다른 반복 배치를 자동 선택하지 않는다(D-025).
- 기존 편집 계획/PlanCard와 remove_time_range를 재사용한다. 오른쪽 구간부터 모든 트랙을 같은 길이만큼 제거·당겨 싱크를 유지한다. 명시적으로 적용하면 한 번 undo되며 직후 되돌리기로 원상 복원한다. 이후 편집이 있으면 rollback을 거부해 나중 편집을 잃지 않는다.
- 계획이 다른 씬에서 적용될 수 있는 경계도 보완했다. 메모리 계획에 sceneId를 붙이고 목록·헤더·조회·적용을 같은 씬으로 제한한다. 저장 스키마/의존성 변경은 없다. 대본 화면은 내부 도구 이름 대신 시간 구간과 길이 변화를 표시한다.
- 검증: 단위·통합 **364/364**(49개 파일), 전체 E2E **35/35**(프로덕션 빌드 포함), 타입 검사·환경 변수 설정 없는 별도 빌드 통과, lint 오류 0(기존 경고 16/info 4). 브라우저에서 실제 영상+WAV의 동일한 0.3초 제거(영상 3.7초/오디오 2.7초)·미리보기 무변경·원래 ID/시간/단어 선택 복원을 확인했다. 원본 전사는 유지한다.
- 제한(K-035): 복원은 직후 rollback 또는 순차 undo이며 이후 편집을 유지한 임의 단어 재삽입은 아니다. 처음 500단어·최대 50개 분리 구간 UI다. 실제 한국어 발음/장시간 품질은 K-031 범위로 남는다.
- 다음: T3.6 로컬 RMS 무음 감지·미리보기·제거, 이후 T3.7 음량 정규화·페이드. Vision은 Phase 5 순서 유지.

## 2026-12-01 — T3.4 AI 전사 조회·자막 생성·장시간 작업

- `transcribe_media`, `generate_subtitles`, `get_transcription_job`, `get_transcript`, `cancel_transcription_job`을 추가하고 MCP 정의를 재생성했다. 새 `job` 종류는 작업 ID를 즉시 반환해 MCP 요청 시간 제한을 넘는 로컬 모델 인식을 지원한다(D-024).
- UI/MCP가 공유하는 TranscriptionJobs: 작업 1개·최근 10개, 프로젝트/씬 이탈·30분 제한·명시적 취소. 자막 패널에서 진행/완료/실패와 취소를 표시하며 채팅 중지/초기화도 분석을 취소한다. 소스 분석 UI도 같은 관리자를 사용한다.
- 자막 완료 때 시작 프로젝트/씬·revision을 다시 확인하고 기존 원자적 Command 트랜잭션으로 자막을 한 번에 추가한다. 수동 편집·취소·빈 매핑이면 자막을 추가하지 않는다. 전사는 최대 500단어씩 소스/현재 매핑을 조회한다. 프레임 해석 기능이 아니라 음성 인식임을 도구/모델 지침에 명시한다.
- 검증: 단위·통합 **361/361**(48개 파일), 전체 E2E **34/34**(프로덕션 빌드 포함), 타입 검사·환경 변수 설정 없는 별도 빌드 통과, lint 오류 0(기존 경고 16/info 4), `git diff --check` 통과. MCP 시작/조회/완료/페이지 전사·undo/redo·stale 보호·취소와 기존 UI 전사/캐시·계정·편집·출력 회귀를 확인했다. 실제 모델 추론은 기존 T3.1 영어 확인 외 추가하지 않았다.
- 제한(K-034): 작업 상태/ID는 탭 메모리이며 새로고침 후 소스 캐시를 다시 불러와야 한다. 실제 LLM의 장시간 응답 품질은 미검증이다. 소스 캐시/모델 품질 범위는 K-031/K-033.
- 다음: T3.5 대본 기반 구간 삭제·복원. Vision 설명 자막은 Phase 5 순서를 유지한다.

## 2026-12-01 — T3.3 소스별 전사 저장·캐시·타임라인 매핑

- 자막 패널의 **소스 대본과 캐시**에서 원본 미디어를 선택해 분석/불러오기·재분석·원본 단어 시간 확인·현재 타임라인 자막 생성을 제공한다. 모델/언어는 기존 선택을 공유하고 인식 작업 중 중복 실행을 막는다. 실제 영상/오디오 디코더와 native mono 다운믹스를 재사용하며 생성한 AudioContext를 닫는다.
- 프로젝트별 별도 IndexedDB 스토어 v1에 원본 SHA-256·미디어 ID·모델/인식 파이프라인 버전·요청 언어로 저장한다. 새 File/새로고침에서도 같은 바이트의 전사를 재사용하고, 손상/구버전/다른 내용·모델·언어는 다시 분석한다. 취소한 인식은 결과를 적용하지 않는다(D-023).
- 소스 시간을 트림·배속·반복 배치에 맞춰 사상하고 음소거/분리된 원음을 제외한다. 결과 자막은 현재 클립 경계에 맞춰 Command로 넣고 한 번 undo/redo한다. 소스 분석은 history/revision을 바꾸지 않는다. 프로젝트 스키마 v28/백업 형식/의존성은 유지하며 캐시는 백업에서 제외한다.
- 검증: 단위·통합 **356/356**(47개 파일), 전체 E2E **32/32**, 타입 검사·환경 변수 설정 없는 별도 빌드 통과, lint 오류 0(기존 경고 16/info 4). 브라우저에서 실제 WAV 디코딩·IndexedDB 저장·2배속 매핑·자막 생성/undo·새로고침 캐시 적중(Worker 초기화 0회)·강제 재분석·취소/재시도를 검증했다. 소스 패널 스크린샷 확인. 인식 Worker는 모의이며 실제 모델 품질 범위는 K-031이다.
- 제한(K-033): 캐시는 백업에 포함되지 않고 파일 전체 해시의 대용량 메모리/장시간 성능은 미검증이다. Hub main 가중치 갱신은 자동 감지하지 않으며 재분석/배포 버전 증가로 무효화한다. 경계를 걸친 단어는 시간만 자른다. 정리 실패 캐시는 남을 수 있다.
- 다음: T3.4 AI 전사 조회·자막 생성 도구와 장시간 작업 상태·취소·revision 보호.

## 2026-12-01 — T3.2 자막 트랙 편집과 SRT/VTT 교환

- 자막 패널에서 텍스트 트랙을 골라 내용·시작/끝 시간·삭제와 해당 시점 이동을 제공한다. 가져오기/음성 생성 직후 새 트랙을 선택한다. 수정·삭제는 기존 Command를 사용하며 잘못된 입력/no-op은 history를 늘리지 않는다. 입력 초안과 undo/redo·외부 편집을 동기화한다(D-022).
- VTT 가져오기(BOM/CRLF·식별자·짧은/긴 시간·NOTE), SRT/VTT 내보내기(선택 트랙·현재 시간·밀리초·한글/여러 줄·리터럴 태그 이스케이프). 파일 읽는 동안 편집하면 결과를 버린다. 기존 ASS 가져오기를 유지하며 새 의존성/저장 스키마 변경은 없다.
- 검증: 단위·통합 **351/351**(46개 파일), 전체 E2E **30/30**(프로덕션 빌드 포함), 타입 검사·별도 환경 변수 설정 없는 빌드 통과, lint 오류 0(기존 경고 16/info 4). 신규 브라우저 테스트에서 수정·undo/redo·삭제·저장 후 재열기·실제 파일 다운로드·잘못된 입력/트랙 격리를 확인했다. 로컬 모의 서버/CLI는 샌드박스 제한 후 허용된 실행으로 전체 재검증했다.
- 제한(K-032): VTT 고급 스타일·배치·인라인 강조는 평문 처리하며 경고한다. 내보내기는 내용/시간 중심이다. 대량 자막 폼 성능은 미검증이다.
- 다음: T3.3 소스별 전사 저장·캐시·타임라인 매핑. 사용자가 단계별 푸시를 명시적으로 승인했다. 사용자 미추적 파일 2개는 제외한다.

## 2026-12-01 — T3.1 단어 시간 기반 로컬 음성 자막

- 사용자 요청대로 개발 순서를 유지해 Phase 3 첫 작업을 완료했다. 화면 동작을 해석하는 Vision 설명 자막은 Phase 5에 유지한다. Phase 3의 의존성을 T3.1~T3.7로 구체화했다.
- 자막 패널에서 Whisper 모델·언어 선택, 단계별 진행 상태·취소를 제공한다. 단어 실제 시간·휴지·문장부호에 따라 자막을 묶고 다음 발화나 오디오 끝을 넘기지 않는다. 모델 재사용·동시 인식 거부·취소/실패 후 재시도를 지원한다.
- 혼합 오디오 추출부터 프로젝트·씬·revision을 고정해 인식 중 편집/프로젝트 전환 시 결과를 버린다. 자막 삽입은 기존 트랜잭션 Command로 한 번 undo/redo되며 중간 실패는 전체 롤백한다. 단어 데이터는 메모리에만 있고 저장 스키마/의존성은 변경하지 않았다(D-021).
- 실제 실행에서 기존 Whisper 모델의 cross_attentions 누락 오류를 확인해 단어 시간 지원 `_timestamped` 모델로 교체했다. Tiny q4 CPU로 공개 영어 약 11초 샘플을 인식해 22단어와 시간(첫 0.30–0.70초, 마지막 10.10–10.76초)을 확인했다. 사용자 영상 업로드나 유료 API 호출은 없다.
- 검증: 단위·통합 **344/344**(45개 파일), 전체 브라우저 E2E **28/28**(프로덕션 빌드 포함), 타입 검사 통과, lint 오류 0(기존 경고 16/info 4), 별도 환경 변수 설정 없는 프로덕션 빌드 성공. 샌드박스의 Inter 다운로드 차단 후 네트워크 허용 빌드로 재검증했다(K-021).
- 제한(K-031): 브라우저 E2E는 모의 인식 Worker와 실제 오디오 추출/편집 경로를 검증한다. 한국어·다른 모델·브라우저 실제 추론/WebGPU·장시간 품질은 미검증이다. 오디오 추출/디코딩 취소는 await 뒤 결과를 버리는 방식이며 모델 인식은 Worker를 종료한다.
- 다음: **T3.2 자막 트랙 편집과 SRT/VTT 교환**, 이후 T3.3 소스 전사 저장·캐시, T3.4 AI 전사/자막 도구. 현재 AI 채팅에서 `get_transcript`/`generate_subtitles`를 쓸 수 있다고 보고하지 않는다.

## 2026-12-01 — T2.13 헤더 AI 계정 메뉴와 Codex 로그인 후 연결 수정

- 사용자 요청: 구독 연결을 헤더로 분리하고, 기기 코드 입력 후 Codex가 연결되지 않는 문제를 확인했다.
- 실제 `localhost:3000/api/agent/config`는 Codex authenticated·계정 이메일 있음으로 응답했다. 공식 CLI 로그인 로그에도 OAuth 교환 성공 기록이 있었다(토큰·이메일·인증 URL은 출력하지 않음). 인증 상태 자체와 별도로 기존 화면은 성공 후 채팅 대상을 Claude에 남기고, 이미 로그인한 계정에도 재로그인을 요구했다. 채팅 탭 안에 인증 컴포넌트가 있어 자산 탭 전환으로 인증 요청이 취소될 수도 있었다.
- **헤더 AI 계정**(`runner/agent-accounts-button.tsx`): 계정 이메일·구독·로그인·로그아웃·다시 확인을 별도 native dialog로 옮겼다. 이미 로그인한 계정은 “Claude/Codex 연결”, 선택된 계정은 “사용 중”으로 구분한다. 채팅에는 연결·모델 선택만 남긴다(D-020).
- **로그인 완료**: CLI 완료 후 최신 계정 상태까지 확인해 대상 CLI를 선택하고 새 대화를 시작한다. 기존 계정은 재로그인 없이 연결한다. 인증 컴포넌트는 헤더에 계속 유지해 설정창 닫기·자산 탭 변경으로 인증을 취소하지 않는다. 명시적 취소·편집기 이탈은 중단한다.
- **공유 상태**(`connection-store.ts`): 헤더와 채팅의 계정·인증 진행 상태를 공유하고 창 포커스 복귀·설정창 열기·인증 완료 시 갱신한다. 이전 상태 조회가 진행 중이면 인증 완료 후 새 조회를 이어서 실행해 오래된 signed_out 응답으로 덮이지 않게 한다. 일시적인 상태 조회 실패로 인증 컴포넌트를 제거하지 않는다. BUSY/시간 초과 안내도 구분했다.
- 검증: 단위·통합 **330/330**(42개 파일), 전체 E2E **26/26**(프로덕션 빌드 포함), 테스트용 CLI 설정 없는 별도 빌드 성공, 타입 검사 통과, lint 오류 0(기존 경고 16/info 4), `git diff --check` 통과. E2E에서 기존 로그인 재사용 시 인증 엔드포인트 0회, 헤더 로그인 → 계정 갱신 → 채팅 Codex 선택, 창 닫기·미디어 탭 전환 중 인증 완료, 기기 코드 표시·취소·BUSY 및 중첩 로그아웃 확인창 Esc를 검증했다. 헤더 화면 스크린샷 확인.
- 실제 계정은 로그아웃하거나 다시 인증하지 않았다. 현재 계정 조회만 했으며 유료 모델 호출도 없다. 실제 새 OAuth 절차와 모델 턴의 미검증 범위(K-028/K-013)는 유지한다.

## 2026-12-01 — T2.12 AI 연결·모델·구독 로그인·계정 관리

### 저장소·문서 대조와 우선순위

- AGENTS/CLAUDE, PRD/ARCHITECTURE/DEVELOPMENT_PLAN/TASKS/PROGRESS/DECISIONS/KNOWN_ISSUES 및 설계·검증 문서를 실제 `apps/editor` 코드와 대조했다. 추적 파일은 깨끗했고 사용자 파일 `writing-block.md`, `continue-promt.md`만 미추적이었다. 두 파일은 수정/커밋하지 않는다.
- Phase 2의 도구·루프·채팅·계획은 완료됐지만 DEVELOPMENT_PLAN의 모델 설정 화면은 TASKS에 빠져 있었고, 현재 구독 채팅은 Claude CLI만 지원했다. 브리지의 “연결됨”도 AI 앱 로그인/모델을 뜻하지 않았다. 사용자 우선순위에 따라 T2.12를 추가하고, 후속 요청인 화면 구독 로그인·연결 해제·연결 계정 표시까지 묶었다.

### 구현 (D-019)

- **AI 채팅 → 연결·계정·모델 설정**: Claude/Codex 계정 이메일·구독 종류, 공식 CLI 구독 로그인·취소·확인 후 로그아웃, 연결 다시 확인. 설정은 접을 수 있으며 현재 계정·선택 모델은 채팅 위에 남는다. ko/en.
- **모델 선택**: Claude/Codex/API provider 선택, 기본 모델·후보·직접 ID. API 요청과 CLI `--model`까지 전달한다. 연결·모델 변경과 성공한 계정 변경 시 대화·CLI 세션을 초기화하며, 인증 취소/실패는 대화를 지우지 않는다. 프로젝트 편집 데이터와 저장 스키마는 그대로다.
- **Codex 구독 채팅**: 공식 `exec --json`/resume, opencut MCP 편집. 사용자 config/rules 제외, read-only sandbox, shell/image/apps/다중 에이전트/web 비활성, ChatGPT 로그인 강제. 기존 Claude 실행기·중단·시간 제한과 프로세스 전역 실행 슬롯을 공유한다.
- **계정 조회**: Claude `auth status --json`, Codex app-server `account/read(refreshToken:false)`. 이메일·구독만 반환하며 키/토큰/자격 증명 파일을 직접 읽지 않는다. API-key-only 로그인을 구독으로 오인하지 않는다. config는 loopback/same-origin·no-store.
- **화면 인증**: `/api/agent/cli/auth`가 공식 `claude auth login --claudeai` 또는 `codex login --device-auth`를 실행하고 공식 인증 URL/기기 코드만 전달한다. 로그아웃은 공용 CLI 계정에도 영향을 줌을 명시하고 native dialog로 확인한다. 인증 중 채팅 실행은 다른 API 라우트에서도 BUSY로 거부한다.
- **외부 MCP 구분**: clientInfo.name을 호출 메타데이터로 전달해 헤더에 “최근 MCP 호출 앱”으로 표시한다. 외부 앱의 계정·모델은 MCP가 제공하지 않으므로 외부 앱에서 관리한다.
- **발견·수정한 결함**: native 로그아웃 확인창의 Esc를 전역 편집 단축키가 가로채는 것을 E2E로 재현했다. 기존 `useOverlayOpenChange`를 재사용해 창이 열린 동안 편집 단축키를 막고 Esc 닫기·취소·확인 후 로그아웃을 모두 검증했다. 좁은 패널의 버튼은 줄바꿈한다. 새 의존성 없음.

### 검증

- `bun test`: **328/328**, 41개 파일. 인증/계정·모델 선택, 실패·취소·시간 초과·동시 실행, API 서버 모델 반영, MCP 호출 앱 식별 포함.
- `bun run test:e2e`: **24/24**(프로덕션 빌드 포함). 신규 `agent-account` 2개, `agent-selection` 2개. 기존 편집·undo·출력·백업·i18n 회귀 통과. 최종 채팅 화면 스크린샷 확인.
- `bun run typecheck` 통과. `bunx biome lint src scripts e2e test` 오류 0(기존 경고 16/info 4). `git diff --check` 통과. 테스트용 CLI/서비스 설정 없는 별도 `bun run build`도 성공(`apps/editor/.env.local` 없음).
- 실제 설치 Claude/Codex 모두 **authenticated + 이메일/구독 메타데이터 제공**을 공식 CLI로 확인했다. 이메일 원문·토큰은 로그에 기록하지 않았다. 실제 모델 호출·계정 로그인/로그아웃은 실행하지 않았다.

### 제한·다음 작업

- **K-028**: 실제 OAuth는 미검증이며 공식 CLI 설치·Codex 기기 인증 허용·Claude 로컬 콜백 환경에 영향을 받는다. 테스트는 모의 CLI/모의 인증을 사용했다. **K-029**: 모델 후보는 권한 목록이 아니고 Codex의 실제 기본 응답 모델 ID 자동 조회는 없다. 실제 유료 API는 K-013대로 미검증이다.
- 이후 우선순위는 Phase 3 자막·대본 작업 세분화(단어 타임스탬프 → 자막 편집/SRT·VTT → 대본 편집)다. K-001 잔여 E2E와 K-021 오프라인 폰트 빌드는 별도 보완으로 남는다.

## 2026-12-01 — 편집기 채팅의 Claude CLI(구독) 모드

### 완료

- `POST /api/agent/cli/turn`: 사용자 `claude`를 `-p --output-format stream-json`으로 실행해 NDJSON 이벤트(session/text/tool_use/tool_result/done/error)로 전달. opencut MCP만, 내장 도구 없음, 사용자 hooks·플러그인 미적용, 빈 임시 폴더, 키 환경변수 제거, `--resume`으로 대화 이어가기, 단일 실행·10분 제한·중단 시 종료. 루프백·같은 출처 요청만(D-018).
- `/api/agent/config`에 `cli.available`. 채팅 패널: API 키가 없으면 CLI 모드 자동 선택, 둘 다 있으면 선택 상자, 진행 중 도구 "…" 표시, 오류·중지 안내. ko/en.
- `test/fake-claude.ts`: 테스트용 CLI(실제 브리지로 편집). Playwright 웹서버가 이것을 `CLAUDE_CLI_PATH`로 사용.

### 검증

- `bun test` **315/315**(CLI 인자·키 제거·파서·실행/실패/중단/BUSY/시간 초과 7, 채팅 스토어 CLI 모드 2 추가).
- `bun run test:e2e` **20/20**(`agent-chat-cli.e2e.ts` 2개: 구독 모드 자동 선택 → 실제 브리지로 add_text → 세션 이어가기(resume) → Ctrl+Z, 중지 후 다음 메시지 실행). 스크린샷 확인.
- 실제 Claude CLI로 1회 확인: 구독 로그인으로 실행, opencut MCP 시작, `get_project_state`가 확인 창 없이 호출되고 결과가 스트림으로 전달됨(편집기를 띄우지 않아 EDITOR_DISCONNECTED가 정상 응답). 실제 편집기와 실제 CLI를 함께 쓴 대화는 사용자 확인이 필요하다.
- typecheck 통과, lint 오류 0.

### 제한

- **K-027**: 메시지마다 CLI 시작으로 느림, 구독 한도 사용, CLI 업데이트 영향, 약관 확인 필요.

## 2026-12-01 — Claude Code(CLI) MCP 등록 스크립트

- `bun run mcp:claude`(`scripts/register-claude-mcp.ts`): bun과 서버 스크립트 절대 경로로 `claude mcp add --scope user`를 실행한다. `--local`, `--print`, `OPENCUT_URL`(루프백만) 지원. 같은 범위의 기존 항목은 교체. 인자 생성은 `src/agent/mcp/claude-cli.ts`, 단위 테스트 2개.
- 이 PC에서 user 범위로 등록하고, 저장소 밖 폴더에서 `claude mcp get opencut`이 "User config · ✔ Connected"임을 확인했다. 기존 local 범위 등록은 그대로 둔다.
- MCP_SETUP.md: CLI 등록, `claude -p` 일회 실행(`--allowedTools`), 무엇을 켜 두어야 하는지(편집기 서버+탭, AI 앱; MCP 서버는 앱이 자동 실행) 추가. `claude -p` 예시는 실제 실행하지 않았다(구독 사용량).
- 검증: typecheck, `bun test`, lint. UI 변경이 없어 E2E는 재실행하지 않았다.

## 2026-12-01 — T2.9 편집 계획 완료

### 완료

- **도구 6개** (`src/agent/plans/`, D-017): `create_edit_plan`(시험 실행 미리보기), `preview_edit_plan`, `list_edit_plans`, `apply_edit_plan`(한 트랜잭션·undo 1단계, 미리보기 이후 변경 시 STALE_REVISION), `rollback_edit_plan`(가장 최근 편집일 때만), `discard_edit_plan`. MCP 도구는 23개(+ `apply_edit_batch`)로 재생성했다.
- **레지스트리**: 배치 준비/명령 생성을 분리하고 `previewEditBatch`(CommandManager 밖 실행 후 롤백), `register`, `executeEditBatch`의 `onCommand` 추가. `CommandManager.peekUndo/peekRedo` 추가.
- **검토 UI**: 헤더 AI 버튼에 검토 대기 개수 배지, 팝오버 "편집 계획" 영역(단계·근거·삭제/추가/변경 요약·길이 전후, 적용/버리기/다시 미리보기/되돌리기). ko/en.
- **AI 지침**: 삭제·구간 제거·3개 초과 편집은 계획 → 미리보기 요약 → 동의 후 적용(시스템 프롬프트와 MCP 지침).

### 검증

- `bun test` **304/304 통과**(편집 계획 9개: 미리보기 무변경, 적용·되돌리기, Ctrl+Z 1단계와 상태 추적, STALE 후 재미리보기, 잘못된 단계 위치, 이후 편집 시 되돌리기 거부, 중복 적용·초안 삭제·프로젝트 분리, 호출자 revision, 적용 중 실패 무변경). 시험 실행 롤백 제거, 미리보기 revision 검사 제거, 되돌리기 최상단 검사 제거의 세 가지 변형을 모두 테스트가 잡는 것을 확인했다.
- `bun run test:e2e` **18/18 통과**(프로덕션 빌드 포함). `edit-plans.e2e.ts`: MCP 브리지로 계획 제안 → 타임라인·revision 불변, 배지 1 → 팝오버에서 적용 → 되돌리기, 그리고 오래된 계획의 STALE_REVISION(MCP·UI 모두) → 다시 미리보기 → 적용. 스크린샷 확인.
- `bun run typecheck` 통과, `bunx biome lint src scripts e2e` 오류 0(기존 경고 16/info 4).

### 사용법 (MCP)

- Claude Desktop/Code에서 "앞 3초랑 10~12초 잘라줘"처럼 요청하면 AI가 계획을 만들어 요약을 보여 준다. "적용해"라고 답하거나 편집기 헤더 **AI** 버튼의 편집 계획에서 **적용**을 누른다. 되돌리기는 같은 곳의 **되돌리기** 또는 Ctrl+Z.

### 제한과 다음 작업

- **K-026**: 계획은 탭 메모리 한정, 사용 여부는 AI 지침, 타임라인 위 강조 없음.
- Phase 2 작업(T2.1~T2.11)이 모두 끝났다. 다음은 DEVELOPMENT_PLAN의 Phase 3(자막·대본·무음 감지)을 세분화하는 것이다. 그 전에 남은 보완으로 K-001 잔여 E2E, K-021 오프라인 빌드가 있다.

## 2026-12-01 — T2.7 에이전트 루프, T2.8 AI 채팅 패널 완료

### 완료

- **T2.7 `runAgent`** (`src/agent/runner/runner.ts`, D-016): 모델 턴 → 레지스트리 도구 실행 → 결과 전달 반복. 취소(AbortSignal), 반복 한도(12), 진행 이벤트, `max_tokens`/`refusal` 턴 도구 미실행, 모델이 본 revision 기준 STALE_REVISION 보호, 도구 결과 크기 제한, 예외 없이 상태 반환. `createHttpModelCaller`(`http-model.ts`)가 `/api/agent/turn` 오류 본문을 코드로 변환. 오래된 대화를 교환 단위로 자르는 `trimHistory`.
- **T2.8 채팅 패널** (`agent-chat-panel.tsx`, `chat-store.ts`): 자산 패널 첫 탭 "AI 채팅". Enter 보내기/Shift+Enter 줄바꿈(한국어 IME 조합 중 Enter 무시), 실행 중 중지 버튼, 도구 호출 줄(✎ 변경/· 읽기/✕ 실패+코드), 중지·한도·잘림·거절·오류 안내, 새 대화. provider가 없으면 `.env.local`과 MCP 사용을 안내하고 입력을 막는다. 도구 실행은 헤더 AI 활동 목록에도 기록. 프로젝트가 바뀌면 실행 취소·대화 초기화.
- 에이전트 오류 코드에 `CANCELLED` 추가. ko/en 문구 추가.

### 검증

- `bun test` **295/295 통과**(러너 12, HTTP 호출 4, 채팅 스토어·trimHistory 6 추가). 러너 테스트는 매 요청을 서버의 `modelTurnRequestSchema`로 검증한다. revision 규칙과 stop reason 규칙을 일부러 깨면 해당 테스트가 실패함을 확인했다.
- `bun run test:e2e` **16/16 통과**(프로덕션 빌드 포함). `agent-chat.e2e.ts`: provider 없음 안내, 모의 모델 턴으로 실제 add_text 실행 → 두 번째 요청에 실제 도구 결과 → 답변 표시 → Ctrl+Z로 제거, 대기 중 중지 시 revision 불변. 스크린샷 확인.
- `bun run typecheck` 통과, `bunx biome lint src scripts e2e` 오류 0(기존 경고 16/info 4).
- 실제 Anthropic/OpenAI 호출은 하지 않았다(K-013, 유료·키 없음).

### 제한과 다음 작업

- **K-013**: 실제 모델로 채팅 확인 필요. `apps/editor/.env.local`에 `ANTHROPIC_API_KEY`(또는 `OPENAI_API_KEY`+`OPENAI_MODEL`)를 넣고 `bun run dev` 후 "AI 채팅" 탭에서 확인.
- **K-024**: 대화는 세션 메모리 한정. **K-025**: AI 작업 중 수동 편집 시 STALE_REVISION 왕복.
- 다음 우선순위: **T2.9 편집 계획(create/preview/apply/rollback)**. 이후 K-001 잔여 E2E, K-021 오프라인 빌드.

## 2026-12-01 — T1.8 상세 화면 한국어화 완료

### 완료

- **번역 범위**: 속성 패널(탭 이름, 텍스트·변형·블렌딩·마스크·효과·속도·오디오·그래픽, 키프레임 버튼 툴팁, 블렌드 모드 17종), 자산 패널(미디어 목록·설정·효과음·스티커·자막), 타임라인(도구 모음, 요소/트랙 메뉴, 재생헤드, 북마크, 커브 프리셋), 온보딩, 프로젝트 정보·이름 바꾸기·삭제·단축키·저장소 보호·장면 삭제 대화상자, 모바일 안내, 피드백, 변경 사항 알림, 미리보기 메뉴, 색·글꼴 선택기, 프로젝트 목록, React 밖 매니저/스토어 토스트.
- **구조** (D-015): 상세 문구는 `src/i18n/catalog/detail.ts`에 두고 셸 카탈로그와 병합. `t(key, vars)` 자리표시자, 날짜 로캘(`formatDate({ date, locale })`), 컴포넌트 밖 토스트용 `translateActive`.
- **버그 수정**: 프로젝트 목록의 백업 버튼이 Provider 밖이라 항상 영어로 표시되던 문제. Provider를 루트 레이아웃으로 옮기고 locale prop을 제거했다.
- **접근성**: 타임라인 도구 모음 아이콘 버튼에 접근 이름(`aria-label`)이 없어 E2E가 찾지 못하는 것을 확인하고 툴팁과 같은 이름을 붙였다.
- 원본 CRLF 파일의 줄바꿈과 무관한 파일 포맷 변경은 되돌려 diff를 번역 변경으로 한정했다.

### 검증

- `bun run typecheck` 통과, `bun test` **273/273 통과**(i18n 7개 추가: 파트 간 키 중복, ko/en 키·빈 문구·자리표시자 일치, 영어 그대로 남은 한국어 문구 검사, 보간, 활성 로캘).
- `bunx biome lint src scripts e2e` 오류 0(기존 경고 16/info 4).
- `bun run test:e2e` **13/13 통과**(프로덕션 빌드 포함). 새 시나리오: 한국어로 텍스트 요소 선택 → "타이포그래피"·"변형" 탭·"요소 분할" 버튼 → 프로젝트 메뉴 "단축키" → "키보드 단축키"·"기본값으로 재설정" → `/projects`의 "모든 프로젝트", "프로젝트 백업 가져오기", "2026년 12월 1일 생성". 스크린샷으로 확인했다.
- 기존 E2E는 영어 로캘로 실행되어 영어 문구가 그대로 유지됨을 함께 검증한다.

### 제한과 다음 작업

- **K-009(축소)**: 효과/그래픽/마스크 정의의 파라미터 이름, 단축키 동작 설명, 마케팅 페이지, 기본 프로젝트 이름은 영어로 남는다.
- 다음 우선순위: **T2.7 내장 에이전트 루프**(`/api/agent/turn` 반복, 취소, 반복 한도, max_tokens/refusal 시 도구 미실행, 모의 서버 테스트. 실제 유료 호출은 사용자 승인 전 하지 않음) → **T2.8 채팅 패널**.

## 2026-12-01 — T1.5 미디어 포함 프로젝트 백업·복원 완료

### 완료

- **프로젝트 파일 백업/복원** (`src/project/archive/`, `project/components/project-archive-controls.tsx`, `ProjectManager.exportBackup/importBackup`)
  - 편집기 헤더의 **프로젝트 파일 → 프로젝트 백업 저장/가져오기**, 프로젝트 목록의 **Import project backup**에서 사용한다. ko/en을 지원하고 진행 중 버튼 비활성화·오류 표시·같은 파일 재시도를 제공한다.
  - `.opencut` v1 = 44바이트 헤더 + JSON manifest + 가져온 미디어 원본 바이트. 미디어 전체를 ArrayBuffer/base64로 복사하지 않고 Blob과 4 MiB 청크 SHA-256을 사용한다. 새 의존성 없음(D-014).
  - 비동기 해시 시작 전 현재 씬/프로젝트 스냅샷을 확보해 마지막 디바운스 저장을 기다리지 않아도 현재 편집을 백업한다.
  - 구조·버전·중복 ID·미디어 참조·전체 길이·manifest/미디어 무결성을 검증한 뒤 새 프로젝트 ID로 복원한다. 미디어를 모두 저장한 뒤 프로젝트를 등록하고 일반 저장 실패는 새 ID의 중간 데이터만 정리한다. 기존 프로젝트를 덮어쓰지 않는다.
  - 기존 프로젝트/미디어 저장 스키마는 v28 유지. 이미 정의된 `fps`, `hasAudio`가 저장·로드에서 빠지던 부분도 보완했다.
- **복원 과정에서 발견한 기존 결함 수정**
  - IndexedDB set/remove/clear가 요청 성공 때 완료되어 이후 커밋 실패를 놓치는 문제를 재현했다. 실제 transaction 완료/abort를 기다리도록 수정했다(회귀 테스트 6개).
  - 프로젝트를 전환해도 이전 프로젝트의 undo가 실행되는 문제를 E2E로 재현했다. 새 프로젝트 생성/다른 프로젝트 로드 경계에서 undo/redo·선택·재생 상태를 분리했다.
  - 기존 E2E의 첫 번째 파일 입력 선택자는 새 백업 입력과 충돌하므로, 미디어 입력과 `.opencut` 입력을 구분했다.
- 사용법·형식·제한: [PROJECT_BACKUP.md](PROJECT_BACKUP.md). ARCHITECTURE, DATA_MODEL, TASKS, FEATURE_MATRIX, TEST_PLAN, DECISIONS, KNOWN_ISSUES도 갱신했다.

### 검증

- `bun test`: **266/266 통과**, 32개 파일(기존 238 + 백업 22 + IndexedDB 회귀 6).
- 백업 단위 테스트: 편집/한국어/날짜/바이트 보존, 모든 기본 마스크·효과·이미지·그래픽·키프레임 보존, 청크 경계, 잘못된 버전/구조/참조, 손상/잘림/후행 바이트, 용량 부족, 저장 실패 롤백·정리 실패 표시.
- `bun run test:e2e --repeat-each=2`: **24/24 통과** (기존 10 + 백업 2 시나리오를 각각 2회).
- 실제 백업 다운로드 → 동일 브라우저의 새 ID 복원/undo 분리 → 새로고침 → 원래 프로젝트 재열기 → 저장소가 빈 새 브라우저 컨텍스트에서 복원 → OPFS 미디어 SHA-256 일치 → 재생을 확인했다. 복원된 영상·한국어 텍스트·타임라인·파형 스크린샷도 확인했다.
- 손상된 백업은 현재 프로젝트와 revision을 보존하며 같은 파일 재시도도 동작한다.
- `bun run typecheck` 통과, `bunx biome lint src e2e scripts` 오류 0(기존 경고 16/info 4), E2E 웹서버의 서비스 env 파일 없는 프로덕션 빌드 성공. 실제 유료 API 호출 없음.

### 제한과 다음 작업

- **K-022**: 외부 라이브러리 오디오/스티커 프로젝트는 백업을 명시적으로 거부한다. 폰트 파일과 UI 설정은 포함하지 않는다. 현재 프로젝트 스키마 v28만 지원하며 대용량 백업은 미검증이다. 전체 파일 백업 상태는 이 제한 때문에 FEATURE_MATRIX에서 PARTIAL로 남긴다.
- **K-023**: 브라우저 강제 종료 시 등록 전 임시 미디어를 자동 청소/재개하는 기능은 없다. 일반 예외 롤백과 정리 실패 표시는 검증했다.
- 다음 우선순위: **T1.8 상세 화면 한국어화** → **T2.7/T2.8 내장 에이전트 루프·채팅**. K-022의 외부 자산 로컬화/백업 버전 마이그레이션, K-021의 오프라인 빌드는 후속 보완이다.

## 2026-12-01 — T1.7 출력·트림·재생 E2E와 T1.4 ko/en 셸 완료

### 저장소와 문서 대조

- 시작 시 추적 파일은 깨끗했고, 사용자 로컬 파일 `writing-block.md`, `continue-promt.md`만 미추적이었다. 둘은 수정/커밋하지 않는다.
- T1.2와 T2.10은 구현·커밋되어 있었으며 다음 작업은 문서대로 T1.7이었다. T2.7 내장 AgentRunner, T2.8 채팅, T2.9 편집 계획과 T1.5 프로젝트 파일 백업은 여전히 미구현이다.
- `DICISIONS.md`는 없고 실제 결정 문서는 `DECISIONS.md`다. PRD/아키텍처의 Electron 예정 표기, 매트릭스의 한국어 STT 미추가·MCP E2E 미저장 설명을 실제 구현과 D-009에 맞췄다. 이전 세션 항목은 당시의 기록으로 유지한다.

### 완료

- **T1.7** (`apps/editor/e2e/export-playback.e2e.ts`)
  - UI 양쪽 트림 핸들, 소스 시작 오프셋과 길이 보존, undo/redo를 검증한다. 왼쪽 트림 시 첫 메인 클립을 0초에 고정하는 기존 `update-pipeline` 동작을 유지한다.
  - Space 재생/일시정지, 끝에서 자동 정지, 끝에서 재시작을 검증한다.
  - 실제 UI로 트림 후 MP4/H.264 및 WebM/VP9+Opus를 내보낸다. 다운로드 성공·확장자·파일 크기·출력 길이·해상도·코덱·오디오 트랙 유무를 파싱하고 Chrome에서 프레임을 디코딩한다. 서로 다른 시각에 검정 화면이 아닌 영상 프레임과 WebM 오디오 신호(RMS)를 확인한다.
  - 두 출력 프로젝트에 WAV 트랙을 추가해 MP4의 오디오 제외와 WebM의 오디오 포함을 검증한다. 실제 출력 파일은 테스트별 `apps/editor/test-results/e2e/`에 남긴다.
- **T1.4** (`src/i18n/`, D-013)
  - 타입으로 키 일치를 검사하는 ko/en 정적 카탈로그, React Context, 한국어 기본값, 헤더 언어 선택과 `localStorage` 유지. 프로젝트 데이터·revision·undo 이력을 변경하지 않는다.
  - 헤더 메뉴/오류, 자산 탭과 툴팁, 재생 버튼, 내보내기, AI 상태·작업 이력을 번역했다. 상세 패널·대화상자는 T1.8로 분리했다.
  - 접근성: 기본 HTML select와 label, 선택지 언어와 문서 `lang`, 재생 버튼 이름을 제공한다. 한국어 셸 스크린샷도 확인했다.
  - 언어 선택 상자에 포커스가 있어도 ArrowRight가 재생헤드를 0 → 0.033초로 옮기는 버그를 먼저 재현했다. `isTypableDOMElement`에 SELECT를 포함해 이동/재생 단축키 충돌을 막았다.
  - 언어 전환·새로고침 유지·잘못된 저장 값의 한국어 폴백·프로젝트 무변경·선택 상자 단축키 보호를 E2E로 검증한다.

### 검증

- `bun test`: **238/238 통과**, 30개 파일.
- `bun run typecheck`: 통과.
- `bunx biome lint src e2e scripts`: **오류 0**, 기존 경고 16, info 4.
- `bun run test:e2e --repeat-each=2`: **20/20 통과** (10개 시나리오를 두 번 반복).
- 이후 실제 오디오 트랙이 있는 프로젝트로 출력 검증을 강화하고 팝오버 내부로 선택자를 한정했다. `bun run test:e2e e2e/export-playback.e2e.ts -g 'export downloads' --repeat-each=2`: **4/4 추가 통과**. 변경 후 타입 검사와 린트도 다시 통과.
- 프로덕션 빌드는 E2E 웹서버가 `bun run build`를 실행해 성공했다. 서비스 env 파일 없이 실행했고 실제 유료 LLM API는 호출하지 않았다.
- 포트 개방 제한 때문에 샌드박스 안의 SSE 모의 서버 테스트는 실패했다. 허용된 환경에서 다시 실행한 위 결과를 기록한다. 네트워크 차단 시 Inter 다운로드로 빌드가 실패하는 기존 제약은 K-021에 추가했다.
- CRLF 원본 파일은 줄바꿈을 보존했다. `git -c core.whitespace=cr-at-eol diff --check`로 공백 오류를 검사한다.

### 남은 범위와 다음 우선순위

1. **T1.5 프로젝트 파일 내보내기/가져오기**: IndexedDB 자동 저장은 확인했지만 파일 백업/이동 경로가 없다. 로컬 프로젝트와 미디어의 복원 가능성을 먼저 확보한다.
2. **T1.8 상세 화면 한국어화**: 자산/속성 패널·온보딩·프로젝트/단축키 대화상자·피드백·타임라인 잔여 문구(K-009).
3. **T2.7 → T2.8**: 내장 AgentRunner와 채팅. 서버 모의 응답으로 취소·반복 제한·실패 처리를 검증하고, 실제 유료 API 호출은 승인 전 실행하지 않는다. 구독형 MCP 편집 경로는 이미 사용 가능하다.
4. K-001 잔여 E2E(이미지·MP4 가져오기, 수동 텍스트 UI, 클립 이동, MP4 오디오 포함, 정밀 A/V 싱크), K-021 오프라인 빌드 개선.

## 2026-12-01 — 세션 1 (계속): T2.10 AI 상태 표시 완료

### 완료

- **T2.10 헤더 AI 상태 팝오버** (`src/agent/bridge/agent-status-popover.tsx`, `bridge-store.ts`, `activity.ts`)
  - 헤더의 "AI" 버튼에 MCP 연결 상태가 점으로 표시된다(초록 연결됨, 노랑 연결 중이거나 다른 탭이 연결됨, 회색 꺼짐).
  - 팝오버 내용:
    - 연결 상태 설명. 연결이 끊긴 탭에는 "Use this tab" 버튼(이 탭으로 브리지를 되찾음).
    - 이 탭의 최근 AI 작업 30건: 도구 이름, 성공과 실패, 오류 코드, 시각.
    - API provider 설정 상태(provider와 모델명만).
  - 키 입력 화면은 만들지 않았다. 키는 서버 `.env.local`에만 둔다(D-005). 문구는 영어이며 T1.4에서 번역한다.
  - 검증: 단위 238/238, E2E 4개(2회 반복 8/8), typecheck 통과, 린트 오류 0, 빌드 성공(E2E가 빌드함). 스크린샷으로 표시를 확인했다.

### 다음 작업 (우선순위)

1. T1.7 내보내기 E2E.
2. T1.4 i18n 기반(한국어 UI). 헤더 AI 팝오버 문구 포함.
3. T2.7, T2.8 내장 채팅(API 키 사용자용).

## 2026-12-01 — 세션 1 (계속): T1.2 E2E 하네스 완료

사용자가 MCP 브리지를 실사용으로 확인했다("잘 되는것 같아").

### 완료

- **T1.2 Playwright E2E** (`apps/editor/e2e/`, `playwright.config.ts`, `bun run test:e2e`)
  - 설치: `@playwright/test` 1.65.1(Apache-2.0, devDependency). 시스템 Chrome을 쓰므로 브라우저를 내려받지 않는다. 프로덕션 빌드 서버(포트 3100)에서 한 워커로 직렬 실행한다(브리지는 탭 하나).
  - 상태 검증: 브리지 조회 도구로 실제 EditorCore 상태를 읽는다. 이를 위해 타임라인 요소에 `data-element-id`, `data-element-type` 속성을 추가했다.
  - 시나리오:
    1. 영상 가져오기 → "+" 추가 → 룰러 클릭으로 탐색 → S 분할 → Delete → Ctrl+Z/Ctrl+Shift+Z → 새로고침 후 유지.
    2. 오디오 가져오기 → 오디오 트랙에 추가.
    3. MCP stdio 클라이언트 → 탭 편집이 UI에 표시됨, STALE_REVISION, 배치 롤백, Ctrl+Z로 AI 편집 취소, 탭 종료 후 NO_EDITOR.
  - 픽스처: `e2e/fixtures/make-fixtures.ts`가 4초 WebM(VP8, Playwright ffmpeg)과 3초 WAV를 생성한다(커밋함).
  - 결과: E2E 3/3 통과, 3회 반복 9/9. 단위 테스트 233/233, typecheck 통과, 린트 오류 0(e2e와 scripts 포함), 빌드 성공.

### 미검증

- 내보내기, 트림, 재생, 텍스트 UI, 이미지·MP4 가져오기(K-001) → T1.7.

### 다음 작업 (우선순위)

1. T2.10 편집기 내 MCP 연결 상태 표시(K-015).
2. T1.7 내보내기 E2E.
3. T1.4 i18n 기반(한국어 UI).
4. T2.7, T2.8 내장 채팅(API 키 사용자용).

## 2026-12-01 — 세션 1 (계속): T2.11 MCP 브리지 완료

### 완료

- **T2.11 MCP 브리지** (D-012, 사용자 요청으로 T2.7보다 먼저 진행): 구독형 AI 앱(Claude Desktop/Code, Codex)이 API 키 없이 편집기를 편집한다. 설정 방법은 `docs/MCP_SETUP.md`.
  - 구성 요소:
    - `scripts/opencut-mcp.ts`: stdio MCP 서버.
    - `src/agent/mcp/server.ts`: 도구 18종 = 레지스트리 17 + `apply_edit_batch`. 편집 도구에 `expectedRevision`을 추가하고 annotations와 instructions를 단다.
    - `src/agent/bridge/`: hub, client, AgentBridge 컴포넌트, protocol.
    - `/api/agent/bridge/{events,call,result,status}`.
    - 루프백 Host 검사와 same-origin 검사.
  - 고친 점: 도구 설명은 `expectedRevision`을 넘기라고 했지만 실제로 전달할 경로가 없었다. 이제 MCP와 브리지가 이 값을 전달한다.
  - 검증:
    - typecheck 통과, 테스트 233/233, 린트 오류 0, 빌드 성공.
    - 뮤테이션 2건(revision 전달, 루프백 검사)을 검출했다.
    - **실제 Chrome E2E**(프로덕션 서버 + MCP stdio): 탭 연결, 한국어 자막 추가, 분할, STALE_REVISION, 배치 롤백, undo, 탭 종료 후 NO_EDITOR를 확인했다. 스크린샷으로 미리보기와 타임라인 반영도 확인했다.
    - 다른 cwd에서 MCP 서버를 실행해도 동작한다.

### 미검증

- Claude Desktop, Claude Code, Codex 앱 자체에 등록해 쓰는 경로(K-018).

### 다음 작업 (우선순위)

1. 사용자: `docs/MCP_SETUP.md`대로 Claude Desktop/Code에 등록해 실사용 확인.
2. T1.2 Playwright E2E 하네스 (이번 MCP E2E 스크립트 편입).
3. T2.10 편집기 내 MCP 연결 상태 표시(K-015).
4. T2.7, T2.8 내장 채팅(API 키 사용자용), T1.4 i18n.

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
