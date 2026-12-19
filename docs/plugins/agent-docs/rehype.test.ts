// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { Node } from "unist"
import { describe, expect, it } from "vitest"

import rehypeAgentContent from "./rehype.ts"

function element(tagName: string, properties: Record<string, unknown>, children: Node[] = []) {
	return { type: "element", tagName, properties, children }
}

const text = (value: string) => ({ type: "text", value })

describe("rehypeAgentContent", () => {
	it("retains linked terms, but removes tooltip definitions, heading anchors, and copy controls", () => {
		const term = element("a", { href: "/glossary#address-parsing" }, [text("Parse")])

		const paragraph = element("p", {}, [
			term,
			element("span", { role: "tooltip" }, [text("Definition")]),
			text(" an address."),
			element("a", { className: ["hash-link"] }),
			element("button", { className: ["ss-code-copy"] }, [text("Copy")]),
		])

		rehypeAgentContent()(paragraph)

		expect(paragraph.children).toEqual([term, text(" an address.")])
	})

	it("associates all tabs with their labels and preserves fenced code languages", () => {
		const code = element("code", { className: ["codeBlockLines"] }, [text("yarn add mailwoman")])
		const npm = element("div", { role: "tabpanel" }, [text("npm install mailwoman")])

		const yarn = element("div", { role: "tabpanel", hidden: true }, [
			element("pre", { className: ["language-sh"] }, [code]),
		])

		const panels = element("div", {}, [npm, yarn])

		const tabs = element("div", { className: ["theme-tabs-container"] }, [
			element("ul", { role: "tablist" }, [
				element("li", { role: "tab" }, [text("npm")]),
				element("li", { role: "tab" }, [text("Yarn")]),
			]),
			panels,
		])

		rehypeAgentContent()(tabs)

		expect(tabs.children).toEqual([panels])
		expect(npm.children[0]).toEqual(element("p", {}, [element("strong", {}, [text("npm")])]))
		expect(yarn.children[0]).toEqual(element("p", {}, [element("strong", {}, [text("Yarn")])]))
		expect(yarn.properties).not.toHaveProperty("hidden")
		expect(code.properties.className).toContain("language-sh")
	})
})
