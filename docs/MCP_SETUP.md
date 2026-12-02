# MCP로 구독형 AI 앱에서 편집하기

Claude Desktop, Claude Code, Codex CLI처럼 MCP를 지원하는 앱은 OpenCut 편집기를 도구로 쓸 수 있다. API 키는 필요 없다. 사용량은 각 앱의 구독 한도에서 차감된다. 구조는 [AI_AGENT_DESIGN.md §6](AI_AGENT_DESIGN.md)과 D-012에 있다.

## 1. 편집기 실행

```sh
cd apps/editor
bun run dev            # 또는 bun run build && bun run start
```

브라우저에서 `http://localhost:3000`을 열고 프로젝트를 연다. 편집기 탭이 열려 있어야 도구가 동작한다. 여러 탭을 열면 마지막에 연 탭이 연결된다.

## 2. MCP 서버 등록

MCP 서버는 `apps/editor/scripts/opencut-mcp.ts`다. 아래 예시의 `/ABS/PATH`는 저장소의 절대 경로로 바꾼다. GUI 앱은 PATH를 상속하지 않을 수 있으므로 `bun`도 절대 경로(`which bun`)로 적는 것이 안전하다.

포트를 바꿨다면 환경변수 `OPENCUT_URL`(기본 `http://localhost:3000`)을 지정한다. 이 값은 이 컴퓨터(localhost, 127.0.0.1, ::1)를 가리켜야 한다.

### Claude Code (CLI)

가장 간단한 방법은 등록 스크립트다. bun과 서버 스크립트의 절대 경로로 등록하므로 어느 폴더에서 `claude`를 실행해도 연결된다.

```sh
cd apps/editor
bun run mcp:claude            # user 범위(모든 폴더). 기존 user 범위 opencut 항목은 교체
bun run mcp:claude --local    # 이 저장소에서 claude를 실행할 때만
bun run mcp:claude --print    # 실행할 명령만 출력
claude mcp list               # "opencut ... ✔ Connected" 확인
```

직접 등록하려면: `claude mcp add --scope user opencut -- /절대경로/bun /ABS/PATH/apps/editor/scripts/opencut-mcp.ts`. 포트를 바꿨다면 `OPENCUT_URL=http://localhost:3001 bun run mcp:claude`.

대화 없이 한 번만 실행할 수도 있다(`-p`). 도구 사용 확인 창이 없으므로 허용할 도구를 지정한다.

```sh
claude -p "타임라인 보여줘" --allowedTools "mcp__opencut__get_timeline"
claude -p "0~5초에 '안녕하세요' 자막 넣어줘" --allowedTools "mcp__opencut__*"
```

### Claude Desktop

설정 파일 `claude_desktop_config.json`에 추가한다. 위치는 앱의 Settings → Developer → Edit Config에서 열 수 있다.

```json
{
  "mcpServers": {
    "opencut": {
      "command": "/home/USER/.bun/bin/bun",
      "args": ["/ABS/PATH/apps/editor/scripts/opencut-mcp.ts"],
      "env": { "OPENCUT_URL": "http://localhost:3000" }
    }
  }
}
```

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.opencut]
command = "bun"
args = ["/ABS/PATH/apps/editor/scripts/opencut-mcp.ts"]
```

### 편집기 화면 채팅에서 쓰기 (Claude CLI 구독 모드)

Claude Code CLI가 설치되어 있고 로그인되어 있으면(`claude`를 한 번 실행해 로그인), 편집기 왼쪽 **AI 채팅** 탭이 API 키 없이 **Claude CLI (구독)** 모드로 동작한다. 별도 등록은 필요 없다. 서버가 메시지마다 `claude -p`를 opencut 도구만 쓰도록 실행한다(D-018).

- 서버가 `claude`를 못 찾으면 `CLAUDE_CLI_PATH=/절대경로/claude`를 `apps/editor/.env.local`에 넣고 서버를 다시 시작한다. 모델은 `CLAUDE_CLI_MODEL`(예: `sonnet`)로 바꿀 수 있다.
- API 키도 설정되어 있으면 채팅 탭 위쪽에서 방식을 고른다. CLI 모드는 `.env.local`의 API 키를 쓰지 않는다.
- 같은 대화는 CLI 세션으로 이어진다. "새 대화"를 누르면 새 세션이 된다.


MCP는 AI 앱이 연결을 시작하는 구조다. 편집기가 AI를 부르는 것이 아니다.

| 필요한 것 | 이유 |
|---|---|
| 편집기 서버(`bun run dev`)와 프로젝트가 열린 브라우저 탭 | 도구가 이 탭의 프로젝트를 편집한다. 탭이 없으면 `NO_EDITOR` |
| AI 앱(Claude Code 세션, Claude Desktop, Codex) | AI 앱이 MCP 서버(`opencut-mcp.ts`)를 자식 프로세스로 실행하고, 대화도 그 앱에서 한다 |

- MCP 서버는 따로 켤 필요가 없다. AI 앱이 시작할 때 자동으로 실행하고 앱을 닫으면 함께 종료된다.
- Claude Code는 대화형 `claude` 세션이 열려 있는 동안, 또는 `claude -p` 한 번 실행하는 동안만 연결된다. Claude Desktop은 앱이 실행 중이면 된다.
- AI 앱 없이 편집기만 켜면 수동 편집은 정상 동작하고 헤더 AI 상태만 대기로 보인다.

## 4. 사용

- AI 앱에서 "타임라인 보여줘", "3초 지점에서 잘라줘", "0~5초에 '안녕하세요' 자막 넣어줘"처럼 요청한다.
- 편집 결과는 열려 있는 편집기에 바로 반영된다.
- 편집 도구 호출 하나, 또는 `apply_edit_batch` 하나가 undo 한 단계다. 편집기에서 Ctrl+Z를 누르거나 AI에게 undo를 요청하면 된다.
- 삭제·구간 제거처럼 큰 편집은 AI가 먼저 **편집 계획**을 만든다. 계획은 타임라인을 바꾸지 않고 무엇이 삭제·추가·변경되는지와 길이 변화를 보여 준다. AI에게 "적용해"라고 답하거나, 편집기 헤더 **AI** 버튼(검토 대기 개수 배지)의 편집 계획에서 **적용/버리기**를 누른다. 적용된 계획은 undo 한 단계이며 **되돌리기** 또는 Ctrl+Z로 취소한다.
- AI가 생각하는 동안 사용자가 타임라인을 바꾸면 편집이 `STALE_REVISION`으로 거부된다. AI는 타임라인을 다시 읽은 뒤 편집한다.

## 5. 문제 해결

| 증상 | 원인과 조치 |
|---|---|
| `NO_EDITOR` | 편집기 탭이 없다. 프로젝트를 연다 |
| `EDITOR_DISCONNECTED` 및 "Could not reach the OpenCut server" | 서버가 꺼져 있거나 `OPENCUT_URL`의 포트가 다르다 |
| `TIMEOUT` | 탭이 응답하지 않는다(백그라운드 탭 일시정지, 긴 작업 등). 탭을 앞으로 가져온다 |
| 도구 목록이 오래됨 | 도구를 추가하거나 수정했다면 `bun run agent:tools`로 정의를 다시 생성한다. 테스트가 불일치를 잡는다 |


## 편집기 화면에서 연결·구독 계정·모델 관리 (T2.12)

1. 프로젝트 헤더의 **AI 계정**을 연다. Claude/Codex 카드에 계정 이메일과 구독 종류가 표시된다. 설치되지 않은 CLI는 설치 필요로 표시하며 자동 설치하지 않는다.
2. 로그인되지 않은 계정은 **Claude 구독 로그인** 또는 **Codex 구독 로그인**을 누른다. 이미 로그인된 계정은 **Claude/Codex 연결**로 재인증 없이 선택하며, 현재 선택된 계정은 **사용 중**으로 표시된다. 공식 페이지를 열어 인증한다. Codex는 화면의 일회용 기기 코드를 공식 페이지에 입력한다(기기 인증을 계정/조직 설정에서 허용해야 할 수 있음). 기다리는 동안 **취소**할 수 있다. 설정창을 닫거나 자산 탭을 바꾸어도 인증은 계속된다. 완료 후 계정 상태를 확인하고 해당 CLI를 채팅 대상으로 선택한다.
3. **AI 채팅 → 연결·모델 선택 → AI 연결**에서 Claude CLI/Codex CLI/API provider를 고르고 **모델**에서 기본값·후보를 고르거나 **다른 모델 ID → 선택**을 쓴다. 연결·모델 변경은 새 대화를 시작한다. 프로젝트 편집은 그대로다.
4. **로그아웃·연결 해제**를 누르고 확인하면 공식 CLI에서 로그아웃한다. **컴퓨터의 공용 CLI 계정**에 적용되므로 다른 CLI 세션에도 영향을 줄 수 있다. 로그인/로그아웃 완료 후 계정 표시가 갱신된다. 외부에서 로그인했으면 **연결 다시 확인**을 누른다.

선택적 서버 환경변수(키 아님): `CLAUDE_CLI_PATH`, `CODEX_CLI_PATH`(실행 파일), `CLAUDE_CLI_MODEL`, `CODEX_CLI_MODEL`(기본 모델), `CLAUDE_CLI_MODELS`, `CODEX_CLI_MODELS`(쉼표로 구분한 후보 ID). 설정 후 서버를 다시 시작한다. 모델 목록은 계정별 권한 목록이 아니며 최종 지원 여부는 공식 CLI/API가 검증한다.

Claude 계정 정보는 `claude auth status --json`, Codex 계정 정보는 공식 app-server `account/read`를 통해 받는다. 인증 파일/토큰을 편집기에서 직접 읽거나 프로젝트에 저장하지 않는다. 브라우저에는 이메일·구독 정보, 인증 중 공식 링크/기기 코드만 전달된다.

헤더 **AI**의 “연결됨”은 탭 ↔ 브리지 상태다. “최근 MCP 호출 앱”은 외부 앱이 마지막 도구 호출 때 제공한 이름이며 실제 로그인 상태를 뜻하지 않는다. **외부 Claude/Codex 앱의 계정과 모델은 외부 앱에서 관리**한다. MCP는 해당 정보를 보내지 않는다.

## 음성 전사와 자막 작업 (T3.4)

`get_media_assets`로 원본 ID 확인 → `generate_subtitles({mediaId, language:"ko"})`로 작업 시작 → `get_transcription_job({jobId})`으로 완료 확인. 순수 전사는 `transcribe_media`를 사용하고 완료 뒤 `get_transcript({jobId, offset:0, limit:200})`로 단어/매핑을 읽는다. `cancel_transcription_job`과 자막 패널의 분석 작업 취소로 중단할 수 있다. 생성 중 편집하면 자막 적용을 거부하므로 완료 상태를 확인해야 한다. 작업은 브라우저 탭에서 실행되며 처음에는 로컬 모델을 다운로드한다. 이미 실행 중인 외부 MCP 클라이언트에 새 도구가 보이지 않으면 해당 MCP 연결을 다시 시작한다. 화면 내용을 해석하는 Vision 도구는 아직 없다.


## 대표 프레임을 AI에 공유하기 (T5.2)

1. 영상 클립 선택 → **블렌딩 → 장면 분석 → 장면 찾기**를 실행하고 대표 이미지를 확인한다.
2. 해당 분석의 **AI에 이 분석의 대표 프레임 공유 허용**을 켠다. 연결된 제공자에게 원본 정지 이미지가 전달될 수 있다. 켜는 것만으로 API 요청이 실행되지는 않는다.
3. AI는 `get_scene_job`으로 작업 ID/장면 수를 확인한 뒤 `get_scene_frames({jobId,sceneIndexes:[0,1]})`를 호출한다(0-based, 한 번에 1~3장). MCP image 입력을 지원하는 클라이언트/모델이 필요하며 내장 API 채팅도 같은 권한을 사용한다. 작은 화면 글자는 640px 축소 때문에 읽기 어려울 수 있다.
4. 공유 OFF는 이후 조회와 내장 채팅 재전송을 차단한다. 이미 전송된 이미지나 외부 클라이언트 기록은 회수하지 못한다. 클립 타이밍/원본/프로젝트/씬 변경 후에는 허용이 철회되고 undo 후에도 다시 켜야 한다. 새 분석·새로고침은 기본 OFF다.

정지 이미지 전달 기능이며 연속 동작을 확정하는 기능은 아니다. 구조화된 내용 분석과 설명 자막 생성·저장은 T5.3 후속이다. 실제 구독 CLI의 Vision 응답 품질은 아직 UNVERIFIED다(K-047/K-048).
