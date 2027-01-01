// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Loader tests for the sealed street-morphology FST artifact (`fst-street-morphology.bin`):
 *
 *   - Artifact round-trip: build → serialize → load via the loader → identical matches
 *     to the in-process build on street-type probes ("rue", "avenue", "straße")
 *   - Provenance passes through the trailer and loader
 *   - Web-deserializer parity: `deserializeFSTWeb` over the same artifact bytes matches
 *   - Degrade path: a missing or unreadable explicit artifact falls back to the
 *     dictionary build (warning, never a throw)
 */

import { resourceDictionaryPath } from "@mailwoman/dictionaries/paths"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalBuffer, changeMode, writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { afterAll, describe, expect, it } from "vitest"

import { BinaryFSTDel1Lookup, del1SidecarPathFor, deserializeFSTWeb, serializeFST } from "#fst"
import type { PlaceEntry } from "#fst"
import { buildStreetMorphologyFST, loadStreetMorphologyFST } from "#labels/street"

const DICTIONARIES_DIR = resourceDictionaryPath("libpostal")

/**
 * Street-type probes across the served languages: fr, en, de.
 */
const PROBES = ["rue", "avenue", "straße"] as const

/**
 * Project the identity triple so comparisons ignore object identity.
 */
const keyOf = (entries: PlaceEntry[]) => entries.map((e) => [e.wofID, e.placetype, e.name])

const tempDir = await temporaryDirectory("morphology-fst-loader-")
const artifactPath = tempDir.path("fst-street-morphology.bin")
const built = await buildStreetMorphologyFST({ dictionariesDir: DICTIONARIES_DIR })

await writeLocalFile(serializeFST(built.matcher, built.provenance), artifactPath)
// The sealed posture `mailwoman gazetteer build street-morphology` leaves.
await changeMode(artifactPath, 0o444)

afterAll(() => tempDir[Symbol.asyncDispose]())

describe("loadStreetMorphologyFST", () => {
	it("loads the sealed artifact and matches the in-process build on street-type probes", async () => {
		const loaded = await loadStreetMorphologyFST({ artifactPath })

		expect(loaded.source).toBe("artifact")
		expect(loaded.path).toBe(artifactPath)

		for (const probe of PROBES) {
			const fromArtifact = loaded.matcher.query(probe).accepting
			const fromBuild = built.matcher.query(probe).accepting

			expect(fromArtifact.length).toBeGreaterThan(0)
			expect(fromArtifact.every((e) => e.placetype === "street_affix")).toBe(true)
			expect(keyOf(fromArtifact)).toEqual(keyOf(fromBuild))
		}
	})

	it("carries the build provenance through the artifact trailer", async () => {
		const loaded = await loadStreetMorphologyFST({ artifactPath })

		expect(loaded.provenance?.placeCount).toBe(built.provenance.placeCount)
		expect(loaded.provenance?.nameInsertions).toBe(built.provenance.nameInsertions)
		expect(loaded.provenance?.countries).toEqual(built.provenance.countries)
	})

	it("web-deserializer parity: deserializeFSTWeb over the artifact bytes matches the node matchers", async () => {
		const bytes = await readLocalBuffer(artifactPath)
		const web = deserializeFSTWeb(new Uint8Array(bytes))

		for (const probe of PROBES) {
			expect(keyOf(web.query(probe).accepting)).toEqual(keyOf(built.matcher.query(probe).accepting))
		}
	})

	it("falls back to the dictionary build when the explicit artifact is missing", async () => {
		const loaded = await loadStreetMorphologyFST({
			artifactPath: tempDir.path("does-not-exist.bin"),
			dictionariesDir: DICTIONARIES_DIR,
		})

		expect(loaded.source).toBe("built")
		expect(loaded.path).toBeNull()
		expect(loaded.matcher.query("avenue").accepting.length).toBeGreaterThan(0)
	})

	it("falls back with a warning when the explicit artifact is unreadable — never a throw", async () => {
		const corruptPath = tempDir.path("corrupt.bin")

		await writeLocalBuffer(Buffer.from("not an FST artifact"), corruptPath)
		const warnings: string[] = []

		const loaded = await loadStreetMorphologyFST({
			artifactPath: corruptPath,
			dictionariesDir: DICTIONARIES_DIR,
			onWarn: (message) => warnings.push(message),
		})

		expect(loaded.source).toBe("built")
		expect(warnings).toHaveLength(1)
		expect(warnings[0]).toContain(corruptPath)
		expect(loaded.matcher.query("rue").accepting.length).toBeGreaterThan(0)
	})

	it("builds and loads an optional sibling FD1 v2 sidecar under 128 KiB without breaking sidecar-less artifacts", async () => {
		const withoutSidecar = await loadStreetMorphologyFST({ artifactPath })
		expect(withoutSidecar.del1Sidecar).toBeNull()

		const builtWithSidecar = await buildStreetMorphologyFST({
			dictionariesDir: DICTIONARIES_DIR,
			buildDel1Sidecar: true,
		})

		expect(builtWithSidecar.del1Sidecar).toBeDefined()
		expect(builtWithSidecar.del1Sidecar!.bytes.byteLength).toBeLessThan(131_072)

		const lookup = new BinaryFSTDel1Lookup(builtWithSidecar.del1Sidecar!.bytes)
		expect(lookup.lookupFuzzyToken("aveneu")).toContain("avenue")
		expect(lookup.lookupFuzzyToken("boulvard")).toContain("boulevard")

		const pairedArtifactPath = tempDir.path("paired-street-morphology.bin")
		const pairedSidecarPath = del1SidecarPathFor(pairedArtifactPath)

		await writeLocalFile(serializeFST(builtWithSidecar.matcher, builtWithSidecar.provenance), pairedArtifactPath)
		await writeLocalFile(builtWithSidecar.del1Sidecar!.bytes, pairedSidecarPath)

		const loadedPaired = await loadStreetMorphologyFST({ artifactPath: pairedArtifactPath })
		expect(loadedPaired.del1Sidecar).not.toBeNull()
		expect(loadedPaired.matcher.del1Sidecar).toBe(loadedPaired.del1Sidecar)
		expect(loadedPaired.del1Sidecar!.lookupFuzzyToken("aveneu")).toContain("avenue")
	})
})
