// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// @vitest-environment jsdom

import { LOOK_PRESETS, LookPresetName, LookTemporalMode, SceneLookStore } from "@mailwoman/cartographer/look"
import { afterEach, describe, expect, test } from "vitest"

import { createTemporalPlayback } from "#sync"
import { mountTemporalPanel } from "#temporal-control"

afterEach(() => {
	document.body.innerHTML = ""
})

describe("mountTemporalPanel", () => {
	test("associates date label with input and shares timelapse state across close and reopen", () => {
		const store = new SceneLookStore({
			...LOOK_PRESETS[LookPresetName.GuideDay],
			temporal: {
				mode: LookTemporalMode.Clock,
				isoDateTime: "2026-06-21T16:30:00Z",
			},
		})

		const playback = createTemporalPlayback(store)
		const first = mountTemporalPanel({ store, playback })
		document.body.append(first.element)

		const dateInput = first.element.querySelector<HTMLInputElement>('input[type="date"]')
		expect(dateInput).not.toBeNull()
		expect(dateInput?.id).not.toBe("")
		expect(first.element.querySelector(`label[for="${dateInput?.id}"]`)).not.toBeNull()

		const playBtn = [...first.element.querySelectorAll("button")].find((b) => b.textContent === "Play")
		expect(playBtn).not.toBeNull()
		playBtn!.click()
		expect(playback.isPlaying()).toBe(true)

		// Panel disposal preserves injected playback state when remounted.
		first.dispose()
		expect(playback.isPlaying()).toBe(true)

		const second = mountTemporalPanel({ store, playback })
		document.body.append(second.element)
		const pauseBtn = [...second.element.querySelectorAll("button")].find((b) => b.textContent === "Pause")
		expect(pauseBtn?.getAttribute("aria-pressed")).toBe("true")

		second.dispose()
		playback.dispose()
		expect(playback.isPlaying()).toBe(false)
	})
})
