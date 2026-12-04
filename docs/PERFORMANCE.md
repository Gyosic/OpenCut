# 성능 기준선

T6.1에서 만든 성능 측정과 그 결과다. 숫자는 이 기기에서 잰 값이다. 다른 기기와 비교할 때는 같은 명령으로 다시 잰다.

## 실행

```sh
cd apps/editor
bun run test:perf                      # 10분 영상 + 10분 WAV, 300 조각(600 클립)
E2E_PERF_MINUTES=2 E2E_PERF_CLIPS=50 bun run test:perf   # 빠른 확인
bun e2e/perf/long-media.ts 10          # 긴 미디어만 미리 생성
```

- 처음 실행하면 긴 미디어를 만든다(10분 기준 약 20초). Playwright의 ffmpeg(LGPL, VP8)로 640×360 15fps VP8과 22.05kHz 모노 WAV를 `node_modules/.cache/opencut-perf-media/`에 만든다. 커밋하지 않는다.
- 결과는 `apps/editor/test-results/perf/report.json`에 남는다. 일반 `bun run test:e2e`에서는 건너뛴다(`E2E_PERF` 없으면 skip).
- 단언은 큰 퇴행만 잡는다: 분할 배치 성공, 클립 수, 먼 이동 p95 < 5초, 재생 > 5fps. 나머지 숫자는 기록용이다.

## 측정 방법

- 미리보기 변화: 페이지에서 미리보기 캔버스를 매 animation frame마다 32×18로 줄여 해시하고, 바뀐 시각을 기록한다. 이동 지연은 키 입력부터 다음 변화까지, 재생 fps는 5초 동안의 변화 횟수다.
- 렌더 구간: `window.__renderPerf = true`이면 렌더러가 구간별 시간을 모으고 60프레임마다 `window.__renderPerfSummary`(frames, windowMs, spans, counters)에 남긴다. 프로덕션 빌드는 console을 지우므로 이 값으로 읽는다.
- 긴 작업: `PerformanceObserver("longtask")`. 메모리: Chrome `performance.memory.usedJSHeapSize`.
- 편집: MCP 브리지로 `split_at_time`을 100개씩 배치(브리지 한도) 실행, `set_clip_properties` 왕복 10회, `undo`.
- 출력: 처음 60초만 남기고 기본 설정(MP4)으로 출력해 다운로드까지 잰다.

## 기준선 (2026-12-03)

기기: Intel Core i7-14700HX(28 스레드), RAM 62GB, Linux, Google Chrome 158 headless(시스템 Chrome). 10분 640×360 15fps VP8 + 10분 WAV.

| 항목 | 값 |
|---|---|
| 가져오기(두 파일이 미디어 패널에 보일 때까지) | 0.18초 |
| 타임라인에 추가(클립 2개) | 0.30초, 첫 프레임 표시 0.37초 |
| 먼 위치 이동(처음↔끝 근처) 미리보기 반영 | p50 45ms, p95 71ms |
| 5초 이동 미리보기 반영 | p50 50ms, p95 59ms |
| 재생 시 미리보기 고유 프레임 | 15fps(원본 15fps), 긴 작업 0 |
| 재생 프레임당 렌더 | syncTextures 1.7ms, resolve 0.9ms, renderFrame 0.7ms |
| 300 조각 분할(600 클립, 배치 3회) | 0.31초 |
| 600 클립에서 편집 왕복(브리지 포함) | p50 61ms, p95 74ms. 50 클립 때는 p50 18ms |
| 600 클립이 처음 그려질 때 긴 작업 | 최대 0.63초 |
| 줌 인/아웃 6단계씩 | 긴 작업 0 |
| JS 힙 | 시작 38MB → 가져온 뒤 70MB → 600 클립 173MB → 출력 후 134MB |
| 60초 MP4 출력 | 20.0초(실시간의 3.0배) |

### T6.2 이후 (2026-12-03, 같은 기기)

타임라인이 보이는 범위 근처의 클립만 그린다(D-043). 600 클립 기준:

| 항목 | T6.1 | T6.2 |
|---|---|---|
| 600 클립이 처음 그려질 때 긴 작업 | 634ms | 88ms |
| 편집 왕복 p50 / p95 | 61 / 74ms | 19 / 24ms |
| undo | 47ms | 19ms |
| 300 조각 분할(배치 3회) | 311ms | 76ms |
| JS 힙(600 클립) | 173MB | 47MB |

이동·재생·출력은 변화 없다(이동 p95 76ms, 15fps, 60초 출력 19.5초).

헤드리스(DOM·Command만, `bun test` 탐색): 3,000+3,000 클립에서 이동 0.3ms, 범위 삭제 2.7ms, 타임라인 조회 5ms, 직렬화 6.5ms. 데이터 모델·Command 경로는 병목이 아니다.

## 이 측정으로 찾아 고친 문제 (D-042)

1. **이동 후 미리보기가 옛 프레임을 계속 보임**: 디코더가 캔버스 3개를 돌려 쓰는데 컴포지터는 캔버스 객체가 같으면 텍스처를 다시 올리지 않았다. 이동한 프레임이 화면의 캔버스에 그려지면 1:55로 이동해도 0초 화면이 남았다. 프레임 키(미디어 id@타임스탬프)를 텍스처 버전으로 비교한다.
2. **15/30fps WebM의 세 프레임 중 하나를 건너뜀**: WebM 타임스탬프는 1ms 단위라 k/fps에서 시작하는 프레임이 최대 0.5ms 늦게 찍힌다. 정확한 프레임 시각으로 찾으면 앞 프레임이 아직 유효해서 재생이 10fps로 보였고 프레임 단위 이동도 같은 화면을 두 번 보였다. 1ms 뒤를 찾는다.
3. **출력에서 마지막 프레임이 빠짐**: 길이가 프레임의 정수배가 아닌 미디어(30프레임 WebM은 1.99967초)에서 프레임 수를 내림으로 계산했다. 끝 전에 시작하는 모든 프레임을 출력한다.

`e2e/frame-accuracy.e2e.ts`(일반 E2E)가 15fps WebM 30프레임을 미리보기에서 한 프레임씩, 출력 MP4에서 각 프레임 중간 시각으로 모두 순서대로 확인한다.

## 남은 일

- 많은 클립(T6.2 완료): 보이는 범위 밖 클립을 그리지 않아 위 표처럼 줄었다. 아주 낮은 줌(전체가 한 화면)에서는 모든 클립이 보이므로 효과가 없다.
- 고해상도(T6.3/T6.5): 위 기준선은 640×360이다. T6.5에서 출력 시간을 쟀다(같은 기기, headless Chrome, 소프트웨어 H.264): 1920×1080 60fps 4초 MP4(영상+오디오) 31초(실시간의 0.13배, 약 7.7프레임/초), 3840×2160 30fps 1초 정지 이미지 MP4 12.5초(약 2.4프레임/초). 1080p 초과 영상은 720p 프록시로 미리보기한다(D-044). 프록시 생성 시간·용량, 긴 4K 영상 미리보기는 아직 재지 않았다(K-054, K-056).
- 실제 GPU: 위 수치는 모두 headless Chrome의 WebGL2(SwiftShader, 소프트웨어) 경로다(T6.6에서 확인). 사용자 환경의 경로는 `window.__opencutRenderer`로 확인할 수 있다.
- 기기별 렌더링 진단(설정 → 렌더링 진단, T6.8). 다른 컴퓨터의 결과 한 줄을 받으면 여기에 추가한다.

  | 기기·OS·브라우저 | 경로 | 결과 | 블러 Δ | 720p 1초 출력 |
  |---|---|---|---|---|
  | RTX 4060 Laptop, Linux, Chrome(Vulkan WebGPU) | webgpu | 정상 | 0 | 0.18초 |
  | 같은 PC, headless Chrome(SwiftShader) | webgl2 소프트웨어 | 주의 | 1 | 6.7초 |
  | 같은 PC, GPU 차단 | canvas2d | 주의 | 0 | 0.41초 |

  GPU 차단(Canvas 2D) 출력이 SwiftShader보다 빠른 것은 단순한 테스트 화면을 CPU로 바로 그리기 때문이다. 영상·효과가 많은 실제 프로젝트에서는 이 차이가 그대로 유지된다고 보지 않는다(미측정).
- 하드웨어 GPU(2026-12-04, RTX 4060 Laptop, Linux, `E2E_GPU=1 bun run test:e2e e2e/gpu-hardware.e2e.ts e2e/high-res.e2e.ts e2e/av-sync.e2e.ts`, 화면 있는 Chrome + Vulkan WebGPU):

  | 항목 | 소프트웨어(WebGL2 SwiftShader) | 하드웨어 WebGPU |
  |---|---|---|
  | 1440p 1초 + 블러 MP4 출력 | 7.9초 | 0.74초 |
  | 4K MP4 출력(`high-res.e2e.ts`) | 12.5초 | 1.8초 |
  | 한국어 53초 음성 인식(Whisper Small q4, `korean-stt.e2e.ts`) | 99초(CPU) | 80초 |
