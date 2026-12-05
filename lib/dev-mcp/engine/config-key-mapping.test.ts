// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests that CLI configuration keys map to the session option names that confound checks read.
 */

import { describe, expect, it } from "vitest"

import { EFFECTIVE_KEY_FOR, effectiveKeyFor, resolveConfig } from "#dev-mcp/engine/registry"
import { ENGINE_CONFIG_SCHEMA } from "#dev-mcp/result/tool-kit"

describe("EFFECTIVE_KEY_FOR", () => {
	it("covers every key the tool schema accepts", () => {
		// The tool schema is what callers validate against, so the check reads it directly.
		const schemaKeys = Object.keys(ENGINE_CONFIG_SCHEMA.shape).toSorted()
		const mapped = Object.keys(EFFECTIVE_KEY_FOR)

		expect(schemaKeys.filter((key) => !mapped.includes(key))).toEqual([])
	})

	it("maps onto keys resolveConfig actually produces", () => {
		// Every key gets a non-default value, so `resolveConfig` emits its conditional fields too.
		const resolved = resolveConfig({
			locale: "en-GB",
			country_scope: "none",
			default_country: "GB",
			bias: "51,0",
			candidate_db: "/tmp/c.db",
			resolve_db: "/tmp/r.db",
			data_root: "/tmp/root",
			weights_cache: "/tmp/candidate",
			gazetteer_prior: "off",
			place_country: "off",
			place_country_threshold: 0.9,
			fork_entity: "off",
			county_designator_fallback: "on",
			former_divisions: "on",
			scope_country_retrieval: "on",
			extent_admin_winner: "on",
			pair_prior_word_pieces: "on",
			pair_prior_child_postcode_strip: "on",
			trace: true,
			diagnose_unreachable: true,
			channels: { anchor: "off" },
		})

		const produced = Object.keys(resolved)
		const missing = Object.values(EFFECTIVE_KEY_FOR).filter((key) => !produced.includes(key))

		expect(missing).toEqual([])
	})

	it("passes through a declaration that is not a config key at all", () => {
		// A cross-engine comparison declares `engine`, which has no `EngineConfig` mapping.
		expect(effectiveKeyFor("engine")).toBe("engine")
		expect(effectiveKeyFor("tree_fingerprint")).toBe("tree_fingerprint")
	})
})
