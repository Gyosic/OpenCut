/** Proxy rules (T6.3, D-044). */

/** Short side of a proxy, in pixels (720p for landscape). */
export const PROXY_SHORT_SIDE = 720;

/** Videos above 1080p get a proxy automatically when imported. */
export const AUTO_PROXY_MIN_PIXELS = 1920 * 1080;

/** Proxy dimensions: short side 720, same aspect, even numbers; null if not smaller. */
export function proxySize({
	width,
	height,
}: {
	width: number;
	height: number;
}): { width: number; height: number } | null {
	if (!(width > 0 && height > 0)) return null;
	const short = Math.min(width, height);
	if (short <= PROXY_SHORT_SIDE) return null;
	const scale = PROXY_SHORT_SIDE / short;
	const even = (value: number) =>
		Math.max(2, Math.round((value * scale) / 2) * 2);
	return { width: even(width), height: even(height) };
}

/** Whether importing this video should start a proxy on its own. */
export function wantsAutoProxy({
	type,
	width,
	height,
}: {
	type: string;
	width?: number;
	height?: number;
}): boolean {
	return (
		type === "video" &&
		(width ?? 0) * (height ?? 0) > AUTO_PROXY_MIN_PIXELS &&
		proxySize({ width: width ?? 0, height: height ?? 0 }) !== null
	);
}

/** Video-cache key of a proxy, so it never shares frames with the original. */
export const proxyMediaKey = (mediaId: string) => `${mediaId}~proxy`;
export const isProxyMediaKey = (key: string) => key.endsWith("~proxy");
