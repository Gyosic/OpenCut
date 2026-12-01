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
| E2E | Playwright 1.65.1 + 시스템 Chrome (`bun run test:e2e`, `moon run editor:test-e2e`) | 4개 통과, 반복 실행 안정. `agent-status`(헤더 연결 표시, 작업 이력, 두 번째 탭이 연결을 가져감, "Use this tab"으로 되찾기). `manual-editing`(영상 가져오기 → 추가 → S 분할 → Delete → Ctrl+Z/Shift+Z → 새로고침 유지, 오디오 가져오기), `mcp-bridge`(MCP stdio → 탭 편집 → UI 반영, STALE_REVISION, 배치 롤백, Ctrl+Z, 탭 종료 후 NO_EDITOR). 픽스처는 `e2e/fixtures/make-fixtures.ts`로 생성 |
| Regression | 위 단위 테스트 + E2E 시나리오 | E2E 구축 후 |
| Rendering | 내보내기 결과 프레임 비교 | 미구축 |
| Performance | 장시간·대용량 샘플 | 미구축 |

## 3. 필수 시나리오 추적 (프롬프트 §12)

| # | 시나리오 | 검증 방법 | 상태 |
|---|---|---|---|
| 1 | 영상 불러와 수동 편집 후 출력 | E2E | 불러오기·분할·삭제 통과. **출력(내보내기)은 미검증** |
| 2 | AI 명령으로 분할·삭제 | 통합 테스트 (`split_clip`, `remove_time_range`, `delete_clips`) | 도구 수준 통과. LLM 경로는 미구현 |
| 3 | AI 수정 결과가 타임라인에 반영 | 통합 테스트 + E2E `mcp-bridge` | 통과 (타임라인 UI에 표시됨) |
| 4 | AI 결과를 사용자가 직접 수정 | 통합 테스트 "undo reverts the last AI edit; manual edits…" | 통과 |
| 5 | AI 작업 실행 취소 | 통합 테스트 (undo 1단계, batch undo) | 통과 |
| 6 | 한국어 자동 자막 생성·수정 | E2E + 모델 다운로드 | 미검증 (`ko` 언어 추가됨) |
| 7 | 대본 삭제 시 정확한 구간 제거 | `remove_time_range` 소스 오프셋 검증 | 기반 통과. 대본 기능은 미구현 |
| 8 | 무음 제거 후 A/V 싱크 | `remove_time_range` 다중 트랙 테스트 | 기반 통과. 무음 감지는 미구현 |
| 9 | 그래픽·모자이크 미리보기=출력 | 렌더 비교 | 미구현 |
| 10 | 저장 후 재열기 상태 유지 | E2E (IndexedDB, 새로고침) | 통과 |
| 11 | AI 비활성 시 수동 편집 정상 | 빌드·서버 실행 (Provider 없음) | 부분 통과 (빌드·라우트) |
| 12 | AI 실패·취소 시 프로젝트 무손상 | 롤백 테스트 (트랜잭션, batch) | 통과 |
| 13 | 기존 기능 회귀 없음 | classic 테스트 174개 | 통과 |
| 14 | API 키 비노출 | 서버 프록시(D-005), provider 테스트(오류 메시지에 키 없음), config 응답 | 통과 (단위). MCP 경로는 키를 쓰지 않음 |

## 4. 원칙

- 실행하지 않은 테스트를 통과로 보고하지 않는다. 미검증은 "미검증"으로 적는다.
- 버그를 고칠 때는 재현 테스트를 먼저 만든다.
- 에이전트 도구는 반드시 성공 경로, 실패 코드, undo 동작을 테스트한다.
