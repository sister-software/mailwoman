// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Discovers the Who's On First admin database and optional polygon sidecar for `mailwoman serve`,
 * and adapts {@link WOFReverseGeocoder} to {@link MailwomanAPIEngine.reverse}.
 */

import type { MailwomanAPIEngine, ReverseInit } from "@mailwoman/api"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import type { WOFPlacetype, WOFReverseGeocoder } from "@mailwoman/resolver-wof-sqlite"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { resolveDefaultPolygonsDatabasePath } from "@mailwoman/resolver-wof-sqlite/polygon-store"
import type { ServiceRegistry } from "async-init"
import type { PathBuilderLike } from "path-ts"

import { existingWOFDatabasePaths } from "#engine/resolver-backend"
import { $public } from "#env"
import { ResolverModuleService } from "#services/resolver-module"

async function resolveAdminCandidates(dataRoot: PathBuilderLike): Promise<string[]> {
	const explicit = $public.MAILWOMAN_WOF_ADMIN_DB

	if (explicit) {
		return (await pathExists(explicit)) ? [explicit] : []
	}

	const candidates: string[] = []
	const convention = wofDatabaseRoot(dataRoot)("admin-global-priority.db").toString()

	if (await pathExists(convention)) {
		candidates.push(convention)
	}

	try {
		for (const existing of await existingWOFDatabasePaths(null, dataRoot)) {
			if (!candidates.includes(existing)) {
				candidates.push(existing)
			}
		}
	} catch {
		// An unreadable active selection doesn't block checking the conventional admin DB above.
	}

	return candidates
}

/**
 * Resolves the optional Who's On First polygon sidecar (`wof-polygons.db`) from
 * `$MAILWOMAN_WOF_POLYGONS_DB` when set, falling back to `<dataRoot>/db/wof/wof-polygons*.db`.
 */
export async function resolvePolygonDBPath(dataRoot: PathBuilderLike = dataRootPath()): Promise<string | undefined> {
	const explicit = $public.MAILWOMAN_WOF_POLYGONS_DB

	if (explicit) {
		return (await pathExists(explicit)) ? explicit : undefined
	}

	const resolved = await resolveDefaultPolygonsDatabasePath(null, dataRoot)

	return resolved ? resolved.toString() : undefined
}

/**
 * Opens a {@link WOFReverseGeocoder} over `$MAILWOMAN_WOF_ADMIN_DB` or the data root's
 * `admin-global-priority.db` plus its optional polygon sidecar.
 *
 * Returns `null` when no admin database with a `place_bbox` R*Tree is available.
 */
export async function openWOFReverseGeocoder(
	mod: typeof import("@mailwoman/resolver-wof-sqlite"),
	dataRoot: PathBuilderLike = dataRootPath()
): Promise<WOFReverseGeocoder | null> {
	const adminCandidates = await resolveAdminCandidates(dataRoot)

	if (!adminCandidates.length) return null

	const polygonDBPath = await resolvePolygonDBPath(dataRoot)

	for (const adminDBPath of adminCandidates) {
		try {
			return new mod.WOFReverseGeocoder({
				adminDBPath,
				...(polygonDBPath ? { polygonDBPath } : {}),
			})
		} catch {
			// Skip databases that lack `place_bbox` or fail validation and try the next candidate.
		}
	}

	return null
}

/**
 * Opens a {@link WOFReverseGeocoder} using the resolver module service from `processScope`.
 */
export async function openServeReverseGeocoder(
	processScope: ServiceRegistry,
	dataRoot: PathBuilderLike
): Promise<WOFReverseGeocoder | null> {
	let mod: typeof import("@mailwoman/resolver-wof-sqlite")

	try {
		mod = await processScope.resolve(ResolverModuleService)
	} catch {
		return null
	}

	return openWOFReverseGeocoder(mod, dataRoot)
}

/**
 * Adapts a live {@link WOFReverseGeocoder} to the native `/reverse` engine method.
 */
export function createServeReverseHandler(
	getGeocoder: () => WOFReverseGeocoder
): NonNullable<MailwomanAPIEngine["reverse"]> {
	return async (lat, lon, init: ReverseInit) => {
		const rawLayers = init.layers?.map((layer) => layer.toLowerCase()) ?? []
		const placetypes = rawLayers.filter((layer) => layer !== "admin" && layer !== "poi")

		const result = await getGeocoder().reverseGeocode(
			lat,
			lon,
			placetypes.length ? { placetypes: placetypes as WOFPlacetype[] } : {}
		)

		const places = init.limit != null ? result.hierarchy.slice(0, init.limit) : result.hierarchy

		return {
			lat,
			lon,
			containment: result.containment,
			hierarchy: places.map((place) => ({
				id: place.id,
				name: place.name,
				placetype: place.placetype,
				country: place.country,
				lat: place.lat,
				lon: place.lon,
				distanceKm: place.distanceKm ?? null,
			})),
		}
	}
}
