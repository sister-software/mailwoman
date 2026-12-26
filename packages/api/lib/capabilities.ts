// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Declarative capability registry and preset profiles for `@mailwoman/api`.
 *
 * Eight orthogonal capabilities govern route mounting, OpenAPI emission, conformance, and preflight.
 *
 * Bulk OGC item browsing (`ogc:items`) stays opt-in even under the `full` profile.
 */

/**
 * The eight orthogonal capabilities supported across Mailwoman HTTP surfaces.
 */
export const API_CAPABILITIES = ["parse", "format", "geocode", "reverse", "poi", "tiles", "ogc", "processes"] as const

/**
 * Opt-in capability enabling bulk `/collections/{collectionId}/items` browsing.
 */
export const OGC_ITEMS_CAPABILITY = "ogc:items" as const

/**
 * Every valid capability token accepted by `--enable`, `MAILWOMAN_ENABLE`, and plugin options.
 */
export const ALL_API_CAPABILITIES = [...API_CAPABILITIES, OGC_ITEMS_CAPABILITY] as const

/**
 * One capability token in the Mailwoman API capability registry.
 */
export type APICapability = (typeof ALL_API_CAPABILITIES)[number]

/**
 * Preset capability profiles for common Mailwoman deployments.
 */
export const API_PROFILES = {
	"parse-only": ["parse", "format"],
	geocoder: ["parse", "format", "geocode", "reverse"],
	"tiles-only": ["tiles", "ogc"],
	full: ["parse", "format", "geocode", "reverse", "poi", "tiles", "ogc", "processes"],
} as const satisfies Record<string, readonly APICapability[]>

/**
 * One preset capability profile.
 */
export type APIProfile = keyof typeof API_PROFILES

/**
 * Ordered list of valid {@link APIProfile} names.
 */
export const API_PROFILE_NAMES: readonly APIProfile[] = Object.keys(API_PROFILES) as APIProfile[]

const CAPABILITY_SET: ReadonlySet<string> = new Set(ALL_API_CAPABILITIES)

/**
 * Type guard verifying whether `value` names a registered {@link APICapability}.
 */
export function isAPICapability(value: string): value is APICapability {
	return CAPABILITY_SET.has(value)
}

/**
 * Type guard verifying whether `value` names a registered {@link APIProfile}.
 */
export function isAPIProfile(value: string): value is APIProfile {
	return Object.hasOwn(API_PROFILES, value)
}

/**
 * Parse and validate one {@link APIProfile} name.
 *
 * @throws When `raw` doesn't match a known profile name.
 */
export function parseAPIProfile(raw: string): APIProfile {
	const normalized = raw.trim().toLowerCase()

	if (!isAPIProfile(normalized)) {
		throw new Error(`Unknown API profile "${raw}". Expected one of: ${API_PROFILE_NAMES.join(", ")}.`)
	}

	return normalized
}

/**
 * Parse a comma-separated string or list of capability names into a validated set.
 *
 * When `ogc:items` is requested, `ogc` is added so discovery and collection endpoints mount.
 *
 * @throws When the input contains an unknown capability name or yields an empty set.
 */
export function parseCapabilityList(raw: string | readonly string[]): ReadonlySet<APICapability> {
	const parts = (typeof raw === "string" ? raw.split(",") : raw)
		.map((part) => part.trim().toLowerCase())
		.filter((part) => part.length > 0)

	if (!parts.length) {
		throw new Error(`Capability list cannot be empty. Expected one or more of: ${ALL_API_CAPABILITIES.join(", ")}.`)
	}

	const resolved = new Set<APICapability>()

	for (const token of parts) {
		if (!isAPICapability(token)) {
			throw new Error(`Unknown API capability "${token}". Expected one of: ${ALL_API_CAPABILITIES.join(", ")}.`)
		}

		resolved.add(token)

		if (token === OGC_ITEMS_CAPABILITY) {
			resolved.add("ogc")
		}
	}

	return resolved
}

/**
 * Options for resolving an active capability set.
 */
export interface CapabilitySelectionOptions {
	/**
	 * Explicit capabilities to enable.
	 *
	 * Combined with `profile` when both are provided.
	 */
	capabilities?: Iterable<APICapability> | null
	/**
	 * Preset capability profile (`parse-only`, `geocoder`, `tiles-only`, `full`).
	 */
	profile?: APIProfile | null
}

/**
 * Resolve optional `profile` and `capabilities` into an explicit set, or `null` when both are omitted.
 *
 * A `null` return signals degraded-boot compatibility mode where all native routes mount
 * and absent engine methods respond with `501` or `503`.
 */
export function resolveCapabilities(options: CapabilitySelectionOptions = {}): ReadonlySet<APICapability> | null {
	const hasProfile = options.profile != null
	const hasCapabilities = options.capabilities != null

	if (!hasProfile && !hasCapabilities) return null

	const resolved = new Set<APICapability>()

	if (options.profile != null) {
		if (!isAPIProfile(options.profile)) {
			throw new Error(
				`Unknown API profile "${String(options.profile)}". Expected one of: ${API_PROFILE_NAMES.join(", ")}.`
			)
		}

		for (const capability of API_PROFILES[options.profile]) {
			resolved.add(capability)
		}
	}

	if (options.capabilities != null) {
		for (const capability of options.capabilities) {
			if (!isAPICapability(capability)) {
				throw new Error(
					`Unknown API capability "${String(capability)}". Expected one of: ${ALL_API_CAPABILITIES.join(", ")}.`
				)
			}

			resolved.add(capability)

			if (capability === OGC_ITEMS_CAPABILITY) {
				resolved.add("ogc")
			}
		}
	}

	return resolved
}

/**
 * Whether `capability` is active under `enabled` (`null` means all default capabilities are active).
 */
export function isCapabilityEnabled(enabled: ReadonlySet<APICapability> | null, capability: APICapability): boolean {
	if (enabled === null) {
		return capability !== OGC_ITEMS_CAPABILITY
	}

	return enabled.has(capability)
}
