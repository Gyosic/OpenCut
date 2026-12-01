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
| Unit | bun test | 29개 파일, 233개 통과 (classic 174 + 에이전트 도구 27 + LLM provider 16 + MCP 브리지 16) |
| MCP 브리지 E2E (수동) | 프로덕션 서버 + 시스템 Chrome(playwright-core) + MCP stdio 클라이언트 | 2026-12-01 통과. 확인 항목: NO_EDITOR, 탭 연결, add_text(한국어), STALE_REVISION, split, 배치 롤백, undo, 탭 종료 후 NO_EDITOR. 스크립트는 T1.2 하네스에 편입 예정 |
| Integration (헤드리스 EditorCore) | bun test + `src/agent/__tests__/fixtures.ts` | 실제 매니저와 Command로 에이전트 도구 검증. IndexedDB 저장만 끔 |
| LLM provider | bun test + 모의 서버 | Anthropic은 `Bun.serve` SSE 모의 서버로 SDK 스트리밍 경로와 요청 본문 검증. OpenAI 호환은 fetch 주입. 실제 API 호출은 미검증(K-013) |
| E2E | Playwright + 로컬 Chrome | **미구축** (T1.2) |
| Regression | 위 단위 테스트 + E2E 시나리오 | E2E 구축 후 |
| Rendering | 내보내기 결과 프레임 비교 | 미구축 |
| Performance | 장시간·대용량 샘플 | 미구축 |

## 3. 필수 시나리오 추적 (프롬프트 §12)

| # | 시나리오 | 검증 방법 | 상태 |
|---|---|---|---|
| 1 | 영상 불러와 수동 편집 후 출력 | E2E | 미검증 |
| 2 | AI 명령으로 분할·삭제 | 통합 테스트 (`split_clip`, `remove_time_range`, `delete_clips`) | 도구 수준 통과. LLM 경로는 미구현 |
| 3 | AI 수정 결과가 타임라인에 반영 | 통합 테스트 (scenes 상태 검사) | 통과 (UI 렌더 E2E는 미검증) |
| 4 | AI 결과를 사용자가 직접 수정 | 통합 테스트 "undo reverts the last AI edit; manual edits…" | 통과 |
| 5 | AI 작업 실행 취소 | 통합 테스트 (undo 1단계, batch undo) | 통과 |
| 6 | 한국어 자동 자막 생성·수정 | E2E + 모델 다운로드 | 미검증 (`ko` 언어 추가됨) |
| 7 | 대본 삭제 시 정확한 구간 제거 | `remove_time_range` 소스 오프셋 검증 | 기반 통과. 대본 기능은 미구현 |
| 8 | 무음 제거 후 A/V 싱크 | `remove_time_range` 다중 트랙 테스트 | 기반 통과. 무음 감지는 미구현 |
| 9 | 그래픽·모자이크 미리보기=출력 | 렌더 비교 | 미구현 |
| 10 | 저장 후 재열기 상태 유지 | E2E (IndexedDB) | 미검증 |
| 11 | AI 비활성 시 수동 편집 정상 | 빌드·서버 실행 (Provider 없음) | 부분 통과 (빌드·라우트) |
| 12 | AI 실패·취소 시 프로젝트 무손상 | 롤백 테스트 (트랜잭션, batch) | 통과 |
| 13 | 기존 기능 회귀 없음 | classic 테스트 174개 | 통과 |
| 14 | API 키 비노출 | 서버 프록시 설계 (D-005), 로그 검사 | 미구현 |

## 4. 원칙

- 실행하지 않은 테스트를 통과로 보고하지 않는다. 미검증은 "미검증"으로 적는다.
- 버그를 고칠 때는 재현 테스트를 먼저 만든다.
- 에이전트 도구는 반드시 성공 경로, 실패 코드, undo 동작을 테스트한다.
