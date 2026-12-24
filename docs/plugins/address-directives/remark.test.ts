// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import remarkAddressDirectives from "./remark.ts"

describe("remarkAddressDirectives", () => {
	it("rewrites :address, :query, and :result text directives into MDX JSX elements", () => {
		const tree = {
			type: "root",
			children: [
				{
					type: "paragraph",
					children: [
						{
							type: "textDirective",
							name: "query",
							attributes: { lang: "ja", country: "JP" },
							children: [{ type: "text", value: "東京都千代田区丸の内一丁目" }],
						},
						{
							type: "textDirective",
							name: "result",
							attributes: {},
							children: [{ type: "text", value: "Chiyoda, Tokyo" }],
						},
						{
							type: "textDirective",
							name: "address",
							attributes: {},
							children: [{ type: "text", value: "5th Ave" }],
						},
						{
							type: "textDirective",
							name: "unknown",
							attributes: {},
							children: [{ type: "text", value: "leave untouched" }],
						},
					],
				},
			],
		}

		remarkAddressDirectives()(tree)

		const children = tree.children[0]!.children as Array<Record<string, unknown>>

		expect(children[0]).toMatchObject({
			type: "mdxJsxTextElement",
			name: "Query",
			attributes: [
				{ type: "mdxJsxAttribute", name: "lang", value: "ja" },
				{ type: "mdxJsxAttribute", name: "country", value: "JP" },
			],
		})

		expect(children[1]).toMatchObject({ type: "mdxJsxTextElement", name: "Result", attributes: [] })
		expect(children[2]).toMatchObject({ type: "mdxJsxTextElement", name: "Address", attributes: [] })
		expect(children[3]).toMatchObject({ type: "textDirective", name: "unknown" })
	})
})
