// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { Node, Parent } from "unist"

interface HTMLElementNode extends Parent {
	type: "element"
	tagName: string
	properties: Record<string, unknown>
}

function isElement(node: Node): node is HTMLElementNode {
	return node.type === "element"
}

function classes(node: HTMLElementNode): string[] {
	const names = node.properties.className

	return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : []
}

function isRole(node: Node, role: string): node is HTMLElementNode {
	return isElement(node) && node.properties.role === role
}

function decorative(node: Node): boolean {
	if (node.type === "comment") return true

	if (!isElement(node)) return false

	return (
		node.properties.role === "tooltip" ||
		classes(node).some((name) => ["hash-link", "ss-code-copy", "ss-code-lang"].includes(name))
	)
}

/**
 * Associates each rendered Docusaurus tab's label with its content, including inactive tabs.
 */
function labelTabPanels(node: HTMLElementNode): void {
	const tabList = node.children.find((child) => isRole(child, "tablist"))

	const panelContainer = node.children.find(
		(child) => isElement(child) && child.children.some((panel) => isRole(panel, "tabpanel"))
	)

	if (!tabList || !isElement(tabList) || !panelContainer || !isElement(panelContainer)) return

	const tabs = tabList.children.filter((child) => isRole(child, "tab"))
	const panels = panelContainer.children.filter((child) => isRole(child, "tabpanel"))

	if (!tabs.length || tabs.length !== panels.length) return

	for (const [index, panel] of panels.entries()) {
		const tab = tabs[index]!
		const label: HTMLElementNode = { type: "element", tagName: "strong", properties: {}, children: tab.children }
		const paragraph: HTMLElementNode = { type: "element", tagName: "p", properties: {}, children: [label] }

		panel.children.unshift(paragraph)
		delete panel.properties.hidden
	}

	node.children = node.children.filter((child) => child !== tabList)
}

/**
 * Removes presentation-only markup before SignalWire converts elements to Markdown.
 */
export default function rehypeAgentContent() {
	return function transform(tree: Node): void {
		if (!("children" in tree) || !Array.isArray(tree.children)) return

		const parent = tree as Parent

		if (isElement(tree)) {
			if (classes(tree).includes("theme-tabs-container")) {
				labelTabPanels(tree)
			}

			// rehype-remark recognizes the language on <code>, whereas Prism sets it on <pre>.
			if (tree.tagName === "pre") {
				const language = classes(tree).find((name) => name.startsWith("language-"))
				const code = tree.children.find((child) => isElement(child) && child.tagName === "code")

				if (language && code && isElement(code)) {
					code.properties.className = [...classes(code), language]
				}
			}
		}

		parent.children = parent.children.filter((child) => !decorative(child))

		for (const child of parent.children) {
			transform(child)
		}
	}
}
