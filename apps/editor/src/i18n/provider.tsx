"use client";

import {
	createContext,
	useContext,
	useEffect,
	useId,
	useState,
	type ReactNode,
} from "react";
import {
	isLocale,
	LOCALE_STORAGE_KEY,
	type Locale,
	type MessageKey,
	type MessageVars,
	setActiveLocale,
	translate,
} from "./messages";

export type Translate = (key: MessageKey, vars?: MessageVars) => string;

const I18nContext = createContext<{
	locale: Locale;
	setLocale: (locale: Locale) => void;
	t: Translate;
} | null>(null);

/** UI preference only: never written into project data or command history. */
export function I18nProvider({ children }: { children: ReactNode }) {
	const [locale, updateLocale] = useState<Locale>("ko");
	useEffect(() => {
		try {
			const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
			if (isLocale(stored)) updateLocale(stored);
		} catch {
			/* Storage can be disabled; the editor still works. */
		}
	}, []);
	useEffect(() => {
		setActiveLocale({ locale });
		const previous = document.documentElement.lang;
		document.documentElement.lang = locale;
		return () => {
			document.documentElement.lang = previous;
		};
	}, [locale]);
	const setLocale = (next: Locale) => {
		updateLocale(next);
		try {
			localStorage.setItem(LOCALE_STORAGE_KEY, next);
		} catch {
			/* Keep the preference for this session when storage is unavailable. */
		}
	};
	return (
		<I18nContext.Provider
			value={{
				locale,
				setLocale,
				t: (key, vars) => translate({ locale, key, vars }),
			}}
		>
			{children}
		</I18nContext.Provider>
	);
}

export function useI18n() {
	const value = useContext(I18nContext);
	if (!value) throw new Error("useI18n requires I18nProvider");
	return value;
}

export function LanguageSelect() {
	const { locale, setLocale, t } = useI18n();
	const id = useId();
	return (
		<div className="flex items-center gap-1 text-xs">
			<label htmlFor={id}>{t("language")}</label>
			<select
				id={id}
				value={locale}
				className="min-h-8 rounded border bg-background px-1"
				onChange={(event) => {
					if (isLocale(event.target.value)) setLocale(event.target.value);
				}}
			>
				<option value="ko" lang="ko">
					한국어
				</option>
				<option value="en" lang="en">
					English
				</option>
			</select>
		</div>
	);
}
