// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   In-memory FST matcher.
 *
 *   Built by `fst-builder.ts`, queried at runtime for emission priors and CLI introspection.
 *   The structure is a deterministic trie over normalized tokens with PlaceEntry arrays at accepting states.
 */

import type { AncestrieMatch } from "@mailwoman/ancestrie"

import type { BinaryFSTDel1Lookup } from "#fst/del1-sidecar"
import type { FSTContinuation, FSTQueryResult, PlaceEntry } from "#fst/types"

interface FSTNode {
	edges: Map<string, number>
	places: PlaceEntry[]
}

export class FSTMatcher {
	private nodes: FSTNode[]
	/**
	 * Optional 1-delete fuzzy token sidecar paired with this matcher.
	 */
	del1Sidecar: BinaryFSTDel1Lookup | null

	constructor(nodes: FSTNode[], del1Sidecar: BinaryFSTDel1Lookup | null = null) {
		this.nodes = nodes
		this.del1Sidecar = del1Sidecar
	}

	get stateCount(): number {
		return this.nodes.length
	}

	get placeCount(): number {
		let count = 0

		for (const n of this.nodes) {
			count += n.places.length
		}

		return count
	}

	walk(tokens: string[]): AncestrieMatch | null {
		let stateID = 0

		for (const token of tokens) {
			const node = this.nodes[stateID]

			if (!node) return null
			const next = node.edges.get(token)

			if (!next) return null
			stateID = next
		}

		const node = this.nodes[stateID]!

		return { stateID, accepted: node.places.length > 0, depth: tokens.length }
	}

	walkFrom(prev: AncestrieMatch, token: string): AncestrieMatch | null {
		const node = this.nodes[prev.stateID]

		if (!node) return null
		const next = node.edges.get(token)

		if (!next) return null
		const target = this.nodes[next]!

		return { stateID: next, accepted: target.places.length > 0, depth: prev.depth + 1 }
	}

	accepting(stateID: number): PlaceEntry[] {
		return this.nodes[stateID]?.places ?? []
	}

	continuations(stateID: number): FSTContinuation[] {
		const node = this.nodes[stateID]

		if (!node) return []
		const result: FSTContinuation[] = []

		for (const [token, targetID] of node.edges) {
			const target = this.nodes[targetID]!

			result.push({
				token,
				targetState: targetID,
				acceptingCount: target.places.length,
			})
		}

		return result
	}

	query(text: string): FSTQueryResult {
		const tokens = normalizeTokens(text)
		const match = this.walk(tokens)

		if (!match) {
			// Walk as far as possible to find where we fall off
			let stateID = 0
			let depth = 0

			for (const t of tokens) {
				const node = this.nodes[stateID]

				if (!node) break
				const next = node.edges.get(t)

				if (!next) break
				stateID = next

				depth++
			}

			return {
				path: tokens.slice(0, depth),
				stateID,
				accepting: this.accepting(stateID),
				continuations: this.continuations(stateID),
			}
		}

		return {
			path: tokens,
			stateID: match.stateID,
			accepting: this.accepting(match.stateID),
			continuations: this.continuations(match.stateID),
		}
	}

	get nodeCount(): number {
		return this.nodes.length
	}

	/**
	 * Expose the internal node array for serialization.
	 */
	toNodes(): readonly FSTNode[] {
		return this.nodes
	}

	static fromNodes(nodes: FSTNode[]): FSTMatcher {
		return new FSTMatcher(nodes)
	}
}

/**
 * Normalize text into FST tokens: lowercase, nfkc, strip punctuation, split on whitespace.
 */
export function normalizeTokens(text: string): string[] {
	return text
		.normalize("NFKC")
		.toLowerCase()
		.replaceAll(/[\p{P}\p{S}]/gu, "")
		.split(/\s+/)
		.filter((t) => t.length)
}

export type { FSTNode }
