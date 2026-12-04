import type { MigrationResult, ProjectRecord } from "./types";
import { getProjectId } from "./utils";

/**
 * v29 adds `analyses`: saved visual content descriptions (T5.3, D-038).
 * Existing projects start with none; anything else is left unchanged.
 */
export function transformProjectV28ToV29({
	project,
}: {
	project: ProjectRecord;
}): MigrationResult<ProjectRecord> {
	if (!getProjectId({ project })) {
		return { project, skipped: true, reason: "no project id" };
	}
	const version = project.version;
	if (typeof version !== "number") {
		return { project, skipped: true, reason: "invalid version" };
	}
	if (version >= 29) {
		return { project, skipped: true, reason: "already v29" };
	}
	if (version !== 28) {
		return { project, skipped: true, reason: "not v28" };
	}
	return {
		project: {
			...project,
			analyses: Array.isArray(project.analyses) ? project.analyses : [],
			version: 29,
		},
		skipped: false,
	};
}
