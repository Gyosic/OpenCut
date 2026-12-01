# 알려진 문제 및 기술 부채

| ID | 내용 | 영향 | 대응 |
|---|---|---|---|
| K-001 | T1.7에서 양쪽 트림·재생·MP4/WebM 내보내기 검증 완료. 클립 이동 드래그, 수동 텍스트 UI, 이미지·MP4 가져오기, MP4 오디오 포함, 정밀 A/V 싱크는 미검증 | 남은 경로의 회귀 여부 불명 | 후속 E2E 추가 |
| K-002 | `SplitElementsCommand`/`InsertElementCommand`의 redo가 새 UUID를 만든다. 일반 redo에서도 선택 ID가 바뀔 수 있다 | 에이전트 트랜잭션은 redo 때 본문을 다시 실행해 대응함 | 필요 시 ID를 고정하도록 명령 개선 |
| K-003 | `InsertElementCommand`가 첫 미디어를 넣을 때 바꾸는 프로젝트 설정(canvas, fps)은 `pushHistory: false`라 undo로 복원되지 않는다 (classic 동작) | 첫 삽입을 undo해도 캔버스 크기가 유지됨 | 검토 후 수정 |
| K-004 | 가변 프레임레이트(VFR) 소스 정확도 미검증 | 싱크 오차 가능 | Phase 6 테스트 |
| K-005 | `onnxruntime-node`, `protobufjs` postinstall이 bun 신뢰 정책으로 차단됨 | 브라우저 STT에는 영향 없음. Node 측 transformers 사용 시 필요 | 필요해지면 `bun pm trust` |
| K-006 | 스티커 제공자(Iconify 등)의 아이콘 세트별 라이선스 차이 | 배포물 라이선스 표기 필요 | 배포 전 점검 |
| K-007 | `src/blog/query.ts`에 업스트림 Marble 워크스페이스 기본 키가 하드코딩되어 있어 블로그 페이지가 업스트림 CMS를 조회함 | 개인 데스크톱 앱에서는 불필요한 네트워크 요청 | 편집기 전용 빌드에서 마케팅 페이지 정리 시 제거 |
| K-008 | Biome 경고 16건 (classic 기존 코드) | 없음 | 해당 파일을 수정할 때 정리 |
| K-009 | T1.4에서 ko/en 기반과 셸(헤더·자산 탭·재생·내보내기·AI 상태) 번역 완료. 상세 자산/속성 패널·온보딩·프로젝트/단축키 대화상자·피드백·일부 타임라인 문구는 영어 | 화면에 두 언어가 섞임 | T1.8에서 점진 번역 |
| K-010 | `BatchCommand`는 부분 실패 시 롤백하지 않음 (classic) | 기존 UI 경로 한정 | AI 경로는 `AgentTransactionCommand` 사용. 기존 사용처 점검 필요 |
| K-011 | rewrite 스캐폴드(`apps/web`, `apps/desktop`)는 미사용이지만 CI(`moon ci`) 대상이고, 이 환경에는 Rust 툴체인이 없어 데스크톱 빌드 미검증 | CI 시간 증가 | 업스트림 병합 정책 결정 시 정리 |
| K-012 | 내보내기 옵션이 mp4/webm과 품질 4단계뿐 (해상도, FPS, 코덱, 비트레이트, MOV 없음) | §9 요구 미충족 | Phase 1~6 |
| K-013 | LLM provider는 모의 서버로만 검증했고 실제 Anthropic/OpenAI API 호출은 하지 않음(키 미설정, 유료 호출은 사용자 승인 필요) | 실제 응답 형식·오류 차이 미확인 | 사용자가 `.env.local`에 키를 넣은 뒤 T2.7 러너로 수동 확인 |
| K-014 | `@anthropic-ai/sdk` 1.x는 API 키를 `Authorization: Bearer`로 보낸다(`x-api-key` 아님). 프록시나 게이트웨이를 끼울 경우 헤더 처리 확인 필요 | 없음(공식 엔드포인트) | 참고 |
| K-015 | MCP 브리지는 탭 하나만 연결한다(마지막 탭 우선) | 헤더 AI 버튼이 상태를 보여주고 "Use this tab"으로 되찾을 수 있다(T2.10) | 해결(설계상 제약은 유지) |
| K-016 | BridgeHub는 프로세스 메모리에 있다. dev 서버 재시작이나 HMR 시 대기 중인 호출이 실패할 수 있다. 탭은 EventSource가 자동 재연결한다 | 개발 중 일시 오류 | 재시도로 해결 |
| K-017 | 백그라운드 탭에서 브라우저가 타이머·이벤트를 늦추면 MCP 호출이 30초 TIMEOUT 날 수 있음(미검증) | 긴 대기 | 탭을 앞으로. 필요 시 Web Lock·알림 검토 |
| K-018 | 사용자가 실사용으로 MCP 연동이 동작함을 확인했다(2026-12-01). Claude Desktop, Codex 설정 예시는 미검증 | 설정 차이 가능 | 사용자 피드백 |
| K-019 | E2E는 시스템 Chrome(`channel: "chrome"`)과 Playwright가 내려받은 ffmpeg(픽스처 재생성 시)에 의존한다. moon CI에서는 실행하지 않는다(`runInCI: false`) | CI 회귀 감지 안 됨 | CI 정책 결정 시(K-011) |
| K-020 | 웹서버를 `next start`로 띄우면 `output: standalone` 경고가 뜬다(classic 설정). 동작에는 문제없음 | 경고 로그 | 배포 방식 정리 시 |
| K-021 | `next/font/google`의 Inter 빌드 시 Google Fonts에 접속한다. 네트워크 제한 환경에서 `Failed to fetch Inter`로 빌드 실패를 재현함. 네트워크 허용 후 프로덕션 빌드/E2E는 성공 | 오프라인 빌드 불가. 앱의 로컬 편집/출력과 별개 | 추후 폰트 로컬 번들 또는 시스템 폰트 정책 검토. 이번 작업에서 의존성/폰트 라이선스 범위는 변경하지 않음 |
