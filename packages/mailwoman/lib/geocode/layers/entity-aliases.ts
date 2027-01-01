// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Opens customer-local private entity-alias databases (`custom-entity-aliases`)
 *   selected in the data root's active catalog.
 *
 *   Each selected database is checked against `MAILWOMAN_DATA_POLICY` before attaching
 *   and consulted with precedence ahead of shipped `poi.db` and build-local OpenStreetMap layers.
 */

import {
	type ArtifactManifest,
	BuildRecipeName,
	type LayerManifest,
	LayerManifestState,
	probeLayerManifest,
	ServingRole,
	type layerschemadatabase,
} from "@mailwoman/core/layers"
import { parseDataPolicy } from "@mailwoman/license/refusals"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { POILookup } from "@mailwoman/resolver-wof-sqlite/poi"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePathBuilder, type PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { $public } from "#env"
import type { POIExecutorLookup } from "#poi/executor"

/**
 * Whether an installed POI artifact was built by the customer-local `custom-entity-aliases` BYOD recipe.
 */
export function isCustomerEntityAliasArtifact(manifest: ArtifactManifest): boolean {
	return manifest.recipe === BuildRecipeName.CustomEntityAliases
}

type CustomerEntityAliasAdmission = (manifest: LayerManifest, path: string) => void

/**
 * Opened handle for customer-local private entity-alias databases (`custom-entity-aliases`).
 *
 * @public
 */
export interface CustomerEntityAliasLayer extends Disposable {
	readonly lookup: POIExecutorLookup | null
	readonly paths: readonly string[]
}

/**
 * Opens active customer-local `custom-entity-aliases` databases under `dataRoot`,
 * enforcing `MAILWOMAN_DATA_POLICY` before attaching.
 *
 * @throws When `MAILWOMAN_DATA_POLICY` refuses a database's license or cannot read its manifest.
 * @public
 */
export async function openCustomerEntityAliasDatabases(
	dataRoot: PathBuilderLike,
	catalog?: LayerCatalog,
	options: { admit?: CustomerEntityAliasAdmission } = {}
): Promise<CustomerEntityAliasLayer> {
	const root = resolvePathBuilder(dataRoot)
	const snapshot = catalog ?? (await LayerCatalog.read(root))
	const refuse = parseDataPolicy($public.MAILWOMAN_DATA_POLICY)

	const admit: CustomerEntityAliasAdmission | undefined =
		options.admit ??
		(refuse.length ? (manifest, path) => assertLayerObligationsAccepted(manifest, path, refuse) : undefined)

	const paths: string[] = []
	const seen = new Set<string>()

	for (const entry of snapshot.selection?.entries ?? []) {
		if (entry.role !== ServingRole.POI) continue

		const resolved = await snapshot.resolve(ServingRole.POI, entry.scope)

		for (const artifact of resolved) {
			if (!isCustomerEntityAliasArtifact(artifact.manifest)) continue

			if (seen.has(artifact.path) || !(await pathExists(artifact.path))) continue

			seen.add(artifact.path)

			if (admit) {
				using db = new DatabaseClient<layerschemadatabase>(artifact.path, { readOnly: true })
				const read = await probeLayerManifest(db)

				if (read.state === LayerManifestState.Absent) {
					throw new Error(
						`MAILWOMAN_DATA_POLICY is set, and ${artifact.path} can't be checked against it: ${read.reason}. ` +
							"Rebuild the layer, or update MAILWOMAN_DATA_POLICY."
					)
				}

				admit(read.manifest, artifact.path)
			}

			paths.push(artifact.path)
		}
	}

	if (!paths.length) {
		return {
			lookup: null,
			paths: [],
			[Symbol.dispose]: () => {},
		}
	}

	const lookups = paths.map((databasePath) => new POILookup({ databasePath }))

	return {
		lookup: {
			search: (query) => lookups.flatMap((lookup) => lookup.search(query)),
			release: lookups[0]?.release ?? null,
			source: lookups[0]?.source ?? "custom:entity-aliases",
			license: lookups[0]?.license ?? "LicenseRef-Customer-Private",
		},
		paths,
		[Symbol.dispose]: () => {
			for (const lookup of lookups) {
				lookup[Symbol.dispose]()
			}
		},
	}
}
