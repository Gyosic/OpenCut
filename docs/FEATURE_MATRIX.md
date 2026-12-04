# 기능 구현 상태 매트릭스

상태 정의:

- **IMPLEMENTED**: 구현되어 있고 실제 동작을 확인했다
- **PARTIAL**: 일부만 구현되었거나 보완이 필요하다
- **MISSING**: 구현되어 있지 않다
- **BROKEN**: 구현되었지만 정상 동작하지 않는다
- **UNVERIFIED**: 코드는 있으나 실제 동작(브라우저 E2E)을 확인하지 못했다

> 2026-12-02 기준이다. 브라우저 E2E(T1.2/T1.7)는 가져오기(WebM·WAV), 타임라인 추가, 양쪽 트림, 재생·정지·재시작, 분할, 삭제, undo/redo, 단축키, 저장 후 재열기, MP4/WebM 출력 파일 검증, MCP와 ko/en 전환을 다룬다. 이후 추가한 기능의 검증 범위는 각 행과 PROGRESS.md에 기록한다. 실행하지 않은 UI 경로는 UNVERIFIED로 둔다. 검증 계획은 [TEST_PLAN.md](TEST_PLAN.md)에 있다.
> "근거" 열은 `apps/editor/src` 기준 경로다.

## 4.1 기본 영상 편집

| 기능 | 상태 | 근거 / 비고 |
|---|---|---|
| 영상·이미지·오디오 가져오기 | PARTIAL | 영상(WebM VP8)과 오디오(WAV) 가져오기는 E2E `e2e/manual-editing.e2e.ts` 통과(2026-12-01). T6.5: H.264/AAC MP4(앱이 출력한 1080p60 파일) 가져오기·크기·fps·오디오 인식(`av-sync.e2e.ts`), 4K PNG(`high-res.e2e.ts`), 1440p 영상 프록시(T6.3). 실제 카메라·휴대폰 원본(HEVC, 가변 프레임레이트)과 긴 4K 영상은 UNVERIFIED(K-056) |
| 멀티트랙 타임라인 | PARTIAL | `timeline/` (main/overlay/audio 트랙, 5개 트랙 타입). T6.2: 보이는 범위 근처 클립만 마운트, 600 클립 편집 왕복 19ms(`test:perf`), 스크롤·화면 밖 선택 유지 E2E(`timeline-windowing.e2e.ts`). 트랙 추가/순서 변경 UI 전체는 별도 E2E 없음 |
| 자르기(트림)·분할 | IMPLEMENTED | S키 분할은 `manual-editing.e2e.ts`, 양쪽 트림 핸들·소스 시작 오프셋·undo/redo는 `export-playback.e2e.ts`로 검증. 배속/VFR 조합은 별도 미검증 |
| 미리보기 재생·정지 | IMPLEMENTED | `export-playback.e2e.ts`: Space 재생/일시정지, 끝에서 정지, 끝에서 다시 시작. T6.1: 15fps WebM 프레임 단위 이동·출력에서 모든 원본 프레임이 한 번씩(`frame-accuracy.e2e.ts`), 10분 영상 재생 15fps·이동 p95 71ms(`test:perf`). 출력 A/V 싱크 1프레임 이내(0.8–1.5ms, `av-sync.e2e.ts`). 미리보기 재생 중 A/V 싱크는 측정 방법이 없어 UNVERIFIED |
| 영상 병합 | MISSING | 인접 클립 결합 명령 없음 |
| 구간 삭제 | PARTIAL | 요소 단위 삭제만 가능(`DeleteElementsCommand`). 시간 범위 삭제는 분할 2회 + 삭제로 조합해야 함 |
| Ripple Delete | UNVERIFIED | `ripple/`, `CommandManager.isRippleEnabled` |
| 복사·붙여넣기 | UNVERIFIED | `clipboard/`, `PasteCommand` |
| 클립 이동·순서 변경 | UNVERIFIED | `MoveElementCommand`, placement 테스트 있음 |
| 드래그 앤 드롭 | UNVERIFIED | `timeline/controllers/drag-drop-controller.ts` |
| 타임라인 확대·축소 | UNVERIFIED | timeline view state(zoomLevel) |
| 스냅 | UNVERIFIED | `timeline/snap*`, 마스크 스냅 테스트 있음 |
| 프레임 단위 탐색 | UNVERIFIED | `fps/`, `wasm` roundToFrame, 단축키 |
| 영상 크롭 | MISSING | 크롭 파라미터 없음. 사각형 마스크로 대체만 가능 |
| 확대·축소(scale) | UNVERIFIED | `Transform.scaleX/scaleY` |
| 회전·반전 | PARTIAL | 회전 있음(`Transform.rotate`). 반전은 음수 scale로만 가능하고 전용 UI 없음 |
| 위치·크기 조절 | UNVERIFIED | 미리보기 변형 핸들 |
| 화면 비율 변경 | UNVERIFIED | `canvas/sizes.ts` 프리셋(16:9, 9:16, 1:1, 4:3) + 사용자 정의 |
| 배속 | UNVERIFIED | `retime/` (단위 테스트 있음), 피치 유지 옵션 |
| 역재생 | MISSING | |
| 화면 정지(프리즈 프레임) | MISSING | |
| PIP | PARTIAL | overlay 비디오 트랙과 변형으로 구성 가능. 전용 기능 없음 |
| 영상·오디오 분리 | UNVERIFIED | `ToggleSourceAudioSeparationCommand` |
| 키프레임 애니메이션 | UNVERIFIED | `animation/` (단위 테스트 있음), 그래프 에디터 |
| 화면 전환 효과 | PARTIAL | T4.4: 크로스페이드·검은 화면 전환(딥), 전환 패널·블렌딩 탭·타임라인 표시·AI `set_transition`, 클립 시간 불변(D-030). 미리보기 혼합 비율·출력 프레임 E2E. 와이프 등 추가 종류·오디오 크로스페이드 없음(K-040) |
| 영상 필터 | PARTIAL | 블러(GPU)·모자이크·색 보정(T4.3, Canvas 2D 클립 효과, D-029). 스타일 필터 프리셋(LUT 등)은 없음 |
| 색상·밝기 보정 | IMPLEMENTED | T4.3: 색 보정 효과(밝기·대비·채도·색조, 키프레임 가능), 패널·AI `apply_effect`. 미리보기 픽셀·출력 프레임 E2E. 조정 레이어 없음(K-039) |
| 투명도 | UNVERIFIED | `opacity` 속성과 키프레임 |
| 실행 취소·다시 실행 | IMPLEMENTED | `CommandManager`. Ctrl+Z / Ctrl+Shift+Z E2E `e2e/manual-editing.e2e.ts` 통과(2026-12-01). AI 편집 undo는 `mcp-bridge.e2e.ts` |
| 키보드 단축키 | PARTIAL | S, Delete, Space, Ctrl+Z, Ctrl+Shift+Z와 언어 선택 중 편집 단축키 제외는 E2E로 확인. 나머지와 재지정은 미검증 |
| 프로젝트 저장·불러오기 | PARTIAL | IndexedDB 자동 저장 후 새로고침해도 유지됨(E2E `e2e/manual-editing.e2e.ts` 통과(2026-12-01)). 마이그레이션 v0→v29 단위 테스트 있음. T1.5에서 로컬 미디어 포함 `.opencut` 백업/새 프로젝트 복원을 구현·검증. 외부 자산 등 제한은 K-022 |
| 프로젝트 파일 백업·복원 | PARTIAL | `project/archive/`, `project/components/project-archive-controls.tsx`. 미디어 포함 `.opencut` v1, SHA-256·구조·참조 검증, 새 ID로 복원, 실패 정리. 단위·E2E로 새 브라우저 복원/원본 바이트/재생/undo 분리 확인. 외부 사운드·스티커·폰트 파일은 미지원(K-022) |

## 4.2 오디오 편집

| 기능 | 상태 | 근거 / 비고 |
|---|---|---|
| 배경음악·효과음 삽입 | IMPLEMENTED | 사용자 파일 가져오기, T4.6 기본 효과음 12종(기기에서 합성, 라이선스 문제 없음, 오프라인)을 사운드 패널·AI로 재생 위치에 추가. 출력 오디오에 들어가는 것을 E2E로 확인. Freesound 검색은 API 키가 필요함(선택). 배경음악 라이브러리는 없음(K-043) |
| 오디오 트랙 관리 | UNVERIFIED | audio 트랙 |
| 파형 표시 | UNVERIFIED | `services/waveform-cache`, wavesurfer |
| 음량 조절·음소거 | UNVERIFIED | element volume/muted, 트랙 mute |
| 페이드 인/아웃 | IMPLEMENTED | T3.7: 클립 `fadeIn`/`fadeOut`, 속성 패널·AI `set_clip_properties`, 분할·백업 보존, 미리보기/출력 같은 이득 함수, 출력 WebM 디코딩 E2E. 타임라인 페이드 핸들 없음(K-037) |
| 오디오 믹싱 | PARTIAL | 다중 트랙 합성은 되지만 믹서 UI 없음 |
| 음량 정규화 | IMPLEMENTED | T3.7: 로컬 BS.1770 integrated loudness(-14/-16/-23 LUFS), -1 dBFS 샘플 피크 상한, Command 1개 undo, stale 보호, AI `normalize_loudness`. true peak/LRA 없음(K-037) |
| 배경 소음 감소 | MISSING | |
| 음성 강조 | MISSING | |
| 음성 기반 BGM 자동 볼륨(ducking) | IMPLEMENTED | T4.5: 음악 클립을 뺀 타임라인 믹스다운을 기기에서 분석(20ms RMS, 임계값 -40 dB)해 소리 구간 동안 음악을 낮추는 볼륨 키프레임을 작성. 한 번에 undo, 분석 중 편집 시 적용 안 함. 오디오 탭·AI `duck_music`. 출력 RMS로 -12 dB 감소 E2E 확인. 말소리/효과음 구분 없음(K-042) |
| 효과음 추천·AI 자동 삽입 | PARTIAL | T4.6: AI가 `list_sound_effects`로 고르고 `add_sound_effect`로 원하는 시점에 넣는다(사용자 요청 시). 장면을 보고 스스로 추천하는 기능은 영상 이해(Phase 5) 이후 |

## 4.3 그래픽·CG·자유 그리기

| 기능 | 상태 | 근거 / 비고 |
|---|---|---|
| 자유 그리기·펜·형광펜·지우개 | IMPLEMENTED | T4.2: 미리보기 "그리기" 모드(펜·형광펜·지우개, 색·굵기), 획마다 undo, 그리기 클립에 누적, 2048px 원본, 획 기준 선택. 미리보기 픽셀·지우개·선택·출력 프레임 E2E. 부분 지우기·쓰기 애니메이션 없음(K-041) |
| 직선·곡선·화살표 | IMPLEMENTED | T4.1: `arrow` 그래픽(직선/화살표/양방향/곡선 bend/점선), 도형 패널·속성·AI `add_graphic`/`update_graphic`. 미리보기 렌더·undo E2E. 끝점 핸들 없음(K-038) |
| 사각형·원 | UNVERIFIED | `graphics/definitions` rectangle, ellipse, polygon, star |
| 강조 표시 | MISSING | |
| 텍스트 | PARTIAL | AI 도구(add_text)로 한국어 텍스트를 넣으면 타임라인과 미리보기에 표시됨(`mcp-bridge.e2e.ts`). 수동 텍스트 UI와 스타일 편집은 미검증 |
| 말풍선 | IMPLEMENTED | T4.1: `speech-bubble`(둥근/타원/생각, 꼬리 5방향/없음). 글자는 텍스트 클립을 겹침(K-038). 패널 삽입·색/꼬리 변경 E2E |
| 이미지 오버레이 | UNVERIFIED | ImageElement on overlay track |
| 스티커 | UNVERIFIED | `stickers/` (Iconify 등 제공자) |
| GIF | UNVERIFIED | 이미지 디코딩 경로 확인 필요 |
| 모션 그래픽·그래픽 애니메이션 | PARTIAL | 키프레임으로 가능. 프리셋 없음 |
| 위치·크기·회전·투명도 | UNVERIFIED | Transform + opacity |
| 표시 시작·종료 시간 | UNVERIFIED | 타임라인 요소 |
| 키프레임 이동 | UNVERIFIED | |
| 객체 추적 그래픽 | MISSING | T4.8 추적 결과는 모자이크에만 연결됨(K-045) |

## 4.4 자동 자막

| 기능 | 상태 | 근거 / 비고 |
|---|---|---|
| 한국어 음성 인식 | IMPLEMENTED | 실측(`korean-stt.e2e.ts`, 선택형 `E2E_STT=1`): 공개 한국어 음성(Zeroth-Korean 5문장, 53초), 쉼에서 자른 조각별 인식(D-049) 후 글자 오류율 Tiny 24.8%, Small 7.2%, Medium 5.4%, Large v3 Turbo 15.8%(문장 하나 누락). 모델 선택 아래에 한국어 기준 정확도·속도·크기 안내(T6.9). 긴 영상·다른 화자/소음 환경은 미측정(K-031) |
| 다국어 음성 인식 | UNVERIFIED | 10개 언어 + auto |
| 문장별 타임스탬프 | PARTIAL | T3.1: 단어 시간으로 문장부호·휴지·최대 단어 수에 따라 자막을 묶음. 문장 단위 별도 전사 데이터는 없음 |
| 단어별 타임스탬프 | IMPLEMENTED | T3.1 timestamped Whisper 단어 시간. D-047/D-049: 쉼 쪽으로 번진 단어 시작·끝을 소리 기준으로 보정. 한국어 Small 5문장 모두 첫 자막이 말 시작 0.05초 전, Medium은 한 문장 0.64초 늦음(늦는 쪽은 보정하지 않음) |
| 자동 자막 생성 | PARTIAL | T3.1: 모델 선택·진행 단계·취소, 실제 단어 시간 기반 생성·한 번 undo·오래된 결과 보호. E2E는 모의 Worker + 실제 오디오 추출/타임라인. T3.4 AI 백그라운드 생성·상태/취소·전사 조회도 MCP E2E 검증 |
| 자동 줄바꿈 | PARTIAL | `transcription/caption.ts`: 단어 시간·휴지·문장부호 기준 분할, 다음 발화/오디오 끝을 넘기지 않음. 글자 수/줄 수 정책은 후속 |
| 자막 내용·시간 수정 | IMPLEMENTED | T3.2: 선택한 텍스트 트랙의 내용·시작/끝 시간·삭제·이동 시점 확인, Command·undo/redo·재열기 E2E |
| 자막 분할·병합 | PARTIAL | 분할은 일반 분할로 가능, 병합은 없음 |
| 검색·일괄 수정 | MISSING | |
| 스타일 일괄 적용 | MISSING | 다중 선택 속성 편집 여부 확인 필요 |
| 폰트·크기·색·위치 | UNVERIFIED | |
| 배경·외곽선·그림자 | PARTIAL | 배경 있음. 외곽선·그림자 없음 |
| 단어별 강조·자막 애니메이션 | MISSING | |
| SRT·VTT 가져오기 | PARTIAL | T3.2: SRT/VTT 가져오기·잘못된 cue 건너뛰기·undo E2E. 기존 ASS 유지. VTT 스타일/위치/인라인 강조는 평문 변환(K-032) |
| SRT·VTT 내보내기 | IMPLEMENTED | T3.2: 선택한 텍스트 트랙의 현재 내용·시간, 밀리초·한글·여러 줄·리터럴 태그 이스케이프. 실제 파일 다운로드 E2E. 스타일 교환은 K-032 |
| 번역·AI 오타 수정·화자 구분 | MISSING | |
| 인식 결과 캐싱 | IMPLEMENTED | T3.3: 프로젝트별 IndexedDB v1, 파일 SHA-256·모델/파이프라인 버전·언어 검증, 재분석·새로고침 재사용 E2E. 백업 제외·대용량·Hub 갱신 제한 K-033 |

## 4.5 텍스트 기반 편집 / 4.6 무음 편집 / 4.7 모자이크 / 4.8 나레이션 / 4.9 분석 / 4.10 자동 편집

| 기능 군 | 상태 | 비고 |
|---|---|---|
| 대본 표시·대본 기반 삭제·복원 | PARTIAL | T3.3/T3.5: 소스 단어 표시·현재 클립 선택·단어 삭제 미리보기/전 트랙 적용·직후 복원과 한 번 undo. 실제 A/V 싱크 구간·원상 복원 E2E. 임의 과거 단어 재삽입/긴 대본 탐색은 K-035 |
| 반복·추임새·말실수 탐지 | PARTIAL | T5.4: 완료된 대본에서 머뭇거림(um/uh/음/어 등 고정 목록)과 바로 반복한 단어/2단어 구를 제안 → 편집 계획 미리보기·전 트랙 적용·rollback(AI `find_edit_suggestions`/`plan_edit_suggestions`, 자막 패널 "편집 제안"). 말실수·의미상 군더더기 탐지는 없음(K-050) |
| 무음 감지·VAD·일괄 제거 | PARTIAL | T3.6: 로컬 혼합 음량 RMS 감지·threshold/최소길이/padding·후보 선택·계획 미리보기/전 트랙 제거·복원. VAD는 미구현, 장시간/신호 오탐 한계 K-036 |
| 수동 모자이크·블러 | IMPLEMENTED | T4.3: 모자이크 효과(블록 크기, 사각/타원 영역 %, 영역 키프레임), 블러+마스크. AI `apply_effect` mosaic. 미리보기·출력 E2E. 자동 추적은 T4.8 |
| 얼굴·번호판·객체 감지·추적 | PARTIAL | T4.8: 얼굴(YuNet)·COCO 객체(YOLOS-tiny) 기기 내 감지·IoU 추적, 따라가는 모자이크(블렌딩 탭, AI `track_objects`). 번호판 전용 모델 없음, 브라우저 실모델 UNVERIFIED(K-045) |
| TTS 나레이션 | IMPLEMENTED | T4.7: 사운드 패널 "나레이션" 탭과 AI `generate_narration`. 로컬 서버가 설정된 엔진으로 WAV를 만들고 재생 위치(또는 지정 시간)에 오디오 클립으로 넣는다(undo 1단계). 엔진: `TTS_COMMAND`(Piper 등), 시스템(say/espeak-ng/System.Speech), 선택형 OpenAI 호환 API(키는 서버). E2E는 가짜 엔진으로 검증. 실제 espeak-ng/say/Piper/OpenAI 호출은 UNVERIFIED(이 환경에 없음, 유료 호출 금지) (K-044) |
| 장면·내용 분석 | PARTIAL | T5.1: 로컬 장면 후보·대표 이미지·트림/배속 시간 매핑·검토 후 한 번 undo 분할. T5.2 분석별 사용자 승인·철회 후 MCP/내장 API 실제 이미지 전달. T5.3: AI가 본 내용을 원본 초·모델·신뢰도와 함께 프로젝트에 저장(v29, 백업 포함), 블렌딩 탭 검토와 설명 자막 넣기(undo 1단계). 설명은 연결된 AI 클라이언트가 생성하며 에디터 자체 Vision 모델은 없음, 실제 모델 설명 품질 UNVERIFIED. 한계 K-046/K-047/K-049 |
| 편집안 생성·미리보기·적용 | PARTIAL | T5.4: 무음·머뭇거림·반복·화면 설명 하이라이트 근거를 이유와 함께 제안하고, 제거 또는 "하이라이트만 남기기" 편집 계획(T2.9)으로 미리보기 → undo 1단계 적용 → rollback. 하이라이트는 저장된 화면 설명(T5.3)의 검색어 일치뿐, 자동 중요도 판단 없음(K-050) |
| 편집 스타일 프리셋 | IMPLEMENTED | T5.5: 클립의 텍스트 스타일·불투명도/블렌드/효과·위치/크기·음량/페이드를 사용자 프리셋으로 저장(이 브라우저의 모든 프로젝트, localStorage), 선택한 여러 클립에 타입별로 한 번에 적용(undo 1단계). 속성 패널 "스타일 프리셋", AI `save_style_preset`/`apply_style_preset`. 키프레임은 복사하지 않음(K-051) |
| 쇼츠 구성 | IMPLEMENTED | T5.6: 자막 패널 "쇼츠 만들기"·AI `create_short`가 프로젝트와 미디어를 복사하고 복사본만 세로 1080×1920으로 변환(원본 무변경, 복사본 undo 1단계). 편집 제안 하이라이트만 남기기, 전체 화면+흐린 배경 또는 꽉 채우기, 텍스트·그래픽·PiP 비율 유지. `make_short_format`은 현재 프로젝트 변환. 미리보기·출력 흐린 배경 E2E 픽셀 검증. 자동 대상 프레이밍 없음(K-052) |

## 5. AI 에이전트

| 기능 | 상태 | 비고 |
|---|---|---|
| 대화형 편집, 채팅 UI | PARTIAL | API 키 모드(T2.7/T2.8)와 Claude/Codex CLI 구독 모드(T2.12/D-019). `agent-chat`, `agent-chat-cli`, `agent-selection` E2E로 모의 모델/CLI → 실제 브리지·레지스트리 편집·undo·중지·resume 검증. 실제 Claude CLI의 기존 짧은 확인 1회 외 실제 모델 응답은 미검증(K-013/K-028). 계정 조회는 실제 양쪽 CLI로 확인 |
| AI 상태·작업 이력 표시 | IMPLEMENTED | 헤더 AI 팝오버(브리지 상태, 최근 MCP 호출 앱, 로컬 CLI 계정, 탭 전환, 최근 작업 30건, provider). E2E `agent-status.e2e.ts`. ko/en 번역(T1.4) |
| 통합 편집 명령 API | IMPLEMENTED | `src/agent/` 코어 도구 58종(zod 검증, JSON Schema), 계획 도구 7종(MCP 정의 68개, 별도 batch 1개). 모든 편집 변경은 Command 경유. 비동기 음성 작업은 job으로 구분하고 완료 시 revision 검사 후 자막 트랜잭션. 헤드리스 통합 테스트 27개 |
| 트랜잭션·롤백 | IMPLEMENTED | `AgentTransactionCommand`(AI 경로). classic `BatchCommand`는 여전히 롤백 없음(K-010) |
| 프로젝트 revision·충돌 검증 | IMPLEMENTED | `CommandManager.getRevision()`, `expectedRevision` → STALE_REVISION |
| LLM Provider (Anthropic, OpenAI 호환) + 서버 프록시 | PARTIAL | `src/agent/llm/`, `/api/agent/{config,turn}`. 로컬 모의 서버 테스트 16개. **실제 API 호출은 UNVERIFIED**(키 없음, K-013). 루프·채팅 UI는 T2.7/T2.8에서 구현 |
| Provider 추상화(Vision/STT/TTS/Detect) | MISSING | |
| MCP (구독형 AI 앱 연동) | IMPLEMENTED | `scripts/opencut-mcp.ts`, `/api/agent/bridge/*`, `src/agent/bridge/`. 단위·통합 테스트 16개, E2E `e2e/mcp-bridge.e2e.ts`. 사용자가 실사용으로 동작 확인(2026-12-01). Claude Code는 `bun run mcp:claude`로 user 범위 등록·연결 확인. Claude Desktop/Codex 설정은 미검증 |

## 6. UI

| 항목 | 상태 | 비고 |
|---|---|---|
| 미디어 라이브러리·미리보기·속성·타임라인 | PARTIAL | 가져오기·편집·재생·기본 셸과 언어 전환은 E2E 검증. 상세 속성·고급 조작은 미검증 |
| 한국어 UI | IMPLEMENTED | `src/i18n/` ko/en, 한국어 기본, 언어 선택·저장. 셸(T1.4)과 속성·자산 패널, 타임라인 도구 모음·메뉴, 온보딩·프로젝트·단축키·저장소 대화상자, 글꼴/색 선택기, 프로젝트 목록(날짜 로캘 포함), 매니저 토스트(T1.8). 카탈로그 단위 테스트, E2E `i18n.e2e.ts` 4개. 효과/그래픽 파라미터 이름 등 남은 영어는 K-009 |
| AI 채팅 패널·편집 계획·영속 대화 이력 | PARTIAL | 채팅 패널(T2.8), 세션 대화 기록, 편집 계획(T2.9: 시험 실행 미리보기·적용·되돌리기·헤더 검토 UI, 단위 9·E2E 2) 구현. T6.10: 채팅 입력창 위에서 대기 계획 적용/버리기(E2E 1), AI 텍스트·도형 결과에 실제 화면 위치·화면 밖 비율. 대화·계획 영속 저장(K-024, K-026)과 타임라인 위 변경 구간 강조는 미구현 |
| 내보내기 화면 | PARTIAL | T6.11: 창 닫기(Escape/바깥 클릭/닫기 버튼) 후 자동 다운로드·헤더 진행률·재열기/취소/오류 보존·재시도를 실제 MP4 E2E 5개로 검증(D-051). 브라우저 탭 종료 후 지속은 미지원(K-059). `export-playback.e2e.ts`: 트림 후 MP4/H.264(오디오 제외), WebM/VP9+Opus(오디오 포함) 실제 다운로드, 길이·해상도·코덱·프레임 디코딩·오디오 신호 검증. 품질 4단계. 해상도·FPS·비트레이트·MOV 선택과 MP4 오디오 포함은 미검증/미지원(K-012) |
| 모델·AI 연결·계정 설정 화면 | PARTIAL | T2.12/D-019: Claude/Codex/API 연결·모델 선택, 공식 CLI 구독 로그인·연결 해제, 이메일·구독 정보. 헤더 AI 계정(T2.13/D-020), 기존 로그인 재사용·완료 후 CLI 자동 선택·탭 전환 중 인증 유지. `agent-account`/`agent-selection` E2E 6개·모의 CLI 통과, 실제 양쪽 CLI 계정 조회 확인. 실제 OAuth 로그인/로그아웃은 미검증(K-028), 모델 권한 목록 자동 조회 없음(K-029). 키 입력은 서버 `.env.local` 유지 |

## 9. 처리·성능

| 항목 | 상태 | 비고 |
|---|---|---|
| 자동 저장 | IMPLEMENTED | SaveManager 디바운스 후 새로고침 유지(`manual-editing.e2e.ts`). T6.4: 헤더 저장 상태, 실패 시 재시도·수동 재시도, 탭 숨김/닫힘·프로젝트 전환 시 즉시 저장(`save-recovery.e2e.ts`). 프로젝트 파일 백업/복원은 T1.5에서 제공 |
| 비정상 종료 복구 | PARTIAL | T6.4: 미저장 상태로 끝난 세션을 다시 열 때 알림(마지막 자동 저장 상태로 열림), 같은 프로젝트 다중 탭 경고(`save-recovery.e2e.ts`). 저장 안 된 변경 내용 자체와 undo 기록은 복구하지 않음(K-055) |
| 성능 기준선 | IMPLEMENTED | T6.1: `bun run test:perf`(선택형) 10분 영상+WAV, 600 클립, 60초 출력, 메모리. 기준선은 docs/PERFORMANCE.md. 640×360 VP8·headless Chrome 기준, 고해상도·실제 GPU 미측정(K-053) |
| 프록시 미디어 | PARTIAL | `src/media/proxy/`. 1080p 초과 자동·수동 생성, 720p VP8, OPFS 저장·백업 제외, 미리보기 프록시/원본 토글, 출력은 원본(단위 12개, `proxy.e2e.ts` 1440p 실제 브라우저 인코딩). 실제 4K/H.264 생성 시간·용량은 UNVERIFIED(K-054) |
| GPU 렌더링·폴백 | IMPLEMENTED | wgpu(WebGPU 또는 WebGL2) 컴포지터, GPU를 못 쓰면 Canvas 2D 대체 컴포지터(D-046). WebGL2(소프트웨어) 경로와 GPU 없음 경로를 E2E로 비교(`gpu-fallback.e2e.ts`, 블러 출력 3/255 이내). 경로·소프트웨어 표시. 2026-12-04 RTX 4060 하드웨어 WebGPU 실측(`gpu-hardware.e2e.ts`, `E2E_GPU=1`): 미리보기·블러·출력 정상, 블러 픽셀이 소프트웨어 경로와 1/255 차이, 1440p 출력 0.74초(소프트웨어 7.9초), 4K 출력 1.8초(12.5초), A/V 싱크 유지. 다른 GPU·OS는 미측정(K-057) |
| 렌더링 진단 | IMPLEMENTED | T6.8(D-048): 설정 → 렌더링 진단. 내장 테스트 화면을 실제 렌더러·출력 경로로 그려 경로/GPU/소프트웨어, 색, 블러(CPU 기준 Δ), 720p 1초 출력 시간을 정상/주의/문제로 표시, 한 줄 복사. 단위 6, E2E `render-check.e2e.ts`(WebGL2 소프트웨어 주의, GPU 없음 주의, `E2E_GPU=1` RTX 4060 정상). 다른 GPU·OS 결과는 아직 없음 |
| 백그라운드 작업 큐 | PARTIAL | 기능별 작업 관리자(전사·더빙·장면·추적·프록시 등)가 각자 순서대로 처리. 공용 큐는 없음 |
| 데스크톱 설치형 패키징 | 범위 제외 | D-009: 로컬 웹앱으로 실행 |
