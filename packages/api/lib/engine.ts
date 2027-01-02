// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The native-surface engine interface.
 *
 *   Engine-agnostic like the drop-ins: the `mailwoman` CLI wires the real
 *   parse/geocode/resolve stack, and tests inject fixtures.
 *   `format` needs no engine method, because the routes wire it in-package from `@mailwoman/codex`.
 */

import type { ComponentDict } from "@mailwoman/codex/address/render"
import type { PostalStandard } from "@mailwoman/codex/address/standardize"
import type { GeocodeProfile } from "@mailwoman/core/geocode"
import type { InputModeSelection } from "@mailwoman/core/pipeline"
import type { AddressPositionPreference } from "@mailwoman/core/resolver"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

import type { EngineGeocodeResponse, GeocodeBiasPoint, GeocodeParent } from "#operations/geocode/address"
import type { EngineBatchResponse } from "#operations/geocode/batch"
import type { ParseResponse } from "#operations/parse/address"
import type { ParseBatchResponse } from "#operations/parse/batch"
import type { ReloadResponse } from "#operations/reload-data"
import type { ResolveResponse } from "#operations/resolve-tree"
import type { CapabilityStatus } from "#operations/retrieve/ready"
import type { EngineReverseResponse } from "#operations/reverse/point"
import type { EngineStandardizeResponse } from "#operations/standardize-address"

/**
 * The `/health` data block the engine contributes (model card, data-root inventory).
 */
export type HealthData = Record<string, unknown>

/**
 * Engine-supplied readiness details merged into `GET /ready`.
 *
 * Must never contain host filesystem paths.
 */
export interface ReadinessSnapshot {
	capabilities?: Partial<Record<string, CapabilityStatus>>
	dataPolicy?: string | null
	policyRefusals?: readonly string[]
	layers?: Readonly<Record<string, string>>
}

/**
 * Per-call options for {@link MailwomanAPIEngine.parse} and the geocode methods.
 */
export interface ParseInit {
	/**
	 * The input register; `formatted` runs the evidence-bundle channels off,
	 * and `auto` derives it from the input.
	 */
	inputMode: InputModeSelection
	/**
	 * Whether to include a diagnostic report.
	 */
	debug: boolean
}

/**
 * Per-call options for {@link MailwomanAPIEngine.geocode}.
 */
export interface GeocodeInit extends Pick<ParseInit, "inputMode"> {
	/**
	 * Points the resolver prefers candidates near.
	 * An empty list applies no bias.
	 */
	bias: readonly GeocodeBiasPoint[]
	/**
	 * A place that scopes every lookup, or null for none.
	 *
	 * An engine that can't apply it throws rather than answering unscoped.
	 */
	parent: GeocodeParent | null
	/**
	 * Whether the response includes the decoded tree.
	 * When false, `tree` is null.
	 */
	includeTree: boolean
	/**
	 * The reading the caller expects.
	 * It orders candidates and removes none.
	 */
	outcomeHint?: string
	/**
	 * The outcome kinds the caller admits.
	 *
	 * An engine that can't apply the outcome fields throws an `OutcomeRequestError`
	 * rather than answering without them.
	 */
	outcomeFilter?: readonly string[]
	/**
	 * Whether to include ranked address-point `positions` candidates on the response.
	 */
	includePositions?: boolean
	/**
	 * Preferred address-point placement class when multiple candidates share one key.
	 */
	positionPreference?: AddressPositionPreference
	/**
	 * Response profile (`"functional"` by default).
	 *
	 * Under `"legal"`, bare spatial grid references withhold coordinates.
	 */
	profile?: GeocodeProfile
	/**
	 * Opt-in flag allowing OpenStreetMap-assisted field standardization.
	 *
	 * Defaults to `false` and is refused under `MAILWOMAN_DATA_POLICY=no-share-alike` and `strict`.
	 */
	allowOSMStandardization?: boolean
	/**
	 * Whether to attach the additive `standardized` projection onto the response.
	 */
	includeStandardized?: boolean
	/**
	 * Postal standardization profile used when `includeStandardized` is enabled.
	 */
	postalStandard?: PostalStandard
	/**
	 * Suppress OpenStreetMap lookups upstream (used by `POST /standardize` when OSM standardization is disabled).
	 */
	excludeOSMSources?: boolean
	/**
	 * The request's signal.
	 * The server aborts it when it gives up on the request.
	 *
	 * An engine that reads it stops the geocode before its next stage and rejects with the signal's reason.
	 * The `/geocode` route passes the signal of its `Request`.
	 */
	signal?: AbortSignal
}

/**
 * Per-call options for {@link MailwomanAPIEngine.batch}.
 */
export interface BatchInit extends Pick<ParseInit, "inputMode"> {
	/**
	 * Exclude OpenStreetMap address-point lookups and OSM corroboration from batch rows.
	 *
	 * The `/batch` route sets this to `true` by default and also enforces the boundary on returned rows.
	 */
	excludeOSMSources?: boolean
	/**
	 * Opt-in flag allowing OpenStreetMap-assisted field standardization.
	 *
	 * Default `POST /batch` always sets this to `false`.
	 */
	allowOSMStandardization?: boolean
}

/**
 * Per-call options for {@link MailwomanAPIEngine.reverse}.
 */
export interface ReverseInit {
	/**
	 * Restrict the returned layers to `"admin"`, `"poi"`, or Who's On First placetypes.
	 */
	layers?: readonly string[]
	/**
	 * Maximum number of hierarchy entries or POI hits to return, deepest-first.
	 */
	limit?: number
	/**
	 * Search radius in meters for nearest-POI reverse lookups.
	 */
	radius?: number
}

/**
 * Input payload for {@link MailwomanAPIEngine.standardize}.
 */
export interface StandardizeInput {
	address?: string
	components?: ComponentDict
	country?: string
}

/**
 * Per-call options for {@link MailwomanAPIEngine.standardize}.
 */
export interface StandardizeInit extends Pick<ParseInit, "inputMode"> {
	postalStandard: PostalStandard
	allowOSMStandardization: boolean
	signal?: AbortSignal
}

/**
 * Geocode one address.
 */
export type GeocodeCallback = (address: string, opts: GeocodeInit) => Promise<EngineGeocodeResponse>

/**
 * The engine the native routes call.
 *
 * Every method is optional.
 * A route whose method is absent answers 501 or 503.
 */
export interface MailwomanAPIEngine {
	parse?(address: string, opts: ParseInit): Promise<ParseResponse>
	parseBatch?(addresses: string[], opts: ParseInit): Promise<ParseBatchResponse>
	geocode?: GeocodeCallback
	standardize?(input: StandardizeInput, opts: StandardizeInit): Promise<EngineStandardizeResponse>
	batch?(addresses: string[], opts: BatchInit): Promise<EngineBatchResponse>
	reverse?(lat: number, lon: number, opts: ReverseInit): Promise<EngineReverseResponse>
	resolveTree?(tree: AddressTree, opts: Record<string, unknown>): Promise<ResolveResponse>
	reload?(): Promise<ReloadResponse>
	health?(): Promise<HealthData>
	readiness?(): Promise<ReadinessSnapshot>
}
