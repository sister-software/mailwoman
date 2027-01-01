// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The committed address-system registry records the id of every distinct component order in
 *   `@mailwoman/codex`'s layouts and the system assigned to each country and script with a layout.
 *
 *   The address-system head has one output per id, so ids are append-only.
 *   `mailwoman dev generate address-systems` derives the registry from codex's layouts,
 *   and the label schema references the systems by these ids.
 *
 *   The file sits under `packages/trainer/data`, where the Rust trainer reads
 *   it (`DataFiles::in_repository`).
 */

import type { AddressScript } from "@mailwoman/codex/address/layouts"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { repoRootPath } from "@mailwoman/platform-node/paths"

import type { LabelSchemaAddressSystems } from "#labels/schema"

/**
 * The committed registry's path segments from the repository root.
 */
const REGISTRY_SEGMENTS = ["packages", "trainer", "data", "address_systems.json"] as const

/**
 * The committed registry's path.
 */
export const ADDRESS_SYSTEMS_PATH = repoRootPath(...REGISTRY_SEGMENTS)

/**
 * One address system: its stable id and the component order that defines it.
 */
export interface AddressSystemEntry {
	id: number
	key: string
}

/**
 * The address-system registry as committed.
 */
export interface AddressSystemRegistry {
	$comment: string
	systems: AddressSystemEntry[]
	members: Array<{ country: string; script: AddressScript; system: number }>
}

/**
 * Reads the committed registry, or null when it hasn't been generated.
 */
export async function readAddressSystemRegistry(path = ADDRESS_SYSTEMS_PATH): Promise<AddressSystemRegistry | null> {
	return readLocalJSONFile<AddressSystemRegistry>(path).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return null

		throw error
	})
}

/**
 * Reads the committed registry's systems in the form the label schema references.
 *
 * @throws When the registry hasn't been generated.
 */
export async function readAddressSystemsReference(): Promise<LabelSchemaAddressSystems> {
	const registry = await readAddressSystemRegistry()

	if (!registry) {
		throw new Error(`${ADDRESS_SYSTEMS_PATH} is missing; run \`mailwoman dev generate address-systems\``)
	}

	return { registry: REGISTRY_SEGMENTS.join("/"), systems: registry.systems }
}
