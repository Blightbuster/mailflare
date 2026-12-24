import type en from "./en.json";
import type forkEn from "./fork-en.json";

export type { Locale } from "./locales";
/** `fork-en.json` holds the strings only this fork has, in English, so the upstream catalogs stay untouched. */
export type TranslationKey = keyof typeof en | keyof typeof forkEn;
export type Messages = Record<keyof typeof en, string> & Partial<Record<keyof typeof forkEn, string>>;

type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";
/** A key whose catalog entries are `key.one`, `key.other`, etc.; pass `{ count }` to pick the variant. */
export type PluralKey = TranslationKey extends infer K ? (K extends `${infer Base}.${PluralCategory}` ? Base : never) : never;
