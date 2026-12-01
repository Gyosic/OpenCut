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
| Unit | bun test | 30개 파일, 238개 통과 (classic 174 + 에이전트 도구 27 + LLM provider 16 + MCP 브리지 16 + 활동 기록 5) |
| Integration (헤드리스 EditorCore) | bun test + `src/agent/__tests__/fixtures.ts` | 실제 매니저와 Command로 에이전트 도구 검증. IndexedDB 저장만 끔 |
| LLM provider | bun test + 모의 서버 | Anthropic은 `Bun.serve` SSE 모의 서버로 SDK 스트리밍 경로와 요청 본문 검증. OpenAI 호환은 fetch 주입. 실제 API 호출은 미검증(K-013) |
| E2E | Playwright 1.65.1 + 시스템 Chrome (`bun run test:e2e`, `moon run editor:test-e2e`) | 10개 시나리오. 기존 4개(`agent-status`, `manual-editing` 2개, `mcp-bridge`) + `export-playback` 3개(양쪽 트림, 소스 오프셋, undo/redo, 재생·정지·재시작, 트림 후 MP4/WebM 실제 출력) + `i18n` 3개(ko/en 전환·저장·프로젝트 무변경, 잘못된 언어 값, 선택 상자 단축키 보호). 전체 20/20(2회 반복), 이후 강화한 출력 검증 4/4 추가 통과. PROGRESS.md 참조 |
| Regression | 위 단위 테스트 + E2E 시나리오 | E2E 구축 후 |
| Rendering | 실제 다운로드 파일 파싱 + Chrome 디코딩 | `export-playback.e2e.ts`: 길이·해상도·코덱·오디오 유무, 서로 다른 시각의 비검정 프레임, WebM 오디오 신호 RMS 검증. 편집 전후 모든 프레임 비교와 정밀 A/V 싱크는 미검증 |
| Performance | 장시간·대용량 샘플 | 미구축 |

## 3. 필수 시나리오 추적 (프롬프트 §12)

| # | 시나리오 | 검증 방법 | 상태 |
|---|---|---|---|
| 1 | 영상 불러와 수동 편집 후 출력 | E2E | 불러오기·분할·삭제 및 트림 후 MP4(무음)/WebM(오디오 포함) 출력 검증. 프레임 정확도·장시간 A/V 싱크는 미검증 |
| 2 | AI 명령으로 분할·삭제 | 통합 테스트 (`split_clip`, `remove_time_range`, `delete_clips`) | 도구 수준 통과. LLM 경로는 미구현 |
| 3 | AI 수정 결과가 타임라인에 반영 | 통합 테스트 + E2E `mcp-bridge` | 통과 (타임라인 UI에 표시됨) |
| 4 | AI 결과를 사용자가 직접 수정 | 통합 테스트 "undo reverts the last AI edit; manual edits…" | 통과 |
| 5 | AI 작업 실행 취소 | 통합 테스트 (undo 1단계, batch undo) | 통과 |
| 6 | 한국어 자동 자막 생성·수정 | E2E + 모델 다운로드 | 미검증 (`ko` 언어 추가됨) |
| 7 | 대본 삭제 시 정확한 구간 제거 | `remove_time_range` 소스 오프셋 검증 | 기반 통과. 대본 기능은 미구현 |
| 8 | 무음 제거 후 A/V 싱크 | `remove_time_range` 다중 트랙 테스트 | 기반 통과. 무음 감지는 미구현 |
| 9 | 그래픽·모자이크 미리보기=출력 | 렌더 비교 | 미구현 |
| 10 | 저장 후 재열기 상태 유지 | E2E (IndexedDB, 새로고침) | 통과 |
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
