// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Bakes Mailwoman's 24 foliage `.glb` models into `public/foliage/pack.bin` (`MWF1`).
 *
 * Delegates glTF parsing and Z-up trunk-centered normalization to `#scene/trees/glb-normalize`
 * so the offline pack builder and Earth's Look Dev browser hot-swap produce identical geometry.
 */

import { readLocalBuffer, sortedGlob } from "@mailwoman/core/fs/readers"
import { writeLocalBuffer } from "@mailwoman/core/fs/writers"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { resolvePath } from "path-ts"

import {
	encodeFoliagePack,
	FOLIAGE_ARCHETYPE_SLUGS,
	type FoliageArchetypeID,
	type FoliagePackModelInput,
} from "#scene/trees/foliage-pack"
import { normalizeFoliageGLB } from "#scene/trees/glb-normalize"

async function main(): Promise<void> {
	const { values } = parseArguments({
		options: {
			input: { type: "string" },
			output: { type: "string" },
		},
	})

	if (!values.input) {
		throw new Error("Pass --input <path-to-Mailwoman_Foliage_Pack>")
	}

	const inputRoot = values.input
	const outputPath = values.output ?? resolvePackagePath("@mailwoman/earth", "public", "foliage", "pack.bin")
	const models: FoliagePackModelInput[] = []

	for (let i = 0; i < FOLIAGE_ARCHETYPE_SLUGS.length; i++) {
		const slug = FOLIAGE_ARCHETYPE_SLUGS[i]!
		const dirPath = resolvePath(inputRoot, slug)
		const glbPaths = await sortedGlob(dirPath, "*.glb")
		const glbPath = glbPaths[0]

		if (!glbPath) {
			throw new Error(`No .glb file found under ${dirPath}`)
		}

		const bytes = await readLocalBuffer(glbPath)
		const { model } = normalizeFoliageGLB(i as FoliageArchetypeID, slug, bytes)
		models.push(model)

		console.log(
			`${slug.padEnd(20)} verts=${String(model.vertices.length).padStart(3)} tris=${String(model.indices.length / 3).padStart(3)} aspect=${model.naturalAspect.toFixed(2)} trunk=${model.hasTrunk ? "yes" : "no"}`
		)
	}

	const packed = encodeFoliagePack(models)
	await writeLocalBuffer(packed, outputPath)

	console.log(`Wrote ${outputPath} (${packed.byteLength.toLocaleString()} bytes)`)
}

await main()
