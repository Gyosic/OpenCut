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

| 종류 | 도구 | 현황 (2026-12-01) |
|---|---|---|
| Unit | bun test | 39개 파일, 315개 통과 (기존 266 + i18n 7 + 에이전트 루프·HTTP 호출·채팅 스토어 22 + 편집 계획 9 + Claude CLI 등록 2·실행/파서 7·채팅 CLI 모드 2) |
| Integration (헤드리스 EditorCore) | bun test + `src/agent/__tests__/fixtures.ts` | 실제 매니저와 Command로 에이전트 도구 검증. IndexedDB 저장만 끔 |
| LLM provider | bun test + 모의 서버 | Anthropic은 `Bun.serve` SSE 모의 서버로 SDK 스트리밍 경로와 요청 본문 검증. OpenAI 호환은 fetch 주입. 실제 API 호출은 미검증(K-013) |
| E2E | Playwright 1.65.1 + 시스템 Chrome (`bun run test:e2e`, `moon run editor:test-e2e`) | 12개 시나리오. 기존 4개(`agent-status`, `manual-editing` 2개, `mcp-bridge`) + `export-playback` 3개(양쪽 트림, 소스 오프셋, undo/redo, 재생·정지·재시작, 트림 후 MP4/WebM 실제 출력) + `i18n` 3개(ko/en 전환·저장·프로젝트 무변경, 잘못된 언어 값, 선택 상자 단축키 보호). `project-backup` 2개(동일/새 브라우저 복원·미디어 해시·재생·undo 분리, 손상 파일 재시도와 기존 상태 보존) 추가. T1.8에서 `i18n` 상세 화면 1개(텍스트 속성·변형 탭·타임라인 도구 모음 접근 이름·단축키 대화상자·한국어 프로젝트 목록과 날짜) 추가. T2.8에서 `agent-chat` 3개(provider 없음 안내, 모의 모델 턴으로 add_text 실행·도구 결과 재전송·Ctrl+Z, 대기 중 중지 시 revision 불변) 추가. T2.9에서 `edit-plans` 2개(MCP로 제안 → 헤더에서 검토·적용·되돌리기, 이후 편집으로 오래된 계획의 STALE_REVISION → 다시 미리보기 → 적용) 추가. `agent-chat-cli` 2개(가짜 CLI `test/fake-claude.ts`로 구독 모드 자동 선택·브리지 편집·세션 이어가기·undo, 중지 후 다음 메시지) 추가, 총 20개. 최종 실행 결과는 PROGRESS.md 참조 |
| Regression | 위 단위 테스트 + E2E 시나리오 | E2E 구축 후 |
| Rendering | 실제 다운로드 파일 파싱 + Chrome 디코딩 | `export-playback.e2e.ts`: 길이·해상도·코덱·오디오 유무, 서로 다른 시각의 비검정 프레임, WebM 오디오 신호 RMS 검증. 편집 전후 모든 프레임 비교와 정밀 A/V 싱크는 미검증 |
| Performance | 장시간·대용량 샘플 | 미구축 |

## 3. 필수 시나리오 추적 (프롬프트 §12)

| # | 시나리오 | 검증 방법 | 상태 |
|---|---|---|---|
| 1 | 영상 불러와 수동 편집 후 출력 | E2E | 불러오기·분할·삭제 및 트림 후 MP4(무음)/WebM(오디오 포함) 출력 검증. 프레임 정확도·장시간 A/V 싱크는 미검증 |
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
