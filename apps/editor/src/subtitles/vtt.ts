import type { ParseSubtitleResult } from "./types";

/** WebVTT cue text becomes plain text; it is never inserted as HTML. */
export function plainSubtitleText({ text }: { text: string }): string {
	return text
		.replace(
			/<\/?(?:b|i|u|ruby|rt|c(?:\.[^ >]+)*|v(?:\s[^>]*)?|lang(?:\s[^>]*)?)>/g,
			"",
		)
		.replace(/<(?:\d+:)?\d{2}:\d{2}\.\d{3}>/g, "")
		.replace(
			/&(amp|lt|gt|nbsp|lrm|rlm);/g,
			(_, name: string) =>
				({
					amp: "&",
					lt: "<",
					gt: ">",
					nbsp: "\u00a0",
					lrm: "\u200e",
					rlm: "\u200f",
				})[name] ?? "",
		);
}

function timestamp({ value }: { value: string }): number {
	const match = /^(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{3})$/.exec(value);
	if (!match || Number(match[2]) > 59 || Number(match[3]) > 59)
		return Number.NaN;
	return (
		Number(match[1] ?? 0) * 3600 +
		Number(match[2]) * 60 +
		Number(match[3]) +
		Number(match[4]) / 1000
	);
}

export function parseVtt({ input }: { input: string }): ParseSubtitleResult {
	const normalized = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
	const blocks = normalized.split(/\n[\t ]*\n+/);
	const header = blocks.shift() ?? "";
	if (
		!/^WEBVTT(?:[\t ].*)?(?:\n[\s\S]*)?$/.test(header) ||
		header.includes("-->")
	)
		throw new Error("Invalid WebVTT header");
	const result: ParseSubtitleResult = {
		captions: [],
		skippedCueCount: 0,
		warnings: [],
	};
	let formattingIgnored = false;
	for (const block of blocks) {
		if (!block.trim()) continue;
		if (/^NOTE(?:[\t \n]|$)/.test(block)) continue;
		if (/^(STYLE|REGION)(?:\n|$)/.test(block)) {
			formattingIgnored = true;
			continue;
		}
		const lines = block.split("\n");
		const index = lines[0].includes("-->") ? 0 : 1;
		const timing = /^(\S+)[\t ]+-->[\t ]+(\S+)(.*)$/.exec(lines[index] ?? "");
		const startTime = timestamp({ value: timing?.[1] ?? "" });
		const endTime = timestamp({ value: timing?.[2] ?? "" });
		const rawText = lines
			.slice(index + 1)
			.join("\n")
			.trim();
		const text = plainSubtitleText({ text: rawText });
		if (
			!Number.isFinite(startTime) ||
			!Number.isFinite(endTime) ||
			endTime <= startTime ||
			!text.trim()
		) {
			result.skippedCueCount++;
			continue;
		}
		if (timing?.[3].trim() || text !== rawText) formattingIgnored = true;
		result.captions.push({ text, startTime, duration: endTime - startTime });
	}
	if (formattingIgnored)
		result.warnings.push(
			"WebVTT styles, cue placement and inline formatting are imported as plain text.",
		);
	return result;
}
