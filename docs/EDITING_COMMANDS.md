# 공통 편집 명령 인터페이스

수동 UI와 AI 에이전트는 **같은 Command 계층**을 쓴다. 이 문서는 두 경로의 진입점과 규칙을 정리한다.

```text
UI 입력/단축키 ─► actions/ ─► TimelineManager 등 ─┐
                                                  ├─► Command ─► CommandManager.execute ─► history
AI 도구 호출 ─► AgentToolRegistry ─► 도구.run ─────┘           (revision++, ripple, reactors)
                 (스키마 검증, 트랜잭션, revision 검사)
```

## 1. Command 계층 (`apps/editor/src/commands/`)

| 규칙 | 설명 |
|---|---|
| 형태 | `execute(): CommandResult \| undefined`, `undo()`, `redo()`(기본은 `execute()` 재호출) |
| 상태 저장 | 대부분 실행 직전 `SceneTracks` 스냅샷을 저장하고 undo 때 복원한다 |
| 선택 영역 | 결과의 `selection` 패치를 `CommandManager`가 적용하고 undo 때 복원한다 |
| 리플 | `CommandManager.isRippleEnabled`이면 실행 후 트랙별 리플을 적용한다. `Command.handlesRipple === true`인 명령은 제외한다(신규) |
| revision | `execute`/`push`/`undo`/`redo`/`clear`마다 `CommandManager.getRevision()`이 증가한다(신규) |
| 주의 | `SplitElementsCommand`, `InsertElementCommand`는 실행할 때마다 새 UUID를 만든다. 그래서 redo하면 ID가 바뀐다 |
| 주의 | `InsertElementCommand`는 배치에 실패해도 예외 없이 no-op으로 끝난다. 호출자가 결과를 확인해야 한다 |
| 주의 | 빈 overlay/audio 트랙은 reactor가 명령 실행 직후 제거한다. 그래서 단독 `AddTrackCommand`는 효과가 없다 |

## 2. 에이전트 도구 계층 (`apps/editor/src/agent/`)

| 파일 | 역할 |
|---|---|
| `types.ts` | `ReadTool` / `EditTool` / `HistoryTool`, 결과 타입, `define*Tool` 헬퍼 |
| `registry.ts` | `AgentToolRegistry`: `definitions()`(JSON Schema), `execute()`, `executeEditBatch()` |
| `transaction.ts` | `AgentTransactionCommand`: 하위 명령 묶음. 실패 시 역순 롤백, 변경이 없으면 기록하지 않음 |
| `errors.ts` | `AgentToolError(code)`, `AgentNoChange` |
| `state.ts` | 프로젝트·트랙·클립 조회, 존재 검증, 모델용 직렬화 |
| `time.ts` | 초 ↔ 프레임 정렬 `MediaTime` 변환 (D-008) |
| `tools/` | 도구 구현 |

### 실행 흐름

1. `registry.execute({ editor, call: { name, input }, expectedRevision? })`
2. zod 스키마로 입력을 검증한다. 실패하면 `INVALID_INPUT`.
3. `expectedRevision`이 현재 값과 다르면 `STALE_REVISION`.
4. 도구 종류별로 처리한다.
   - `read`: 바로 실행하고 결과를 반환한다.
   - `history`: `editor.command.undo()/redo()`를 호출한다.
   - `edit`: `AgentTransactionCommand`로 감싸 `editor.command.execute()`를 호출한다. 결과는 history 한 항목이 된다.
5. 결과 형식:
   - 성공: `{ ok: true, tool, output, changed, revision }`
   - 실패: `{ ok: false, tool, error: { code, message, details? }, revision }`

`executeEditBatch({ label, calls })`는 여러 edit 호출을 **하나의 트랜잭션**으로 실행한다. 편집 계획 적용과 복합 명령에 쓴다. 입력을 모두 먼저 검증하고, 하나라도 실패하면 전체를 롤백한 뒤 `failedIndex`를 반환한다.

### 오류 코드

| 코드 | 의미 |
|---|---|
| `INVALID_INPUT` | 스키마 위반 (형식, 범위, 필수 필드) |
| `NOT_FOUND` | 클립, 트랙, 미디어 ID가 없음 |
| `OUT_OF_RANGE` | 시간이나 값이 허용 범위를 벗어남 (예: 클립 밖 분할 지점) |
| `CONFLICT` | 겹침, 트랙 타입 불일치, 배치 실패 |
| `STALE_REVISION` | 읽은 뒤 타임라인이 바뀜 |
| `NO_PROJECT` | 열린 프로젝트 없음 |
| `UNSUPPORTED` | 이 클립·트랙 타입에 적용 불가 |
| `UNKNOWN_TOOL`, `INTERNAL` | 알 수 없는 도구, 내부 오류 |

## 3. 도구 목록 (구현됨)

시간 입출력 단위는 모두 **초**다. 편집 도구는 각각 undo 1단계다.

| 도구 | 종류 | 입력 | 부작용 |
|---|---|---|---|
| `get_project_state` | read | — | 없음. `revision` 포함 |
| `get_timeline` | read | — | 없음 |
| `get_media_assets` | read | — | 없음 |
| `get_selected_clips` | read | — | 없음 |
| `get_current_playhead` | read | — | 없음 |
| `split_clip` | edit | `clipId`, `time` | 클립 1개를 둘로 나눔. 오른쪽 조각에 새 ID |
| `split_at_time` | edit | `time`, `trackIds?` | 해당 시각을 지나는 모든 클립 분할 |
| `delete_clips` | edit | `clipIds[]`, `ripple=false` | 클립 삭제. ripple이면 같은 트랙 뒤 클립을 당김 |
| `remove_time_range` | edit | `start`, `end`, `trackIds?`, `closeGap=true` | 경계 분할 → 내부 삭제 → 이후 클립 당김(모든 대상 트랙 동시, 싱크 유지) |
| `move_clip` | edit | `clipId`, `start`, `trackId?` | 겹침이나 타입 불일치면 `CONFLICT` |
| `set_clip_speed` | edit | `clipId`, `rate`(0.01–5), `maintainPitch=true`, `ripple=true` | 길이 변경. ripple이면 뒤 클립을 따라 이동 |
| `set_clip_properties` | edit | `clipId`, `volumeDb`(-60~+20 dB, 0 = 원래)/`muted`/`fadeIn`/`fadeOut`(초)/`opacity`/`hidden`/`position`/`scale`/`rotation` | 타입별 적용 가능 여부 검증. 페이드 합이 클립보다 길면 `OUT_OF_RANGE`, 0은 페이드 제거(D-027) |
| `normalize_loudness` | job | `clipIds[]`(1–50), `targetLufs=-16`(-40~-5), `peakCeilingDb=-1` | 로컬 BS.1770 측정 후 모든 클립 볼륨을 Command 1개로 적용. 즉시 job id 반환. 측정 중 타임라인이 바뀌면 적용하지 않음(`STALE_REVISION`). 키프레임/라이브러리 오디오는 `UNSUPPORTED` |
| `get_loudness_job` / `cancel_loudness_job` | read / job | `jobId` | 상태·진행·클립별 측정 LUFS/피크/볼륨 전후·제한 이유 / 실행 중 취소(타임라인 불변) |
| `duck_music` | job | `clipIds[]`(1–20), `duckDb=-12`(-40~-1), `attack=0.2`(0–3 s), `release=0.5`(0–5 s), `thresholdDb=-40`(-70~-10), `replaceKeyframes=false` | 음악 클립을 뺀 믹스다운에서 소리 구간을 찾아 각 음악 클립에 볼륨 키프레임을 Command 1개로 작성. 즉시 job id 반환. 기존 볼륨 키프레임은 `CONFLICT`(replaceKeyframes로 덮어씀), 소리 없음 `OUT_OF_RANGE`, 분석 중 편집 `STALE_REVISION` |
| `get_ducking_job` / `cancel_ducking_job` | read / job | `jobId` | 상태, 찾은 소리 구간(최대 100개), 클립별 키프레임 수·감소 시간(초) |
| `list_sound_effects` | read | `query?` | 기본 효과음 목록(id, 이름, 한국어 이름, 분류, 길이, 키워드). 한국어 검색 가능 |
| `add_sound_effect` | edit | `effectId`, `start`, `trackId?`(오디오 트랙), `volumeDb?` | 생성한 WAV를 미디어에 추가(프로젝트에 이미 있으면 재사용)하고 오디오 클립을 Command 1개로 삽입. 모르는 id `INVALID_INPUT`, 오디오 트랙이 아니거나 겹치면 `CONFLICT` |
| `generate_narration` | job | `text`(1–4000자), `start`, `provider?`(command/system/openai), `voice?`, `speed?`(0.5–2), `trackId?`, `volumeDb?` | 로컬 서버 음성 엔진으로 WAV를 만들어 미디어+오디오 클립을 Command 1개로 삽입. 즉시 job id 반환. 엔진 없음 `NO_PROVIDER`, 엔진 실패 `PROVIDER_FAILED`, 지정 트랙 겹침 `CONFLICT` |
| `get_narration_job` / `cancel_narration_job` | read / job | `jobId` | 상태, 사용한 엔진, 완료 시 클립 id·트랙·시작/끝(초) |
| `add_text` | edit | `text`, `start`, `duration`, 스타일, `trackId?` | 텍스트(자막) 클립 추가 |
| `update_text` | edit | `clipIds[]`, `text?`, 스타일 | 텍스트·스타일만 변경. 영상 구간은 바꾸지 않음 |
| `add_graphic` | edit | `shape`(arrow/speech-bubble/rectangle/ellipse/polygon/star), `start`, `duration`, `params?`, `position?`/`scale?`/`scaleX?`/`scaleY?`/`rotation?`, `opacity?`, `trackId?` | 그래픽 트랙(없으면 생성)에 추가. params는 도형 정의로 검증(D-028) |
| `update_graphic` | edit | `clipIds[]`, `params?`, 변형 | 여러 그래픽을 Command 1개로 변경. 하나라도 잘못되면 변경 없음, 같으면 no-op |
| `apply_effect` | edit | `clipIds[]`, `effect`(mosaic/color-correction/blur), `params?` | 시각 클립에 효과 추가, 이미 있으면 파라미터 갱신. Command 1개, 정의 기반 검증(D-029). 오디오 클립은 UNSUPPORTED |
| `remove_effect` | edit | `clipIds[]`, `effect` | 해당 종류 효과 제거. 없으면 no-op |
| `set_transition` | edit | `clipIds[]`, `type`(crossfade/dip/none), `duration?`(초, 기본 0.5, 최대 5) | 같은 트랙에서 바로 앞에 붙은 클립에서 들어오는 전환. 클립 시간 불변. 이웃 없는 crossfade는 CONFLICT, 영상/이미지 외 UNSUPPORTED(D-030) |
| `remove_track` | edit | `trackId` | overlay/audio 트랙 삭제. main 트랙은 거부 |
| `undo` / `redo` | history | — | 마지막 편집(수동 포함) 취소·재실행 |
| `create_edit_plan` | read | `title`, `rationale?`, `steps[]{tool,input,note?}` (1–50) | 편집 단계를 시험 실행해 미리보기(추가/삭제/변경 클립, 길이 전후)를 만든다. 타임라인·revision·이력 불변. 실패 단계는 `details.failedIndex` |
| `preview_edit_plan` | read | `planId` | 현재 타임라인 기준으로 다시 시험 실행하고 미리보기 revision 갱신 |
| `list_edit_plans` | read | — | 열린 프로젝트의 계획과 이력 상태(draft/applied/applied_with_later_edits/undone/rolled_back) |
| `apply_edit_plan` | history | `planId` | `executeEditBatch` 한 트랜잭션·undo 1단계. 미리보기 이후 타임라인이 바뀌면 `STALE_REVISION`, 이미 적용이면 `CONFLICT` |
| `rollback_edit_plan` | history | `planId` | 계획이 가장 최근 undo 항목일 때만 undo. 이후 편집이 있으면 `CONFLICT` |
| `discard_edit_plan` | read | `planId` | 초안만 삭제 |

예정 도구(AI_AGENT_DESIGN.md §5): `add_media_to_timeline`, `trim_clip`, `duplicate_clip`, `add_keyframe`, `apply_effect`, `detect_silence`, `save_project`, `render_video` 등.

## 4. 새 도구를 추가하는 방법

1. `tools/`에 `defineEditTool({ name, description, input: z.object(...), run })`을 작성한다.
2. `run` 안에서는 `requireTracks/requireElement`로 존재를 검증하고, 상태 변경은 **반드시 `tx.run(new XxxCommand(...))`** 으로 한다. `editor.timeline.*`처럼 history를 직접 쓰는 API를 호출하지 않는다.
3. 아무것도 바뀌지 않는 정상 상황에서는 `throw new AgentNoChange(msg)`를 던진다.
4. `tools/index.ts`의 `DEFAULT_AGENT_TOOLS`에 등록한다.
5. `__tests__/agent-tools.test.ts`에 헤드리스 `EditorCore` 기반 테스트(성공, 실패 코드, undo)를 추가한다.

## 5. 장시간 음성 작업 (T3.4)

| 도구 | 종류 | 입력 | 동작 |
|---|---|---|---|
| `transcribe_media` | job | `mediaId`, `language=auto`, `modelId=whisper-small`, `force=false` | 소스 전사/캐시 불러오기를 시작하고 ID 즉시 반환. 타임라인 불변 |
| `generate_subtitles` | job | 위와 같음 | 완료 시 프로젝트/씬·시작 revision이 같으면 자막 트랙을 Command 트랜잭션으로 추가. 한 번 undo |
| `get_transcription_job` | read | `jobId?` | 상태·진행·실패 코드·완료 트랙 ID. 생략하면 현재 프로젝트/씬의 최근 작업 |
| `get_transcript` | read | `jobId`, `offset=0`, `limit=200`(최대 500) | 완료한 작업의 소스 단어와 현재 타임라인 매핑. 언어는 요청 언어 |
| `cancel_transcription_job` | job | `jobId` | 진행 중 작업 취소. 완료한 편집은 undo로 취소 |

`job`은 시작 시 expectedRevision을 검사하지만 즉시 편집하지 않는다. 자막 작업의 비동기 완료 경계에서 revision을 재검사하고 기존 자막 삽입의 `AgentTransactionCommand`/`tx.run`을 사용한다. 취소/프로젝트 이탈/시간 제한은 적용을 막는다. job은 edit batch/계획 미리보기에 넣을 수 없다. 성공/실패/취소/충돌·undo는 `transcription/__tests__/jobs.test.ts`와 MCP E2E로 검증한다. 기본 registry는 22개 코어 도구 + 계획 6개, MCP의 추가 batch 도구는 별도다.

## 6. 대본 기반 삭제·복원 (T3.5)

UI가 선택 클립의 소스 단어를 현재 시간 구간에 사상하고 오른쪽부터 `remove_time_range(closeGap:true)` 계획을 만든다. 기존 preview/apply/rollback과 하나의 Command history를 공유한다. 모든 트랙을 같은 구간만큼 이동해 싱크를 유지한다. 계획은 프로젝트와 씬 양쪽에 묶이며 다른 씬에서 조회/적용은 NOT_FOUND다. 복원은 가장 최근 계획일 때 rollback 또는 일반 undo이고, 나중 편집을 덮어쓰지 않는다.

## 7. 무음 후보 제거 (T3.6)

로컬 RMS 분석은 프로젝트/씬/revision에 묶인 후보를 반환한다. 사용자가 선택한 구간(최대 50개)을 오른쪽부터 remove_time_range 계획으로 미리 보고 적용한다. 분석/설정/후보 선택은 편집 이력을 바꾸지 않으며, 적용만 한 트랜잭션·undo 1단계다. 변경된 타임라인의 오래된 분석은 STALE_REVISION으로 거부한다.

## 장면 감지·분할 (T5.1)

`detect_scenes({clipId, interval:0.5, threshold:0.45, minScene:0.5})`는 로컬 분석 job을 시작한다. `get_scene_job({jobId})`으로 상태·후보/대표 시각을 읽고, jobId를 생략하면 현재 프로젝트/씬 작업을 나열한다. `cancel_scene_job`은 취소한다. `split_at_scenes({jobId})`는 검토한 경계에서 해당 클립만 한 번 undo로 분할한다. 분석 중/후 클립 timing이나 원본이 바뀌면 적용을 거부한다. 단일 장면은 changed:false다. 읽기 결과는 이미지 데이터/내용 설명을 포함하지 않는다.


### T5.2 승인형 이미지 조회

`get_scene_frames({jobId, sceneIndexes:[0,2]})`는 read 도구다. 사용자가 해당 완료 분석의 AI 프레임 공유를 허용해야 하며 1~3개의 중복 없는 0-based 인덱스를 받는다. 이미지당 JPEG base64 400,000자, 긴 변 최대 640px. 출력 구간 start/end와 timelineTime은 타임라인 초, sourceTime은 원본 초이며 MCP는 텍스트 메타데이터와 image 블록을 반환한다. 실패: PERMISSION_DENIED(동의 없음), STALE_REVISION(클립 변경), NOT_FOUND(다른 프로젝트/씬/만료), INVALID_INPUT(형식/개수/중복), OUT_OF_RANGE(장면 인덱스). 동의 자체를 부여하는 AI 도구는 없다. 조회/동의/철회는 Command/undo를 만들지 않는다. 단위 테스트와 실제 로컬 MCP E2E로 차단/허용/철회 및 undo 후 재허용 필요를 확인한다.

### 저장된 화면 설명 (T5.3)

- `save_visual_descriptions({clipId | mediaId, model, segments:[{sourceStart, sourceEnd, text, confidence}], language?, sceneJobId?, replaceAnalysisId?})`: edit. 원본 초, 순서대로·겹침 없음. 타임라인은 바꾸지 않고 프로젝트 `analyses`만 바꾼다(undo 가능). 실패: INVALID_INPUT(clipId/mediaId 둘 다 또는 없음), OUT_OF_RANGE(겹침·원본 길이 초과·개수 한도), NOT_FOUND(클립/미디어/장면 분석), UNSUPPORTED(영상이 아님), STALE_REVISION(장면 분석이 오래됨), CONFLICT(다른 미디어의 분석).
- `get_visual_descriptions({mediaId?, analysisId?})`: read. 구간마다 현재 타임라인 위치(`onTimeline`)를 함께 반환한다.
- `insert_description_captions({analysisId, segmentIndexes?, minConfidence=0})`: edit. 새 최상단 텍스트 트랙에 자막을 넣는다(undo 1단계). 보이는 구간이 없으면 OUT_OF_RANGE.
- `delete_visual_descriptions({analysisId})`: edit. 넣은 자막은 그대로 둔다.

### 편집 제안 (T5.4)

- `find_edit_suggestions({silence=true, thresholdDb=-40, minSilence=0.5, padding=0.15, speech=true, highlightQuery?})`: job. 무음(혼합 음량), 완료된 대본의 머뭇거림·반복, 화면 설명 하이라이트를 모은다. 편집하지 않는다. 실패: INVALID_INPUT(근거 없음), CONFLICT(이미 실행 중), NO_PROJECT. 완료 전 타임라인이 바뀌면 job이 STALE_REVISION으로 실패한다.
- `get_edit_suggestions({jobId?})`: read. 제안 `{id, kind: silence|filler|repeat|highlight, action: remove|keep, start, end, reason, score}`와 stale.
- `cancel_edit_suggestions({jobId})`.
- `plan_edit_suggestions({jobId, mode=remove|keep, suggestionIds?, title?})`: read(계획 생성). remove는 고른 제거 제안을 합쳐 자르고, keep은 고른 하이라이트 밖을 자른다. 결과는 `create_edit_plan`과 같은 계획/미리보기이며 `apply_edit_plan`/`rollback_edit_plan`으로 적용·되돌린다. 실패: STALE_REVISION(분석 후 편집), CONFLICT(미완료), NOT_FOUND(제안 id), INVALID_INPUT(모드와 다른 종류), OUT_OF_RANGE(대상 없음·50개 초과·전체가 하이라이트).

### 스타일 프리셋 (T5.5)

- `list_style_presets()`: read. 사용자 라이브러리의 프리셋과 그룹.
- `save_style_preset({clipId, name, groups?})`: job(타임라인 무변경, undo 없음). groups = text|look|transform|audio, 기본은 클립이 가진 전부. 같은 이름은 덮어쓴다. 실패: NOT_FOUND(클립), UNSUPPORTED(그 타입에 없는 그룹), OUT_OF_RANGE(50개 초과).
- `apply_style_preset({preset: id|이름, clipIds, groups?})`: edit, 여러 클립 undo 1단계. 타입별로 받을 수 있는 그룹만 적용, 하나도 못 받는 클립이 있으면 UNSUPPORTED로 전체 거부. 이미 같으면 no-op. 실패: NOT_FOUND(프리셋/클립).
- `delete_style_preset({preset})`: job. 이미 적용한 클립은 그대로.

### 쇼츠 (T5.6)

- `make_short_format({keepRanges?, fit=contain|cover, background=blur|keep})`: edit, 현재 프로젝트를 1080×1920으로 undo 1단계 변환. keepRanges(타임라인 초, 최대 50) 밖은 모든 트랙에서 잘라 간격을 닫는다. 타임라인 끝 이후에서 시작하는 구간은 OUT_OF_RANGE.
- `create_short({...같은 입력, name?})`: job. 저장 → 프로젝트·미디어 복사 → 복사본 열기 → `make_short_format` → 저장. 원본은 바뀌지 않는다. 진행 중이면 CONFLICT, 복사본을 열지 못하면 job이 CONFLICT로 실패.
- `get_short_job({jobId?})`: read. running/complete(복사본 projectId와 결과)/failed.
