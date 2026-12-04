# 프로젝트 데이터 모델

타입 정의는 `apps/editor/src/project/types.ts`, `src/timeline/types.ts`, `src/services/storage/types.ts`에 있다.

## 1. 현재 구조 (classic, 스키마 버전 29)

```text
TProject
├─ metadata: { id, name, thumbnail?, duration, createdAt, updatedAt }
├─ settings: { fps: FrameRate{numerator,denominator}, canvasSize, canvasSizeMode,
│              originalCanvasSize, background(color|blur) }
├─ scenes: TScene[]            (main scene 1개 + 추가 씬)
│   └─ TScene { id, name, isMain, bookmarks[], tracks: SceneTracks }
│       └─ SceneTracks { overlay: (Video|Text|Graphic|Effect)Track[], main: VideoTrack, audio: AudioTrack[] }
│           └─ elements: TimelineElement[]
├─ currentSceneId
├─ timelineViewState?: { zoomLevel, scrollLeft, playheadTime }
└─ version: 28
```

### 타임라인 요소 공통 필드

| 필드 | 의미 | 좌표계 |
|---|---|---|
| `startTime` | 타임라인 위 시작 | 타임라인 시간 |
| `duration` | 타임라인 위 길이 (배속 반영) | 타임라인 시간 |
| `trimStart` / `trimEnd` | 소스 앞뒤에서 잘라낸 양 | **소스 시간** |
| `sourceDuration?` | 소스 전체 길이 | 소스 시간 |
| `retime?` | `{ rate, maintainPitch }` (video/audio) | — |
| `fadeIn?` / `fadeOut?` | `MediaTime` (video/audio), 클립 타임라인 시작/끝 기준 선형 페이드 길이. 없으면 페이드 없음. 합이 클립보다 길면 재생 때 비율 축소. 분할 시 왼쪽 fadeIn·오른쪽 fadeOut만 유지(T3.7, D-027). 스키마 v28에 추가된 선택 필드 | — |
- `transitionIn?: { type: "crossfade" | "dip"; duration: MediaTime }` (영상/이미지, T4.4, D-030): 같은 트랙에서 바로 앞에 붙은 클립에서 들어오는 전환. 클립 시간은 바꾸지 않으며, 분할 시 오른쪽 조각은 갖지 않는다.
| `animations?` | 키프레임 (요소 시작 기준 상대 시간) | 요소 로컬 시간 |

- 모든 시간은 `MediaTime`(정수 tick)이다. `TICKS_PER_SECOND`는 `opencut-wasm`에 정의되어 있다. 타임라인 시간과 소스 시간은 같은 tick 단위지만 **의미가 다른 좌표계**다. 소스 위치는 `trimStart + clipTime × rate`이고 `retime/`가 계산한다.
- 프레임 정렬은 프로젝트 `fps`(유리수) 기준이다. VFR 소스는 디코더(mediabunny)가 타임스탬프로 처리한다. 검증은 KNOWN_ISSUES K-004.
- 요소 타입: `video`, `image`, `audio`(upload|library), `text`, `sticker`, `graphic`, `effect`.

### 저장

| 데이터 | 저장소 |
|---|---|
| 프로젝트 JSON(씬, 설정) | IndexedDB |
| 미디어 메타데이터 | IndexedDB |
| 미디어 파일 바이트 | OPFS(원본 복사본, 비파괴) |
| 파형, 비디오 프레임 캐시 | 메모리, 서비스 캐시 |
| UI 설정, 단축키 | localStorage |

- 자동 저장: `SaveManager`가 scenes/timeline 변경을 구독하고 800ms 디바운스로 저장한다.
- 마이그레이션: `services/storage/migrations/` v0→v29. 변환 함수마다 테스트가 있다. 스키마를 바꿀 때는 **새 버전 번호와 transformer, 테스트를 함께 추가**한다.

## 프로젝트 백업 파일 (T1.5, D-014)

- `.opencut` 컨테이너 v1은 프로젝트 스키마 v29(v28 백업은 가져올 때 v29로 변환)의 직렬화 데이터와 가져온 미디어 원본 바이트를 포함한다. 형식·사용 방법은 [PROJECT_BACKUP.md](PROJECT_BACKUP.md).
- 프로젝트/씬 날짜는 ISO 문자열로 저장하고 가져오기 때 Date로 복원한다. 런타임 AudioBuffer와 blob URL은 저장하지 않는다. 영상/오디오/이미지 메타데이터에 이미 정의된 `fps`, `hasAudio`도 저장/로드한다.
- 복원은 새 프로젝트 ID를 발급하고 기존 씬·트랙·요소·미디어 ID 참조를 유지한다. 미디어는 새 프로젝트의 IndexedDB/OPFS 공간에 저장하고 프로젝트를 마지막에 등록한다.
- 프로젝트 전환 시 이전 프로젝트의 undo/redo·선택·재생 위치는 이어받지 않는다. 저장된 편집 데이터는 로드 경로로만 초기화하고 기존 프로젝트의 타임라인을 직접 수정하지 않는다.
- 백업 컨테이너 버전은 프로젝트 스키마 버전과 별개다. v29의 `analyses`도 백업에 포함되며 백업에 없는 미디어의 분석은 내보낼 때 제외한다.

## T3.1 전사 런타임 데이터

현재 `TranscriptionResult.words`는 `{ text, start, end }[]`이며 혼합 타임라인 오디오의 초 단위 좌표다. 단어 데이터는 메모리에만 있고 생성한 자막은 기존 TextElement로 저장된다. 저장 스키마는 v28 그대로다. T3.3은 아래 별도 파생 저장소를 추가했다.

## T3.3 소스 전사 파생 저장소

`SourceTranscript`는 프로젝트별 IndexedDB `video-editor-transcripts-<projectId>` / `transcripts` v1에 저장한다. `{ id, version:1, projectId, mediaId, mediaHash, modelId, model, modelVersion, language, duration, text, words:[{text,start,end}], createdAt }`이며 시간은 소스 초다. `language`는 요청 언어(auto 포함)이며 실제 감지 언어를 꾸며내지 않는다. 키는 미디어 ID·SHA-256·모델·파이프라인 버전·언어다. 새 파일 객체/새로고침에서도 내용 해시가 같으면 재사용한다. zod 검증 실패/구버전은 miss로 처리한다.

프로젝트/백업 스키마는 바뀌지 않는다. 전사 캐시는 `.opencut`에 포함되지 않으며 복원 후 재분석한다. 삭제한 프로젝트의 캐시는 비우고 제거한 미디어의 이전 캐시는 프로젝트 삭제까지 남을 수 있다. 아래 `project.analysis.*`는 여전히 향후 통합 저장 설계이며 현재 구현 위치가 아니다.

## 2. 추가 예정 데이터 (설계)

모든 신규 필드는 optional로 추가하고, 마이그레이션은 버전만 올리는 no-op 변환으로 처리해 기존 프로젝트와 호환을 유지한다.

| 데이터 | 위치(안) | 비고 |
|---|---|---|
| 전사(STT) 결과 | `project.analysis.transcripts[mediaId]` = `{ model, modelVersion, language, segments[{start,end,text,words[{start,end,text,confidence}]}] }` | 소스 시간 기준이라 편집해도 재사용 가능. 미디어 해시로 캐시 키 |
| 미디어 분석 결과 | `project.analysis.items[]` = `{ id, mediaId, kind, start, end, label, data, confidence, model, modelVersion, createdAt }` | §4.9 요구 필드. 소스 시간 기준 |
| 객체 추적 | `analysis.items(kind: "track")`의 `data.keyframes[{t, box}]` | 모자이크 요소가 참조 |
| AI 작업 이력 | `project.agent.history[]` = `{ id, request, toolCalls[{name,input,result}], revisionBefore, revisionAfter, status, createdAt }` | API 키, 응답 원문 저장 안 함 |
| AI 편집 계획 | `project.agent.plans[]` = `{ id, baseRevision, steps[{tool,input,reason}], status }` | |
| 사용자 프리셋 | IndexedDB 별도 스토어 `presets` | 프로젝트 간 공유 |
| 렌더 설정 | `project.settings.export?` | |

전사와 분석 결과는 **소스 시간**으로 저장하고, 화면에 보일 때 타임라인 시간으로 사상한다. 그래서 클립을 자르거나 옮겨도 다시 분석할 필요가 없다.

## T3.5 대본 편집 상태

선택은 `{ elementId, wordIndexes[] }`의 UI 상태이며 원본 전사 단어를 지우거나 저장 스키마를 바꾸지 않는다. 현재 매핑으로 삭제 계획의 타임라인 구간을 만든다. EditPlan의 탭 메모리 메타데이터에 sceneId를 추가해 다른 씬에서의 적용을 막는다. 복원은 Command undo이며 전사 원본과 소스 미디어는 유지된다.

## T5.1 장면 분석 런타임 데이터

SceneJob은 프로젝트/씬/클립 ID·상태·실제 샘플 간격·후보 장면 배열을 탭 메모리에 둔다. 각 장면의 start/end/representative는 클립 로컬 초이고 sourceStart/sourceEnd/sourceRepresentative는 원본 초, timelineStart/timelineEnd는 분석 시 타임라인 초다. 원본 File 참조와 클립 timing fingerprint가 맞지 않으면 stale이다. score는 히스토그램 변화량(0~1)이며 의미 해석의 신뢰도가 아니다. 대표 JPEG는 탭 메모리에만 있고 get_scene_job JSON에는 넣지 않는다(T5.2는 최대 640px, 승인 후 get_scene_frames로 별도 전달). 기존 프로젝트 v28/백업은 변경하지 않으며 저장 분석 구조는 T5.3에서 마이그레이션과 함께 도입한다.


T5.2 런타임 확장: `SceneJob.framesShared`는 기본 false인 UI 전용 동의 상태다. 원본/타이밍/프로젝트/씬 변경 후 false로 철회하고 undo로 복구하지 않는다. 대표 JPEG는 최대 640px(패널 표시 160px)이며 영속 저장하지 않는다. 내장 `AgentToolResultMessage.sceneFrames`는 jobId/sceneIndexes 참조만 기록에 보관한다. `images`는 매 요청 직전에 권한을 확인해 채우는 임시 전송 필드이며 결과 이력/프로젝트/백업에 저장하지 않는다. 기존 프로젝트 버전/마이그레이션은 변경하지 않았다(D-037).

## 저장된 화면 설명 (T5.3, 스키마 v29, D-038)

`TProject.analyses?: MediaAnalysis[]` (v28→v29 마이그레이션은 빈 배열을 추가한다).

| 필드 | 의미 |
|---|---|
| `id`, `mediaId` | 분석 ID, 설명한 영상 미디어 |
| `kind` | `"visual-description"` |
| `schemaVersion` | 레코드 형식 버전, 현재 1 |
| `origin`, `model` | `"ai"`/`"user"`, AI가 스스로 밝힌 모델 이름(검증 불가) |
| `createdAt` | ISO 문자열 |
| `sceneJobId?`, `language?` | 근거가 된 장면 분석, 언어 |
| `segments[]` | `{start, end, text, confidence}`. **원본 초**, 순서대로·겹침 없음, 원본 길이 이내, 텍스트 300자, 신뢰도 0–1(모델 자체 추정) |

한도: 프로젝트당 100개, 분석당 200구간. 변경은 `SetProjectAnalysesCommand`(undo 가능)로만 한다. 자막으로 넣을 때 현재 타임라인의 해당 미디어 영상 클립(분할·트림·배속)에 원본 구간을 매핑해 새 텍스트 트랙에 넣는다.

