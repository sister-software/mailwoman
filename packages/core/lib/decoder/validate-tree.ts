// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Structural-validity checker for the decoded `AddressTree`.
 *
 *   The postcode-only harness scores an address as a pass when its components match exactly.
 *   A parse can match a component while remaining structurally incoherent.
 *
 *   Examples include `house_number` or `street_suffix` without any `street`.
 *   Another example is `attention` without `venue`.
 *
 *   This checker adds structural validity to the harness's address-level pass.
 *
 *   Two checks:
 *
 *   1. illegal-edge.
 *      A non-root node's parent tag must appear in its `PARENT_OF` list.
 *      The tree builder enforces this by construction.
 *      The check guards against regressions in build-tree.ts.
 *   2. stranded-dependent.
 *      A strict dependent tag needs a structural anchor.
 *      The checker reports it when no anchor type appears anywhere in the tree.
 *      It skips the geographic containers.
 *      A postcode-only or city-only input is a valid degenerate parse.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"

import { containmentFor } from "#decoder/containment"
/**
 * Tags that require another tag.
 *
 * Each is a sub-component of a structural anchor such as street, locality, venue, or postcode.
 *
 * A node is an orphan fragment when none of its allowed parents appear anywhere in the tree.
 * This set is the denominator of the stranded-dependent check, so a caller counting
 * which classes fire reads it here rather than re-listing the tags.
 */
export const STRICT_DEPENDENTS: ReadonlySet<ComponentTag> = new Set<ComponentTag>([
	"street_prefix",
	"street_prefix_particle",
	"street_suffix",
	"house_number",
	"unit",
	"dependent_locality",
	"attention",
	"cedex",
])

/*
 * `intersection_a` and `intersection_b` are deliberately absent from `STRICT_DEPENDENTS`,
 * for the same reason the geographic containers are exempt.
 *
 * `Main St and 5th Ave` is a bare intersection query, a valid degenerate parse
 * with no street or locality to anchor to.
 */

export interface TreeViolation {
	type: "illegal-edge" | "stranded-dependent"
	tag: ComponentTag
	value: string
	detail: string
}

export interface TreeValidity {
	valid: boolean
	violations: TreeViolation[]
}

/**
 * Validate an `AddressTree`'s structural coherence.
 *
 * See module docstring.
 */
export function validateTree(tree: AddressTree): TreeValidity {
	const violations: TreeViolation[] = []
	// Validate against the hierarchy of the tree's own addressing system and country (defaults to Western).
	const parentOf = containmentFor(tree.system, tree.country)

	const present = new Set<ComponentTag>()

	const collect = (n: AddressNode): void => {
		present.add(n.tag)
		n.children.forEach(collect)
	}

	tree.roots.forEach(collect)

	const walk = (node: AddressNode, parent: AddressNode | null): void => {
		const allowed = parentOf[node.tag]

		if (parent && (!allowed || !allowed.includes(parent.tag))) {
			violations.push({
				type: "illegal-edge",
				tag: node.tag,
				value: node.value,
				detail: `${node.tag} nested under ${parent.tag}; allowed parents: [${(allowed ?? []).join(", ")}]`,
			})
		}

		// In CN organizational-unit addresses (`逊克二分场四队, HEILONGJIANG`), the farm
		// (`dependent_locality`) sits under `region` or `subregion` to anchor `locality_unit`.
		const anchorsLocalityUnit =
			node.tag === "dependent_locality" && node.children.some((child) => child.tag === "locality_unit")

		if (STRICT_DEPENDENTS.has(node.tag) && allowed && !anchorsLocalityUnit && !allowed.some((t) => present.has(t))) {
			violations.push({
				type: "stranded-dependent",
				tag: node.tag,
				value: node.value,
				detail: `${node.tag} has no anchor (none of [${allowed.join(", ")}] present in the parse)`,
			})
		}

		node.children.forEach((c) => walk(c, node))
	}

	tree.roots.forEach((r) => walk(r, null))

	return { valid: violations.length === 0, violations }
}
