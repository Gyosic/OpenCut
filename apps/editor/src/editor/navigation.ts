/**
 * Lets non-React code (agent jobs) open another project the same way the
 * UI does: through the Next.js router, so the editor shows its loading
 * state instead of swapping the project under mounted panels.
 */
type Navigate = (path: string) => void;

let navigate: Navigate | null = null;

export function registerEditorNavigation(next: Navigate): () => void {
	navigate = next;
	return () => {
		if (navigate === next) navigate = null;
	};
}

/** False when no editor route is mounted (tests, server). */
export function navigateEditor(path: string): boolean {
	if (!navigate) return false;
	navigate(path);
	return true;
}
