// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { describe, expect, it } from "vitest"

import { MAN_PAGE_PATH, renderManPage } from "#tools/dev-tools/generate/man-page"

describe("the man page", () => {
	it(
		"matches the CLI's live help tree — regenerate with `mailwoman dev generate man-page` on drift",
		{ timeout: 60_000 },
		async () => {
			const committed = await readLocalTextFile(MAN_PAGE_PATH)

			expect(committed).toBe(await renderManPage())
		}
	)

	it("is wired into package.json (npm links `man` on install) and shipped in `files`", async () => {
		const pkg = await readPackageJSON(import.meta.url, "mailwoman")

		expect(pkg.man).toBe("./man/mailwoman.1")
		expect(pkg.files).toContain("man/mailwoman.1")
	})
})
