import { detailEn, detailKo } from "./catalog/detail";

const shellKo = {
	projectFile: "프로젝트 파일",
	backupProject: "프로젝트 백업 저장",
	restoreProject: "프로젝트 백업 가져오기",
	backupBusy: "프로젝트 파일 처리 중…",
	backupInvalid: "손상되었거나 올바르지 않은 프로젝트 백업입니다.",
	backupVersion: "지원하지 않는 백업 또는 프로젝트 버전입니다.",
	backupMissing: "백업에 필요한 미디어가 없습니다.",
	backupExternal:
		"외부 사운드·스티커가 있는 프로젝트는 아직 백업할 수 없습니다.",
	backupStorage: "복원할 브라우저 저장 공간이 부족합니다.",
	backupFailed: "프로젝트 파일 처리에 실패했습니다.",
	backupRestoreFailed:
		"복원과 임시 데이터 정리에 실패했습니다. 브라우저 저장소를 확인해 주세요.",

	language: "언어",
	projectMenu: "프로젝트 메뉴",
	projectName: "프로젝트 이름",
	exitProject: "프로젝트 나가기",
	shortcuts: "단축키",
	renameFailed: "프로젝트 이름을 바꾸지 못했습니다",
	deleteFailed: "프로젝트를 삭제하지 못했습니다",
	tryAgain: "다시 시도해 주세요",
	export: "내보내기",
	exportProject: "프로젝트 내보내기",
	exporting: "프로젝트 내보내는 중",
	exportProgress: "내보내는 중 {percent}%",
	closeExportPanel: "내보내기 창 닫기",
	exportBackgroundHint:
		"이 창을 닫아도 내보내기는 계속되며 완료되면 자동으로 다운로드됩니다. 브라우저 탭은 열어 두세요.",
	format: "형식",
	quality: "품질",
	audio: "오디오",
	includeAudio: "오디오 포함",
	mp4: "MP4 (H.264) - 높은 호환성",
	webm: "WebM (VP9) - 작은 파일 크기",
	low: "낮음 - 가장 작은 파일",
	medium: "보통 - 균형 잡힌 품질",
	high: "높음 - 권장",
	veryHigh: "매우 높음 - 가장 큰 파일",
	cancel: "취소",
	exportFailed: "내보내기 실패",
	unknownError: "알 수 없는 오류가 발생했습니다",
	copy: "복사",
	retry: "다시 시도",
	play: "재생",
	pause: "일시정지",
	media: "미디어",
	sounds: "사운드",
	text: "텍스트",
	stickers: "스티커",
	effects: "효과",
	draw: "그리기",
	drawPen: "펜",
	drawHighlighter: "형광펜",
	drawEraser: "지우개",
	drawColor: "그리기 색",
	drawSize: "굵기",
	drawDone: "완료",
	transitionIn: "들어오는 전환",
	transitionType: "종류",
	transitionDuration: "길이",
	transitionNone: "없음",
	transitionCrossfade: "크로스페이드",
	transitionDip: "검은 화면 전환",
	transitionsHint:
		"타임라인에서 영상·이미지 클립을 선택한 뒤 전환을 누르세요. 바로 앞에 붙어 있는 클립에서 선택한 클립으로 넘어가는 전환이 적용됩니다. 길이는 속성의 블렌딩 탭에서 바꿀 수 있습니다.",
	transitionNeedsClip: "전환을 넣을 영상·이미지 클립을 먼저 선택하세요.",
	effectNeedsClip:
		"이 효과는 클립에 적용됩니다. 타임라인에서 영상·이미지·텍스트 클립을 선택한 뒤 누르거나, 효과를 클립 위로 끌어다 놓으세요.",
	transitions: "전환",
	captions: "자막",
	adjustment: "색 보정",
	settings: "설정",
	aiAgent: "AI 에이전트",
	connected: "연결됨",
	connectedDetail:
		"MCP 클라이언트(Claude Code, Claude Desktop, Codex)가 이 탭을 편집합니다.",
	connecting: "연결 중…",
	connectingDetail: "로컬 서버를 기다리는 중입니다. 자동으로 다시 연결됩니다.",
	superseded: "다른 탭에 연결됨",
	supersededDetail: "AI 편집은 가장 최근에 연결한 편집기 탭에 적용됩니다.",
	closed: "연결 안 됨",
	closedDetail: "이 탭의 AI 브리지가 꺼져 있습니다.",
	useTab: "이 탭 사용",
	mcpSetup: "MCP 연결 방법은 docs/MCP_SETUP.md를 참고하세요.",
	recentActivity: "최근 AI 작업",
	undoHint: "Ctrl+Z로 마지막 편집 취소",
	noActivity: "이 탭에는 아직 AI 작업이 없습니다.",
	apiProviders: "API 제공자",
	noProviders: "설정 없음 (선택 사항, MCP는 API 키 불필요).",
} as const;

/** Every catalog part, merged. A test checks that no part redefines a key. */
export const catalogParts = { shell: shellKo, detail: detailKo } as const;

export const ko = { ...shellKo, ...detailKo } as const;

export type MessageKey = keyof typeof ko;
export type Locale = "ko" | "en";
export const LOCALE_STORAGE_KEY = "opencut-locale";

const shellEn = {
	projectFile: "Project file",
	backupProject: "Save project backup",
	restoreProject: "Import project backup",
	backupBusy: "Processing project file…",
	backupInvalid: "This project backup is damaged or invalid.",
	backupVersion: "This backup or project version is not supported.",
	backupMissing: "Media required by the backup is missing.",
	backupExternal:
		"Backups with external sounds or stickers are not supported yet.",
	backupStorage: "Not enough browser storage to restore this project.",
	backupFailed: "Could not process the project file.",
	backupRestoreFailed:
		"Restore and temporary data cleanup failed. Check browser storage.",

	language: "Language",
	projectMenu: "Project menu",
	projectName: "Project name",
	exitProject: "Exit project",
	shortcuts: "Shortcuts",
	renameFailed: "Failed to rename project",
	deleteFailed: "Failed to delete project",
	tryAgain: "Please try again",
	export: "Export",
	exportProject: "Export project",
	exporting: "Exporting project",
	exportProgress: "Exporting {percent}%",
	closeExportPanel: "Close export panel",
	exportBackgroundHint:
		"Export continues when this panel is closed and downloads automatically when ready. Keep this browser tab open.",
	format: "Format",
	quality: "Quality",
	audio: "Audio",
	includeAudio: "Include audio in export",
	mp4: "MP4 (H.264) - Better compatibility",
	webm: "WebM (VP9) - Smaller file size",
	low: "Low - Smallest file size",
	medium: "Medium - Balanced",
	high: "High - Recommended",
	veryHigh: "Very high - Largest file size",
	cancel: "Cancel",
	exportFailed: "Export failed",
	unknownError: "Unknown error occurred",
	copy: "Copy",
	retry: "Retry",
	play: "Play",
	pause: "Pause",
	media: "Media",
	sounds: "Sounds",
	text: "Text",
	stickers: "Stickers",
	effects: "Effects",
	draw: "Draw",
	drawPen: "Pen",
	drawHighlighter: "Highlighter",
	drawEraser: "Eraser",
	drawColor: "Drawing color",
	drawSize: "Size",
	drawDone: "Done",
	transitionIn: "Transition in",
	transitionType: "Type",
	transitionDuration: "Duration",
	transitionNone: "None",
	transitionCrossfade: "Crossfade",
	transitionDip: "Dip to black",
	transitionsHint:
		"Select video or image clips on the timeline, then pick a transition. It plays from the clip right before each selected clip. Change the length in the Blending tab of the properties.",
	transitionNeedsClip: "Select a video or image clip to add a transition to.",
	effectNeedsClip:
		"This effect applies to clips. Select a video, image or text clip on the timeline and press again, or drop the effect onto a clip.",
	transitions: "Transitions",
	captions: "Captions",
	adjustment: "Adjustment",
	settings: "Settings",
	aiAgent: "AI agent",
	connected: "Connected",
	connectedDetail:
		"MCP clients (Claude Code, Claude Desktop, Codex) edit this tab.",
	connecting: "Connecting…",
	connectingDetail:
		"Waiting for the local server. It reconnects automatically.",
	superseded: "Another tab is connected",
	supersededDetail: "AI edits go to the editor tab opened most recently.",
	closed: "Not connected",
	closedDetail: "The AI bridge is off in this tab.",
	useTab: "Use this tab",
	mcpSetup: "See docs/MCP_SETUP.md to connect an MCP client.",
	recentActivity: "Recent AI activity",
	undoHint: "Ctrl+Z undoes the last edit",
	noActivity: "No AI activity in this tab yet.",
	apiProviders: "API providers",
	noProviders: "None configured (optional; MCP needs no API key).",
} satisfies Record<keyof typeof shellKo, string>;

export const en = { ...shellEn, ...detailEn } satisfies Record<
	MessageKey,
	string
>;

export const messages = { ko, en };

export type MessageVars = Record<string, string | number>;

let activeLocale: Locale = "ko";

/** Called by I18nProvider so code outside React (stores, managers) follows the UI language. */
export function setActiveLocale({ locale }: { locale: Locale }): void {
	activeLocale = locale;
}

/** Translates with the UI language for toasts raised outside React components. */
export function translateActive(key: MessageKey, vars?: MessageVars): string {
	return translate({ locale: activeLocale, key, vars });
}

/** Looks up a message and fills `{name}` placeholders from `vars`. */
export function translate({
	locale,
	key,
	vars,
}: {
	locale: Locale;
	key: MessageKey;
	vars?: MessageVars;
}): string {
	const template: string = messages[locale][key];
	if (!vars) return template;
	return template.replace(/\{(\w+)\}/g, (match, name: string) =>
		name in vars ? String(vars[name]) : match,
	);
}

export function isLocale(value: unknown): value is Locale {
	return value === "ko" || value === "en";
}
