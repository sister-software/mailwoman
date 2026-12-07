// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "vitest"

import glossaryRemarkPlugin from "./remark.ts"

test("links the first eligible use per document, counting aliases as the same term", async () => {
	const annotate = glossaryRemarkPlugin({
		terms: [{ term: "locality", definition: "A named place.", aliases: ["city"] }],
	})

	for (const first of ["city", "locality"]) {
		const paragraph = (value: string) => ({ type: "paragraph", children: [{ type: "text", value }] })
		const tree = { type: "root", children: [paragraph(`New York City. A ${first}.`), paragraph("Another locality.")] }
		const [intro, next] = tree.children
		await annotate(tree)

		expect(intro!.children).toContainEqual(
			expect.objectContaining({
				name: "GlossaryTerm",
				children: [{ type: "text", value: first }],
			})
		)

		expect(intro!.children.filter((node) => node.type === "mdxJsxTextElement")).toHaveLength(1)
		expect(next!.children.every((node) => node.type === "text")).toBe(true)
	}
})
