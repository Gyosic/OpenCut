import { describe, expect, test } from "bun:test";
import {
	catalogParts,
	en,
	ko,
	setActiveLocale,
	translate,
	translateActive,
} from "../messages";
import { detailEn } from "../catalog/detail";

describe("i18n catalogs", () => {
	test("catalog parts never redefine each other's keys", () => {
		const shellKeys = new Set(Object.keys(catalogParts.shell));
		const clashes = Object.keys(catalogParts.detail).filter((key) =>
			shellKeys.has(key),
		);
		expect(clashes).toEqual([]);
	});

	test("ko and en define the same keys with non-empty text", () => {
		expect(Object.keys(en).sort()).toEqual(Object.keys(ko).sort());
		for (const [key, value] of Object.entries({ ...ko, ...en })) {
			expect({ key, empty: value.trim() === "" }).toEqual({
				key,
				empty: false,
			});
		}
	});

	test("Korean detail text is translated, not copied from English", () => {
		const untranslated = Object.entries(detailEn)
			.filter(([key, value]) => ko[key as keyof typeof ko] === value)
			// Proper nouns and format names are the same in both languages.
			.filter(([, value]) => !/^[A-Z0-9 ]+$/.test(value));
		expect(untranslated).toEqual([]);
	});

	test("placeholders match between languages", () => {
		const placeholders = (text: string) =>
			[...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
		for (const key of Object.keys(en) as (keyof typeof en)[]) {
			expect({ key, names: placeholders(ko[key]) }).toEqual({
				key,
				names: placeholders(en[key]),
			});
		}
	});
});

describe("translate", () => {
	test("fills placeholders from vars", () => {
		expect(
			translate({ locale: "en", key: "searchFonts", vars: { scope: "fonts" } }),
		).toBe("Search fonts...");
		expect(
			translate({ locale: "ko", key: "searchFonts", vars: { scope: "글꼴" } }),
		).toBe("글꼴 검색…");
	});

	test("keeps unknown placeholders and returns plain text unchanged", () => {
		expect(translate({ locale: "en", key: "searchFonts" })).toBe(
			"Search {scope}...",
		);
		expect(translate({ locale: "ko", key: "cancel" })).toBe("취소");
	});
});

describe("translateActive", () => {
	test("follows the locale set by the provider", () => {
		setActiveLocale({ locale: "en" });
		expect(translateActive("storageFull")).toBe("Not enough browser storage");
		setActiveLocale({ locale: "ko" });
		expect(translateActive("storageFull")).toBe(
			"브라우저 저장 공간이 부족합니다",
		);
	});
});
