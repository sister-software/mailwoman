// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { relayClusterReloads } from "#cli/kit/cluster/reload"

describe("relayClusterReloads", () => {
	test("broadcastReload resolves with no errors when no cluster workers are alive", async () => {
		const controller = relayClusterReloads()
		const errors = await controller.broadcastReload()

		expect(errors).toEqual([])
	})
})
