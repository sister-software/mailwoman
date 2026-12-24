// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Remark plugin transforming `:address[...]`, `:query[...]`, and `:result[...]` directives.
 *
 * Emits global `<Address>`, `<Query>`, and `<Result>` MDX JSX elements.
 * Leaves Docusaurus admonitions (`containerDirective`) untouched.
 */

import type { Node } from "unist"
import { visit } from "unist-util-visit"

const DIRECTIVE_COMPONENTS: Readonly<Record<string, string>> = {
	address: "Address",
	query: "Query",
	result: "Result",
}

interface TextDirectiveNode extends Node {
	type: "textDirective"
	name: string
	attributes?: Record<string, string | null | undefined>
	children?: Node[]
}

interface MDXJSXAttribute {
	type: "mdxJsxAttribute"
	name: string
	value: string
}

interface MDXJSXTextElement extends Node {
	type: "mdxJsxTextElement"
	name: string
	attributes: MDXJSXAttribute[]
	children: Node[]
}

/**
 * Converts `:address[...]`, `:query[...]`, and `:result[...]` inline directives into MDX JSX elements.
 */
export default function remarkAddressDirectives() {
	return (tree: Node) => {
		visit(tree, "textDirective", (node: Node, index: number | undefined, parent: Node | undefined) => {
			if (index == null || !parent || !("children" in parent) || !Array.isArray(parent.children)) return

			const directive = node as TextDirectiveNode
			const componentName = DIRECTIVE_COMPONENTS[directive.name]

			if (!componentName) return

			const attributes: MDXJSXAttribute[] = Object.entries(directive.attributes ?? {})
				.filter(([, value]) => typeof value === "string")
				.map(([name, value]) => ({
					type: "mdxJsxAttribute",
					name,
					value: value!,
				}))

			const element: MDXJSXTextElement = {
				type: "mdxJsxTextElement",
				name: componentName,
				attributes,
				children: directive.children ?? [],
			}

			;(parent.children as Node[])[index] = element
		})
	}
}
