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

### Claude Code

```sh
claude mcp add opencut -- bun /ABS/PATH/apps/editor/scripts/opencut-mcp.ts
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

## 3. 사용

- AI 앱에서 "타임라인 보여줘", "3초 지점에서 잘라줘", "0~5초에 '안녕하세요' 자막 넣어줘"처럼 요청한다.
- 편집 결과는 열려 있는 편집기에 바로 반영된다.
- 편집 도구 호출 하나, 또는 `apply_edit_batch` 하나가 undo 한 단계다. 편집기에서 Ctrl+Z를 누르거나 AI에게 undo를 요청하면 된다.
- 삭제·구간 제거처럼 큰 편집은 AI가 먼저 **편집 계획**을 만든다. 계획은 타임라인을 바꾸지 않고 무엇이 삭제·추가·변경되는지와 길이 변화를 보여 준다. AI에게 "적용해"라고 답하거나, 편집기 헤더 **AI** 버튼(검토 대기 개수 배지)의 편집 계획에서 **적용/버리기**를 누른다. 적용된 계획은 undo 한 단계이며 **되돌리기** 또는 Ctrl+Z로 취소한다.
- AI가 생각하는 동안 사용자가 타임라인을 바꾸면 편집이 `STALE_REVISION`으로 거부된다. AI는 타임라인을 다시 읽은 뒤 편집한다.

## 4. 문제 해결

| 증상 | 원인과 조치 |
|---|---|
| `NO_EDITOR` | 편집기 탭이 없다. 프로젝트를 연다 |
| `EDITOR_DISCONNECTED` 및 "Could not reach the OpenCut server" | 서버가 꺼져 있거나 `OPENCUT_URL`의 포트가 다르다 |
| `TIMEOUT` | 탭이 응답하지 않는다(백그라운드 탭 일시정지, 긴 작업 등). 탭을 앞으로 가져온다 |
| 도구 목록이 오래됨 | 도구를 추가하거나 수정했다면 `bun run agent:tools`로 정의를 다시 생성한다. 테스트가 불일치를 잡는다 |
