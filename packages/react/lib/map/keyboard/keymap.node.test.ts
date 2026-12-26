// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { formatShortcutTitle, matchShortcutBinding, type ShortcutBinding } from "#map/keyboard/keymap"

const noop = () => {}

const SAMPLE_BINDINGS: readonly ShortcutBinding[] = [
	{ id: "search", key: "/", displayKey: "/", description: "Focus search", group: "Search & Help", handler: noop },
	{ id: "help", key: "?", displayKey: "?", description: "Shortcuts", group: "Search & Help", handler: noop },
	{ id: "north", key: "n", displayKey: "N", description: "Reset north", group: "Navigation", handler: noop },
	{ id: "temporal", key: "t", displayKey: "T", description: "Solar time", group: "Panels", handler: noop },
]

function keyEvent(overrides: Partial<Parameters<typeof matchShortcutBinding>[0]> = {}) {
	return {
		key: "t",
		shiftKey: false,
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		defaultPrevented: false,
		repeat: false,
		...overrides,
	}
}

describe("formatShortcutTitle", () => {
	test("appends the keycap label when present and returns plain label otherwise", () => {
		expect(formatShortcutTitle("Solar time", "T")).toBe("Solar time (T)")
		expect(formatShortcutTitle("About")).toBe("About")
	})
})

describe("matchShortcutBinding", () => {
	test("matches plain letters, slash, and Shift+? while rejecting shifted letters", () => {
		expect(matchShortcutBinding(keyEvent({ key: "t" }), null, SAMPLE_BINDINGS)?.id).toBe("temporal")
		expect(matchShortcutBinding(keyEvent({ key: "/" }), null, SAMPLE_BINDINGS)?.id).toBe("search")
		expect(matchShortcutBinding(keyEvent({ key: "?", shiftKey: true }), null, SAMPLE_BINDINGS)?.id).toBe("help")
		expect(matchShortcutBinding(keyEvent({ key: "T", shiftKey: true }), null, SAMPLE_BINDINGS)).toBeNull()
	})

	test("suppresses key repeats, modifier combos, and interactive form or dialog targets", () => {
		expect(matchShortcutBinding(keyEvent({ repeat: true }), null, SAMPLE_BINDINGS)).toBeNull()
		expect(matchShortcutBinding(keyEvent({ ctrlKey: true }), null, SAMPLE_BINDINGS)).toBeNull()
		expect(matchShortcutBinding(keyEvent({ metaKey: true }), null, SAMPLE_BINDINGS)).toBeNull()
		expect(matchShortcutBinding(keyEvent({ altKey: true }), null, SAMPLE_BINDINGS)).toBeNull()
		expect(matchShortcutBinding(keyEvent(), { tagName: "INPUT" }, SAMPLE_BINDINGS)).toBeNull()
		expect(matchShortcutBinding(keyEvent(), { getAttribute: () => "slider" }, SAMPLE_BINDINGS)).toBeNull()
		expect(matchShortcutBinding(keyEvent(), { getAttribute: () => "combobox" }, SAMPLE_BINDINGS)).toBeNull()
	})
})
