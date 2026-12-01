import {
	storageService,
	type StorageService,
} from "@/services/storage/service";
import { generateUUID } from "@/utils/id";
import { ProjectArchiveError, readProjectArchive } from "./archive";

type ArchiveStorage = Pick<
	StorageService,
	| "canStoreFile"
	| "saveMediaAsset"
	| "saveProject"
	| "deleteProjectMedia"
	| "deleteProject"
>;

/** Publish the project last; failed restores never replace an existing project. */
export async function restoreProjectArchive({
	file,
	storage = storageService,
}: {
	file: Blob;
	storage?: ArchiveStorage;
}) {
	const { project, mediaAssets } = await readProjectArchive({ file });
	const capacity = await storage.canStoreFile({ size: file.size });
	if (!capacity.canStore) throw new ProjectArchiveError("STORAGE_FULL");
	const projectId = generateUUID();
	const restored = {
		...project,
		metadata: {
			...project.metadata,
			id: projectId,
			createdAt: new Date(),
			updatedAt: new Date(),
		},
	};
	try {
		for (const mediaAsset of mediaAssets)
			await storage.saveMediaAsset({ projectId, mediaAsset });
		await storage.saveProject({ project: restored });
		return restored;
	} catch (error) {
		const cleanup = await Promise.allSettled([
			storage.deleteProjectMedia({ projectId }),
			storage.deleteProject({ id: projectId }),
		]);
		if (cleanup.some((result) => result.status === "rejected"))
			throw new ProjectArchiveError("RESTORE_FAILED");
		throw error;
	}
}
