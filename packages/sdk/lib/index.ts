// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Canonical BCP 47 UI locale tags shipped across Mailwoman interfaces and SDKs.
 */
export const MAILWOMAN_UI_LOCALES = [
	"en",
	"de",
	"es",
	"fr",
	"it",
	"pt-BR",
	"ar",
	"zh-Hans",
	"zh-Hant",
	"ja",
	"ko",
] as const

/**
 * Supported bundled Mailwoman UI locale tag.
 */
export type MailwomanUILocale = (typeof MAILWOMAN_UI_LOCALES)[number]
