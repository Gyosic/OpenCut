# 테스트 및 검증 계획

## 1. 실행 방법 (apps/editor)

```sh
bun run typecheck        # tsc --noEmit
bun test                 # 단위·통합 테스트 (preload: test/wasm-esm-plugin.ts, test/canvas-polyfill.ts)
bunx biome lint src      # 린트
bun run build            # Next 프로덕션 빌드 (env 없이 통과해야 함)
# moon: moon run editor:typecheck editor:test editor:lint editor:build
```

## 2. 테스트 종류와 현황

| 종류 | 도구 | 현황 (2026-12-02) |
|---|---|---|
| Unit | bun test | 66개 파일, 451개 통과(T4.7: 명령줄 분리·자리표시자, 플랫폼별 시스템 엔진 감지, 상태에 키 미노출, stdin 전달·WAV 검증·오류 코드, 유료 API 요청 형태와 오류에 키 미포함, WAV 길이 파싱, 실제 프로세스(가짜 엔진)로 /api/tts 라우트·origin/JSON 차단, 나레이션 job 삽입·undo·겹침·취소·에이전트 도구. T4.6: 효과음 12종 결정적 렌더·길이·피크 -3 dBFS·끝 무음, 효과별 모양(휙 중간 최대, 띵 감쇠), 한국어 검색, WAV 헤더, 미디어+클립 undo 1단계·자산 재사용, 에이전트 도구 실패 코드. T4.5: 소리 구간 검출·병합, 덕킹 키프레임 램프, 다른 애니메이션 보존, 음악 제외 믹스다운, undo 1단계, 키프레임 CONFLICT/덮어쓰기, 무음 OUT_OF_RANGE, 분석 중 편집 STALE, 취소, 에이전트 도구. T4.2: 그리기 좌표·직렬화·렌더 픽셀·형광펜 투명도·경계·지우기, 그리기 클립 누적/새 클립/undo/선택 영역/AI 보고. T4.4: 전환 계획(연장·마지막 프레임 유지·딥 분할·이웃 없음·길이 제한), set_transition 설정·검증·undo·no-op·분할, 백업 왕복 추가. T4.3: 모자이크 영역/타원 픽셀·색 보정 CSS filter·효과 순서, apply/remove_effect 추가·갱신·검증·undo·no-op 추가. T4.1: 그래픽 모든 옵션 1~512px 엄격 렌더·화살표/말풍선 픽셀, add/update_graphic 검증·undo·no-op 추가. T3.7: BS.1770 기준 신호·게이트·피크 상한, 정규화 job 적용/undo/stale/취소/거부, 페이드 이득·도구·분할, 백업 페이드 왕복 추가). T2.12: CLI 모델·인자·계정 메타데이터·인증/취소/시간 제한/보안 경계, 모델 선택 세션 초기화·API 전달, MCP 호출 앱 표시 추가. 최종 실행은 PROGRESS.md |
| Integration (헤드리스 EditorCore) | bun test + `src/agent/__tests__/fixtures.ts` | 실제 매니저와 Command로 에이전트 도구 검증. IndexedDB 저장만 끔 |
| LLM provider | bun test + 모의 서버 | Anthropic은 `Bun.serve` SSE 모의 서버로 SDK 스트리밍 경로와 요청 본문 검증. OpenAI 호환은 fetch 주입. 실제 API 호출은 미검증(K-013) |
| E2E | Playwright 1.65.1 + 시스템 Chrome (`bun run test:e2e`, `moon run editor:test-e2e`) | **50개 통과·실모델 1개 선택 skip**(T5.2 scenes: UI 공유/철회·실제 stdio MCP image·내장 API 채팅 이미지 전달/철회 후 재전송 차단. T5.1 scenes: 실제 RGB 3컷 WebM의 로컬 감지/대표 이미지·분할/undo, MCP 배속 매핑/stale/no-op. T4.8 tracking: 모의 감지+실제 프레임 디코딩/움직이는 모자이크. T4.7 `narration`: 테스트 서버의 `TTS_COMMAND` 가짜 엔진으로 패널 생성·undo/redo, AI generate_narration 3초 삽입, 엔진 실패 시 클립 미추가, WebM 출력에 두 나레이션 구간만 소리. T4.6 `sound-effects`: 기본 효과음 탭 검색·미리 듣기·추가, 미디어 등록, undo/redo, AI add_sound_effect, WebM 출력에서 효과음 구간만 소리가 남. T4.5 `ducking`: 생성한 내레이션·음악 WAV, 오디오 탭 덕킹, undo/redo, AI 재실행 CONFLICT, 내레이션 음소거 후 WebM 출력 RMS가 내레이션 구간에서 0.18~0.33배(-12 dB). T4.2 `drawing`: 펜 두 획·형광펜 누적, undo, 지우개, 완료 후 획 클릭 선택, 출력 프레임에 남은 획만 있음. T4.4 `transitions`: 패널 크로스페이드·타임라인 표시·AI 길이 변경·미리보기 혼합 비율·undo/redo, 출력 MP4 컷 전후 프레임으로 크로스페이드·딥 확인. T4.3 `effects`: 패널 모자이크·undo/redo·AI 흑백 보정의 미리보기 픽셀, 효과 패널이 미리보기를 가로채지 않는지 회귀, 출력 MP4 프레임 무채색 확인. T4.1 `graphics`: AI 화살표 미리보기 픽셀·색 변경·Ctrl+Z, 도형 패널 말풍선 삽입·꼬리/채움 변경. T3.7 `audio-dynamics`: 속성 패널 페이드·정규화·undo/redo, 출력 WebM 디코딩으로 페이드 엔벨로프 확인): 수동 편집·MCP·상태·트림/재생/출력·ko/en·프로젝트 백업·채팅/중지·편집 계획·CLI/resume·계정 인증·모델 선택. 프로덕션 빌드 포함. 인증/모델은 모의 CLI/서버를 사용하고 실제 타임라인·Command·undo를 검증한다. 최종 실행 결과는 PROGRESS.md |
| Regression | 위 단위 테스트 + E2E 시나리오 | E2E 구축 후 |
| Rendering | 실제 다운로드 파일 파싱 + Chrome 디코딩 | `export-playback.e2e.ts`: 길이·해상도·코덱·오디오 유무, 서로 다른 시각의 비검정 프레임, WebM 오디오 신호 RMS 검증. 편집 전후 모든 프레임 비교와 정밀 A/V 싱크는 미검증 |
| Performance | `bun run test:perf`(선택형, Playwright) | T6.1: 10분 영상+WAV 생성·캐시, 가져오기·이동·재생·600 클립·출력·메모리 측정, 큰 퇴행만 단언. 기준선 docs/PERFORMANCE.md |

## 3. 필수 시나리오 추적 (프롬프트 §12)

| # | 시나리오 | 검증 방법 | 상태 |
|---|---|---|---|
| 1 | 영상 불러와 수동 편집 후 출력 | E2E | 불러오기·분할·삭제 및 트림 후 MP4(무음)/WebM(오디오 포함) 출력 검증. 프레임 정확도는 `frame-accuracy.e2e.ts`(15fps WebM 30프레임, 미리보기·출력). 장시간 A/V 싱크는 미검증 |
| 2 | AI 명령으로 분할·삭제 | 통합 테스트 (`split_clip`, `remove_time_range`, `delete_clips`) + 러너 테스트 | 도구·루프 통과(모의 모델). 실제 LLM 응답은 미검증(K-013) |
| 3 | AI 수정 결과가 타임라인에 반영 | 통합 테스트 + E2E `mcp-bridge` | 통과 (타임라인 UI에 표시됨) |
| 4 | AI 결과를 사용자가 직접 수정 | 통합 테스트 "undo reverts the last AI edit; manual edits…" | 통과 |
| 5 | AI 작업 실행 취소 | 통합 테스트 (undo 1단계, batch undo) | 통과 |
| 6 | 한국어 자동 자막 생성·수정 | E2E + 모델 다운로드 | 미검증 (`ko` 언어 추가됨) |
| 7 | 대본 삭제 시 정확한 구간 제거 | `remove_time_range` 소스 오프셋 검증 | 기반 통과. 대본 기능은 미구현 |
| 8 | 무음 제거 후 A/V 싱크 | `remove_time_range` 다중 트랙 테스트 | 기반 통과. 무음 감지는 미구현 |
| 9 | 그래픽·모자이크 미리보기=출력 | 렌더 비교 | 미구현 |
| 10 | 저장 후 재열기 상태 유지 | E2E (IndexedDB, 새로고침, `.opencut` 새 브라우저 복원) | 통과. 강제 종료 복구는 별도 미검증 |
| 11 | AI 비활성 시 수동 편집 정상 | 빌드·서버 실행 (Provider 없음) | Provider 없는 프로덕션 서버에서 수동 편집·재생·출력 E2E 통과 |
| 12 | AI 실패·취소 시 프로젝트 무손상 | 롤백 테스트 (트랜잭션, batch) | 통과 |
| 13 | 기존 기능 회귀 없음 | classic 테스트 174개 | 통과 |
| 14 | API 키 비노출 | 서버 프록시(D-005), provider 테스트(오류 메시지에 키 없음), config 응답 | 통과 (단위). MCP 경로는 키를 쓰지 않음 |

## 4. 원칙

- 실행하지 않은 테스트를 통과로 보고하지 않는다. 미검증은 "미검증"으로 적는다.
- 버그를 고칠 때는 재현 테스트를 먼저 만든다.
- 에이전트 도구는 반드시 성공 경로, 실패 코드, undo 동작을 테스트한다.

## 5. 이번 검증 범위와 재현

- `bun run test:e2e --repeat-each=2`: 프로덕션 빌드 후 전체 브라우저 시나리오를 두 번 실행한다. 출력 파일은 Playwright의 테스트별 `test-results/e2e/` 아래에 남긴다.
- MP4는 H.264 + 오디오 제외, WebM은 VP9 + Opus 오디오 포함이다. 두 경우 모두 UI 핸들로 먼저 영상을 트림하고 결과 길이와 비교한다. 두 프로젝트 모두 3초 WAV 트랙을 추가해 MP4의 오디오 제외 옵션과 WebM의 오디오 포함을 검증한다.
- 언어 선택 상자 포커스에서 ArrowRight를 누르면 재생헤드가 0 → 0.033초로 이동하는 실패를 먼저 확인했다. `isTypableDOMElement`의 SELECT 처리로 해결하고 ArrowRight 및 K 재생 단축키가 실행되지 않는지 검증한다.
- 단위 테스트의 `Bun.serve`와 Chrome E2E는 포트 개방이 필요하다. 네트워크 제한 환경에서는 빌드의 Inter 폰트 다운로드도 실패한다(K-021). 샌드박스 제한으로 실패한 결과를 제품 실패나 통과로 혼동하지 않는다.

## 6. 프로젝트 백업 검증 (T1.5)

- `src/project/archive/__tests__/archive.test.ts`: 편집/한국어/날짜/미디어 바이트, 비동기 전 스냅샷, 모든 기본 마스크·효과·이미지·그래픽·키프레임 보존, 청크 경계, 손상·잘림·후행 바이트, 잘못된 버전·참조·중복 ID·경로·캔버스, 저장 용량, 실패 롤백과 정리 실패 표시.
- `src/services/storage/__tests__/indexeddb-adapter.test.ts`: set/remove/clear가 요청 성공만으로 완료되지 않고 트랜잭션 완료/abort를 기다리는지 확인. 각 연산의 수정 전에 실패를 재현했다(set 2개 실패, 이후 remove/clear 4개 실패). 수정 후 6개 모두 통과했다.
- `e2e/project-backup.e2e.ts`: WebM+WAV 가져오기 → 분할+한국어 텍스트 → 실제 백업 다운로드 → 새 ID로 복원 → 이전 undo 거부 → 새로고침/원본 재열기 → 저장소가 비어 있는 브라우저로 복원 → OPFS 원본 SHA-256 일치 → 재생. 손상 백업의 실패/재시도는 현재 프로젝트·revision을 보존한다.
- 프로젝트 전환 후 이전 편집의 undo가 성공하는 실패를 E2E로 먼저 재현했다. 로드/생성 경계의 세션 상태 분리로 해결했다.


## AI 연결·계정·인증·모델 검증 (T2.12)

- `agent/cli/__tests__/selection.test.ts`, `auth.test.ts`: Codex JSONL, 격리 인자, 계정 메타데이터만 노출, 키 기반 로그인 거부, 인증 URL allowlist·기기 코드, 중단·시간 초과·실행 슬롯 해제, loopback/요청 검증. 실제 자격 증명을 수정하지 않는 가짜 CLI를 사용한다.
- `runner/__tests__/chat-store.test.ts`, `http-model.test.ts`, `llm/__tests__/providers.test.ts`: 연결·모델 변경으로 세션과 provider 고유 대화가 비워지는지, 선택 모델이 HTTP 요청과 서버 provider에 반영되는지 검증한다.
- `e2e/agent-account.e2e.ts` 4개: 계정 이메일·구독, 로그인 후 갱신, 로그아웃 확인/취소·Esc, 실제 인증 엔드포인트 + 가짜 CLI의 링크/코드·취소, 인증 중 다른 라우트의 채팅도 BUSY인지 확인한다. 실제 계정 로그인/로그아웃은 하지 않는다.
- `e2e/agent-selection.e2e.ts` 2개: Codex 선택·모델 ID 전달·실제 MCP 브리지 편집·resume·모델 변경 초기화·undo, API provider/model 전달·이전 대화 분리. `mcp-bridge.e2e.ts`는 initialize에서 받은 호출 앱 이름도 확인한다.
- 전체 E2E는 26개다. T2.13에서 기존 Codex 로그인 재사용(재로그인 요청 0회)과 설정창 닫기·자산 탭 변경 후 인증 완료·채팅 Codex 전환을 추가했다. 프로덕션 빌드·수동 편집·출력·백업 회귀를 포함한다. CLI 진짜 모델 턴은 자동 실행하지 않는다.
- 실제 로컬 Claude/Codex 계정 메타데이터 조회는 두 CLI 모두 authenticated, 이메일/구독 정보 제공 여부를 확인했다. 이메일 원문과 자격 증명은 검증 로그에 기록하지 않았다.

- T2.13 `connection-store.test.ts`: 헤더/채팅의 공유 계정 메타데이터, 인증 완료 시 진행 중인 오래된 조회 이후 새 상태 재조회. 헤더 native 계정창과 로그아웃 확인창의 Esc·오버레이 단축키 분리도 E2E로 확인한다.

## 단어 시간 기반 자막 검증 (T3.1)

- `transcription/__tests__/timestamps.test.ts`: 비균등 발화 시간·휴지·문장부호·공백 없는 언어, 누락/잘못된 시간 정규화, 다음 자막/오디오 끝 경계, 기존 segment 입력 호환.
- `service.test.ts`: 모델 재사용, 다운로드 취소 후 재시도, 동시 요청 거부, Worker 실패 후 재시도. `generate.test.ts`: 실제 EditorCore의 자막 삽입·undo/redo, revision 충돌 보존, 추출 중 취소, 중간 삽입 실패의 전체 롤백.
- `e2e/transcription.e2e.ts` 2개: 실제 WAV 가져오기·오디오 추출과 모의 인식 Worker를 사용해 모델 선택·단어 타이밍·휴지·한 번 undo/redo, 취소 후 재실행·인식 중 수동 편집 보호를 검증한다.
- 실제 모델 별도 확인(2026-12-01): Transformers.js 3.8.1, `onnx-community/whisper-tiny_timestamped`, q4 CPU, `return_timestamps: "word"`, chunk 30초/stride 5초. 공개 [JFK WAV](https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav)를 16kHz mono로 변환한 약 11초 입력에서 22단어를 반환했다. 첫 단어 0.30–0.70초, 마지막 10.10–10.76초. 기존 non-timestamped 모델의 cross_attentions 오류를 재현하고 timestamped 모델로 해결했다. 사용자 미디어 전송이나 유료 API 호출은 없다.
- 한국어·다른 모델·브라우저 실제 추론·WebGPU·장시간 성능은 미검증(K-031). 이 테스트를 통과한 것으로 기록하지 않는다.

## 자막 편집·파일 교환 검증 (T3.2)

- `subtitles/__tests__/interchange.test.ts` 7개: BOM/CRLF·한글·여러 줄·VTT 식별자/NOTE/스타일, 잘못된 cue·헤더, SRT/VTT 왕복·리터럴 태그·반올림 경계·최소 duration, 트랙별 출력·숨김 요소 제외, Command 내용/시간 변경·잘못된 입력·no-op·undo/redo.
- `e2e/subtitles.e2e.ts` 2개: VTT 가져오기 → 내용/시간 수정 → undo/redo → 실제 SRT/VTT 다운로드 → 삭제/undo → 저장/재열기. 잘못된 VTT/역전 시간은 상태를 보존하며 오류 필드로 포커스를 이동한다. 자막 입력 중 S 단축키가 편집을 실행하지 않고, 다른 텍스트 트랙은 출력에 포함하지 않는다.
- 전체 351 단위·통합 / 30 브라우저 테스트 통과(2026-12-01). VTT 고급 스타일·위치 왕복, 대량 자막 성능은 K-032.

## 소스 전사·캐시·시간 매핑 검증 (T3.3)

- `transcription/__tests__/source.test.ts` 5개: 같은 바이트의 새 File에서도 캐시 적중·디코딩/인식 생략, 파일 내용/모델/언어/force에 따른 무효화, 손상/구버전 레코드 재분석, 취소/잘못된 출력 저장 금지. 트림·배속·반복·부분 단어·음소거/원음 분리 매핑, 현재 매핑 자막 삽입/undo/redo·다른 프로젝트 결과 거부.
- `e2e/transcription.e2e.ts`의 소스 전사 2개: 실제 WAV 디코딩/다운믹스와 모의 모델로 IndexedDB 저장 → 2배속 시간 매핑 → 자막 생성/undo → 새로고침 → 캐시 적중 시 Worker 초기화 0회 → 강제 재분석. 취소·재시도는 자막을 추가하지 않으며 음성 믹스 생성과 동시 실행을 막는다.
- 브라우저가 처음 기대한 자막 수와 달리 2배속의 짧아진 휴지를 같은 자막으로 묶는 것을 확인했다. 이는 0.8초 분할 정책에 맞으므로 테스트의 개수 기대값을 수정하고 전사 E2E 4개를 다시 통과했다. 시간 경계는 0.10–1.15초로 확인했다.

## AI 음성 작업 수명 검증 (T3.4)

- `transcription/__tests__/jobs.test.ts` 5개: 즉시 작업 ID 반환·완료 후 한 번 undo/redo, 전사 페이지/현재 매핑, 수동 편집 충돌, 잘못된 입력/ID·진행 중 전사 조회·동시 실행 거부, 취소 후 재시도, 시간 제한·프로젝트 이탈·타 프로젝트 결과 격리, 빈 매핑의 무변경 실패.
- MCP E2E 2개 추가: 실제 브리지로 generate_subtitles 시작 → 패널 Running → 모의 Worker 완료 → get_transcription_job 완료 → get_transcript 페이지 → 실제 자막·undo/redo. 수동 편집 이후 완료는 STALE_REVISION으로 거부하고 취소/재요청도 기존 수동 편집을 보존한다.
- 전체 단위·통합 361개 / 브라우저 34개 통과. 실제 유료 LLM의 장시간 polling/응답 품질·한국어 실제 인식은 미검증(K-031/K-034). 생성된 MCP 정의 28개(registry), MCP batch 추가 1개는 별도다.

## 대본 구간 삭제·복원 검증 (T3.5)

- `transcription/__tests__/editing.test.ts` 3개: 연속 선택 사이 쉼 포함·비연속 구간 분리·반복 클립 격리·존재하지 않는 선택 거부. 계획 미리보기 무변경·전 트랙 동시 제거·소스 단어 매핑 갱신·한 번 원상 복원. 오른쪽부터 삭제·stale 계획 거부·후속 편집을 보존하는 rollback 거부·다른 씬에서 계획 조회/적용 거부.
- `e2e/transcription.e2e.ts`의 대본 편집 테스트: 실제 4초 영상+3초 WAV → 소스 분석(모의 인식) → 클립/단어 선택 → 삭제 미리보기 무변경 → 적용으로 영상 3.7초/오디오 2.7초(같은 0.3초 제거) → PlanCard 되돌리기로 원래 클립 ID/시간/선택 단어 복원.
- 전체 단위·통합 364개 / 브라우저 35개 통과. 임의 과거 구간의 비선형 복원·장시간 대본 탐색·실제 한국어 발음 경계는 미검증(K-031/K-035).

## 무음 분석·선택 제거 검증 (T3.6)

- `transcription/__tests__/silence.test.ts` 4개: 20ms RMS·짧은 휴지 제외·음량 threshold·시작/끝/중간 padding, 잘못된 설정/비정상 샘플 거부·취소, 추출 중 revision 변경 보호, 미리보기 무변경·선택한 구간만 전 트랙 동시 제거/복원·오래된 분석 거부.
- `e2e/silence.e2e.ts` 2개는 모의 음성 인식 없이 실제 로컬 오디오 추출/디코딩/RMS를 실행한다. 4초 영상+3초 WAV의 조용한 꼬리를 감지하고 후보 선택 → 계획 검토 → 영상 약 3.15초로 단축(발화 보호 padding) → rollback으로 원래 ID/시간을 복원한다. 분석 후 수동 편집은 stale 후보 계획을 거부하고 설정 변경은 기존 결과를 지운다.
- 전체 단위·통합 368개 / 브라우저 37개 통과. 실제 음성/배경음 혼합에서 threshold 정확도·긴 프로젝트·VAD는 미검증(K-036).

## 로컬 장면 후보·대표 이미지·분할 (T5.1)

- `vision/__tests__/scenes.test.ts` 6개: 색 변화·작은 변화·공간 재배치, 최소 장면/짧은 꼬리, 트림/배속 원본 시간 변환, 누락 프레임 거부, 동시 실행/취소·원본 교체·프로젝트 격리, 한 번 undo/redo·단일 장면 no-op.
- `e2e/scenes.e2e.ts` 2개: 새 `scenes-3s.webm`(직접 생성한 빨강/초록/파랑 각 1초, VP8 160×90 10fps)을 실제로 디코딩한다. 패널의 3장면/대표 JPEG·무편집 분석·한 번 분할/undo/redo를 확인하고, MCP 2배속의 클립/원본 시간 매핑·오래된 결과 거부·단일 장면 no-op도 확인했다. 모델/추론 Worker 모의가 필요 없다.
- 픽스처 재생성: `bun e2e/fixtures/make-scenes.ts`(기존 @napi-rs/canvas와 Playwright ffmpeg 사용, 새 의존성 없음).
- 전체 단위 446/446(65파일), E2E 49/49 + 선택 실모델 1 skip. 실제 화면 녹화 내용 이해·장시간/4K 정확도는 미검증(K-046). MCP 조회 결과에는 이미지 바이트가 없음을 E2E로 확인했다.


## 승인형 대표 프레임 전달 (T5.2)

- `src/vision/__tests__/frame-sharing.test.ts`: 완료 전 허용 차단, 기본 PERMISSION_DENIED, UI 부여/철회, 개수/중복/범위, 시간 매핑, 소스/타이밍/프로젝트 변경, undo 이력 불변. 에이전트 허용 플래그 위조와 4장 입력 차단.
- 실제 in-memory MCP SDK 클라이언트/서버의 text+image 블록·base64 텍스트 중복 제거. Anthropic/OpenAI 호환 변환과 모든 도구 응답 뒤 image 입력 순서. 서버의 JPEG 형식·400k base64·결과당 3장/요청당 6장 제한.
- runner 모의 모델로 실제 tool 실행 → 이미지 전송 → 기록/이벤트에 바이트 미보관 → 철회 후 재전송 차단을 검증한다. 브라우저 `scenes.e2e.ts`는 실제 합성 영상·로컬 stdio MCP로 UI 동의/철회와 이미지 JPEG 바이트/타임스탬프·분할 undo 후 재허용 필요를 확인한다. API 채팅 E2E는 실제 UI/runner와 모의 /turn으로 이미지 전달 및 철회 후 다음 요청의 미포함을 확인한다.
- 실제 구독 CLI/외부 API의 Vision 응답 품질과 실제 사용자 미디어 외부 전송은 검증하지 않는다(K-047/K-048). 새 의존성·저장 스키마 변경 없음.

## 저장된 화면 설명·설명 자막 (T5.3)

- `src/project/__tests__/analyses.test.ts`: v28→v29 변환/건너뜀, 트림·분할·2배속 클립으로의 원본 구간 매핑과 신뢰도 필터, AI 저장·조회(타임라인 위치)·자막 넣기 undo 1단계·교체·삭제 undo, 잘못된 입력 코드(INVALID_INPUT/OUT_OF_RANGE/NOT_FOUND)와 무변경, 백업 왕복·고아 분석 제외·v28 백업 가져오기.
- 변이 5종(트림 무시, 신뢰도 무시, 겹침 허용, v28 변환 제거, 고아 유지)이 모두 테스트에서 잡힌다.
- `e2e/descriptions.e2e.ts`: 실제 WebM 클립에 MCP로 설명 저장 → 새로고침 후에도 유지 → 블렌딩 탭 표시(모델·신뢰도)·구간 클릭 이동 → 자막 넣기/Ctrl+Z → AI의 신뢰도 0.5 이상만 넣기 → 분석 삭제 후 자막 유지.
- 실제 AI 모델의 설명 품질은 검증하지 않는다(K-049).

## 편집 제안·복합 편집 계획 (T5.4)

- `src/editing/__tests__/suggestions.test.ts`: 머뭇거림 병합/실제 단어 제외, 단어·2단어 반복(다른 클립·긴 간격 제외), 구간 병합·여집합·오른쪽부터 자르기, 무음+대본 제안 → 계획 미리보기(무변경) → 적용 → 오래된 제안 STALE → rollback, 화면 설명 하이라이트만 남기기 계획(모든 단계와 길이), 잘못된 선택 코드(OUT_OF_RANGE/INVALID_INPUT/NOT_FOUND), 분석 대상 없음·동시 실행 CONFLICT·취소.
- 변이 5종(왼쪽부터 자르기, 클립 너머 반복, stale 검사 제거, 작은 틈 자르기, "um" 제외)이 모두 잡힌다.
- `e2e/suggestions.e2e.ts`: 실제 WebM+WAV에서 패널로 무음·하이라이트 제안 → 제거 계획 미리보기(무변경)·적용(영상 3.15s, 오디오 3s)·rollback, MCP로 하이라이트만 남기기 계획(1s)·적용(모든 트랙)·undo.
- 실제 음성 인식 결과에 대한 머뭇거림/반복 정확도는 검증하지 않았다(대본은 단위 테스트의 고정 데이터, K-050).

## 스타일 프리셋 (T5.5)

- `src/presets/__tests__/presets.test.ts`: 텍스트/영상 클립 캡처(내용 미포함·페이드 초 변환·없는 그룹 거부), 효과 새 id·효과 키프레임만 제거, 라이브러리 이름 덮어쓰기·손상 항목 건너뜀·50개 상한·삭제, AI 저장 → 텍스트 2개+영상 1개 적용(undo 1단계, 내용/시간 불변) → 같은 스타일 no-op → 타입 불일치 전체 거부(무변경)·NOT_FOUND·삭제.
- 변이 5종(효과 id 재사용, 모든 키프레임 삭제, 타입 검사 생략, 대소문자 구분 덮어쓰기, 항상 변경)이 모두 잡힌다.
- `e2e/style-presets.e2e.ts`: 패널에서 클립 스타일 저장 → Shift 다중 선택 → 선택 클립 적용 → Ctrl+Z → 새로고침 후 프리셋 유지 → MCP 이름(대소문자 무시)으로 적용.
- runner 단위 테스트가 전체 도구 정의로 요청 스키마를 검증하므로 도구 수 상한 초과를 잡는다(이번에 64개 상한 문제를 발견).

## 쇼츠 (T5.6)

- `src/shorts/__tests__/shorts.test.ts`: cover 비율, 전체 화면 클립 cover·PiP 유지·텍스트 폭 비율, `make_short_format` 하이라이트 자르기(자막이 장면과 함께 이동)·캔버스·흐린 배경·undo 1단계·OUT_OF_RANGE, `create_short` 복사→열기→복사본만 변환·동시 실행 CONFLICT·열기 실패.
- 변이 4종(텍스트 폭만 비율, PiP도 cover, 왼쪽부터 자르기, 열기 확인 생략)이 모두 잡힌다.
- `src/services/video-cache/__tests__/service.test.ts`: 첫 프레임 전 동시 요청이 모두 프레임을 받는다(수정 전 실패), 밀린 요청은 현재 프레임.
- `e2e/shorts.e2e.ts`: 실제 WebM + 화면 설명 하이라이트 → 패널에서 쇼츠 복사본 → URL·캔버스 1080×1920·길이 1.5초·"(Short)" 이름·자막 0초 이동 → 미리보기 상단 흐린 배경 픽셀 → MP4 출력 9:16·상단 흐린 배경 픽셀 → 원본 프로젝트 캔버스/길이/이름 무변경.

## 성능·프레임 정확도 (T6.1)

- `e2e/perf.e2e.ts` + `e2e/perf/long-media.ts`: `bun run test:perf`. 일반 실행에서는 skip.
- `e2e/frame-accuracy.e2e.ts`(일반): 30프레임 15fps WebM(`fixtures/make-frames.ts`, 프레임마다 다른 색) → 프로젝트 15fps → 미리보기에서 Home 후 → 키로 0~29 순서대로, MP4 출력의 각 프레임 중간 시각에서 0~29, 길이 2초. 수정 전에는 미리보기가 `[0,0,2,3,3,…]`, 출력은 29프레임이었다.
- `src/services/video-cache/__tests__/service.test.ts`: 1ms 반올림 15/30fps 타임스탬프에서 모든 프레임(허용 오차 0이면 실패), 첫 프레임 전 동시 요청, 밀린 요청.
- `src/services/renderer/compositor/__tests__/wasm-compositor.test.ts`: 같은 풀 캔버스에 다른 프레임 버전이면 다시 업로드(버전 비교를 지우면 실패), 버전 없는 원본은 동일성 캐시.
- `src/services/renderer/__tests__/scene-exporter.test.ts`: 출력 프레임 수 올림.

## 타임라인 클립 창 (T6.2)

- `src/timeline/__tests__/visible-elements.test.ts`: 범위(화면 ± 한 화면, 1/4 화면 스냅, 크기 0이면 null), 600 클립 중 겹치는 것만·유지 id 포함·순서 유지, 범위 전체를 덮는 긴 클립.
- `e2e/timeline-windowing.e2e.ts`: 60개 1초 텍스트 클립 → 먼 클립 미마운트 → 끝으로 스크롤하면 마운트/처음 클립 해제 → 처음 클립 선택 후 스크롤해도 유지 → Delete로 59개. 선택 유지를 제거하면 실패함을 확인했다.
- 성능 수치는 `bun run test:perf`(docs/PERFORMANCE.md).

## 프록시 미디어 (T6.3)

- `src/media/proxy/__tests__/proxy.test.ts`: 크기 규칙(짧은 변 720, 짝수, 세로 영상, 720p 이하는 없음), 자동 조건(1080p 초과 영상만), 관리자(생성→저장→미리보기 파일, 원본 모드·기억, 실패 후 재시도, 작은 영상·이미지 거부, 취소 시 abort·저장 파일 삭제, 저장된 프록시 복원·없는 미디어 무시), `buildScene`(미리보기는 프록시 파일·`~proxy` 키, 출력은 원본).
- `e2e/proxy.e2e.ts`: `fixtures/large-1440p-1s.webm`(2560×1440, `bun e2e/fixtures/make-large.ts`)을 가져와 실제 브라우저 인코딩으로 프록시 준비 → 미리보기 색 확인 + 렌더 진단 카운터로 프록시만 디코딩 → 원본 토글 시 원본만 디코딩 → 새로고침 후 OPFS에서 유지 → 메뉴로 삭제 시 배지·토글 사라짐. 미리보기가 프록시를 무시하면 실패함을 확인했다.

## 비정상 종료 복구 (T6.4)

- `src/core/managers/__tests__/save-manager.test.ts`: 대기→저장 중→저장됨과 표시 기록·삭제, 실패 시 오류 상태·재시도 간격·표시 유지 후 성공, 즉시 재시도, 대기 중일 때만 flush, 이전 세션 표시 한 번 보고, 이 세션 표시는 무시, 일시 정지 중 변경 무시(force 제외).
- `src/project/__tests__/project-presence.test.ts`: 같은 프로젝트 두 탭이 서로 감지·닫으면 해제, 다른 프로젝트는 경고 없음·전환 반영, BroadcastChannel 없을 때.
- `e2e/save-recovery.e2e.ts`: 실제 IndexedDB `put` 실패로 저장 실패 표시→다시 시도→저장됨, 실패 상태에서 탭 닫기→다시 열면 미저장 알림·마지막 저장 상태(텍스트 2개)·한 번만, 두 번째 탭 경고와 닫힘 해제. 저장 오류를 삼키면 실패함을 확인했다.

## MP4/H.264·고해상도·A/V 싱크 (T6.5)

- `e2e/av-sync.e2e.ts`(약 2분): `fixtures/av-sync-1080p60.webm` + `av-sync-beeps.wav`(`bun e2e/fixtures/make-av-sync.ts`)를 0초에 놓고 MP4·WebM으로 출력, 출력 파일을 브라우저에서 프레임 단위로 이동해 흰 프레임 시각을, `decodeAudioData`로 삐 소리 시작을 찾아 1프레임(1/60초) 이내인지 확인. 출력 MP4를 새 프로젝트로 다시 가져와(H.264/AAC 가져오기) 한 번 더 출력·확인. 출력 오디오를 50ms 밀면 실패함을 확인했다.
- `e2e/high-res.e2e.ts`: 테스트 중 만든 3840×2160 PNG 가져오기, 설정의 사용자 지정 캔버스 3840×2160, 1초 MP4 출력이 4K로 디코딩되고 좌우 색 유지. 출력 시간은 로그(`EXPORT4K_MS`).

## GPU 경로·폴백 (T6.6)

- `src/services/renderer/compositor/__tests__/canvas2d-compositor.test.ts`: 대체 컴포지터의 배치·불투명도, 회전·뒤집기, 마스크·반전, 렌더 텍스처 캐시, GPU 블러 패스→시그마 변환, 경로 판별·소프트웨어 렌더러 인식. `ctx.filter`는 `bun test`의 @napi-rs/canvas에서 무시되므로 블러 픽셀은 E2E로 본다.
- `e2e/gpu-fallback.e2e.ts`: 같은 시나리오(1440p 빨강/파랑 영상 → 미리보기 → 블러 적용 → MP4 출력)를 GPU 경로(webgl2, 소프트웨어 표시)와 WebGPU·WebGL을 막은 페이지(canvas2d, 배너)에서 실행하고 페이지 오류 없음, 블러된 출력 픽셀이 두 경로에서 3/255 이내로 같은지 확인. 대체 컴포지터를 끄면 실패함을 확인했다.

## 실제 GPU·실제 한국어 인식 (선택형, 2026-12-04)

- `E2E_GPU=1`: `playwright.config.ts`가 화면 있는 Chrome을 Vulkan WebGPU로 연다(헤드리스는 하드웨어 WebGPU 캔버스를 검게 읽는다). `e2e/gpu-hardware.e2e.ts`가 webgpu·하드웨어 표시, 미리보기·블러·MP4 출력, 블러 픽셀이 소프트웨어 경로와 같은지 확인한다. 같은 설정으로 `high-res`·`av-sync`도 실제 GPU에서 돈다. 이때 `gpu-fallback`은 건너뛴다. 공용 시나리오는 `e2e/gpu-scenario.ts`.
- `E2E_STT=1`(네트워크 필요, 무료): `e2e/korean-stt.e2e.ts`가 Zeroth-Korean 시험셋(CC BY 4.0) 문장을 받아 1초 쉼으로 이은 WAV를 만들고, 자막 패널에서 한국어·실제 Whisper(기본 Small, `E2E_STT_MODEL`)로 자막을 만든다. 한글 포함, 글자 오류율 35% 미만, 문장마다 첫 자막이 실제 말 시작(오디오 RMS)보다 0.3초 넘게 이르지 않고 0.75초 넘게 늦지 않은지 확인한다. `E2E_STT_OFFSET`/`E2E_STT_SENTENCES`로 문장을 고를 수 있다. 보정(D-047) 전에는 최대 3.8초 빨라 실패했다.
- `src/transcription/__tests__/timestamps.test.ts`: 쉼으로 앞당겨진 단어 시작 보정, 짧은 앞 무음·무음 오디오는 그대로.

## 렌더링 진단·조각 인식 (T6.8, T6.9)

- `src/diagnostics/__tests__/render-check.test.ts`: 판정(정상/주의/문제/확인 불가), 요약 한 줄, 브라우저·OS 판별.
- `e2e/render-check.e2e.ts`: 설정 → 렌더링 진단 실행. headless는 webgl2·소프트웨어 "주의", GPU를 숨기면 canvas2d "주의", `E2E_GPU=1`이면 webgpu "정상". 색·블러는 모두 정상이어야 한다.
- `src/transcription/__tests__/speech-activity.test.ts`: 쉼에서 자르기(가장 긴 쉼의 가운데, 말 중간에서 자르지 않음, 쉼 없는 소리도 28초 이내), 무음 조각 제외, 쉼으로 번진 단어 끝 보정.
- `e2e/transcription.e2e.ts`: 모델을 바꾸면 한국어 기준 안내가 바뀐다.


## 내보내기 창 닫기 회귀 (T6.11)

- `e2e/export-background.e2e.ts`: 실제 인코더 capability probe만 잠깐 보류해 작업 도중 창을 확실히 닫는다. Escape·바깥 클릭·명시적 닫기 3경로에서 헤더 진행률·재열기·창이 닫힌 상태의 자동 다운로드를 확인하고 받은 MP4의 코덱/길이를 파싱한다. 가짜 export 결과를 반환하지 않는다.
- 재열기 후 명시적 취소는 다운로드하지 않고 다음 내보내기를 허용하는지 확인한다. 인코더 오류는 헤더 실패 표시·창을 닫은 후에도 보존·재시도로 정상 다운로드되는지 확인한다.
- 관련 foreground MP4/WebM·재생·트림·ko/en E2E도 함께 실행한다. 탭 자체 종료/브라우저 종료 후 작업 지속은 지원 범위 밖(K-059).
