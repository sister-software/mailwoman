// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Paced HTTP client for recording external geocoder snapshots.
 *
 * By default this client calls {@linkcode assertScorableEndpoint} and refuses shared public instances.
 * A public-host snapshot requires `allowPublicHost: true`, enforces at most one request
 * per second on a single thread, and sends a contact-free generic user-agent header.
 */

import { APIClient, type APIClientConfig } from "@mailwoman/core/api"

import {
	assertScorableEndpoint,
	EXTERNAL_ARM_MIN_REQUEST_INTERVAL_MS,
	type ExternalAnswer,
	type ExternalArmIdentity,
	type ExternalEngine,
	externalEngineProtocol,
	type ExternalEngineProtocol,
	isRefusedPublicEndpoint,
	parseExternalEndpoint,
	probeExternalEndpointIdentity,
	PUBLIC_SNAPSHOT_MIN_REQUEST_INTERVAL_MS,
	PUBLIC_SNAPSHOT_USER_AGENT,
	readHTTPStatusFromError,
} from "#tools/eval-harness/gauntlet/snapshot/protocol"
import { SnapshotAnswerStatus } from "#tools/eval-harness/gauntlet/snapshot/schema"

const MAX_ATTEMPTS = 3
const BASE_RETRY_DELAY_MS = 250
const REQUEST_TIMEOUT_MS = 20_000

/**
 * Configuration options for {@linkcode ExternalSnapshotClient}.
 */
export interface ExternalSnapshotClientOptions extends Partial<APIClientConfig> {
	/**
	 * Permits recording a one-shot snapshot from a refused shared public host.
	 *
	 * The default is `false`.
	 * Callers pass `true` only after operator approval.
	 */
	allowPublicHost?: boolean
	/**
	 * Clock override for `requested_at` timestamps in deterministic tests.
	 */
	now?: () => Date
}

/**
 * Result of querying one case through {@linkcode ExternalSnapshotClient}.
 */
export interface SnapshotQueryOutcome {
	status: SnapshotAnswerStatus
	answer: ExternalAnswer
	httpStatus: number | null
	error: string | null
	raw: unknown
	requestedAt: string
}

/**
 * Paced client that queries an external geocoder and preserves raw response bodies and HTTP errors.
 */
export class ExternalSnapshotClient extends APIClient {
	readonly engine: ExternalEngine
	readonly endpoint: string
	readonly isPublicHost: boolean
	readonly effectiveMinRequestIntervalMs: number
	readonly #protocol: ExternalEngineProtocol
	readonly #now: () => Date

	constructor(engine: ExternalEngine, endpoint: string, options: ExternalSnapshotClientOptions = {}) {
		const { allowPublicHost = false, now = () => new Date(), ...apiOverrides } = options
		const isPublic = isRefusedPublicEndpoint(endpoint)
		const normalized = allowPublicHost ? parseExternalEndpoint(endpoint).normalized : assertScorableEndpoint(endpoint)

		const requestedInterval = apiOverrides.minRequestIntervalMs ?? EXTERNAL_ARM_MIN_REQUEST_INTERVAL_MS

		const minRequestIntervalMs = isPublic
			? Math.max(requestedInterval, PUBLIC_SNAPSHOT_MIN_REQUEST_INTERVAL_MS)
			: requestedInterval

		super({
			displayName: `snapshot:${engine}`,
			retry: { maxAttempts: MAX_ATTEMPTS, baseDelayMs: BASE_RETRY_DELAY_MS },
			...apiOverrides,
			minRequestIntervalMs,
			axios: {
				timeout: REQUEST_TIMEOUT_MS,
				headers: { "User-Agent": PUBLIC_SNAPSHOT_USER_AGENT },
				...apiOverrides.axios,
			},
		})

		this.engine = engine
		this.endpoint = normalized
		this.isPublicHost = isPublic
		this.effectiveMinRequestIntervalMs = minRequestIntervalMs
		this.#protocol = externalEngineProtocol(engine)
		this.#now = now
	}

	/**
	 * Probes the endpoint's status and search paths and returns its identity metadata.
	 */
	async probeIdentity(declaredVersion?: string): Promise<ExternalArmIdentity> {
		return probeExternalEndpointIdentity(
			this.engine,
			this.endpoint,
			(url) => this.fetch<unknown>({ url }),
			declaredVersion
		)
	}

	/**
	 * Queries one address string and returns its parsed top answer alongside the raw response body.
	 *
	 * Request failures are returned with `status: "failed"` and their HTTP status
	 * or error message instead of throwing or masquerading as an empty answer.
	 */
	async queryRaw(query: string): Promise<SnapshotQueryOutcome> {
		const requestedAt = this.#now().toISOString()

		try {
			const response = await this.fetch<unknown>({ url: `${this.endpoint}${this.#protocol.searchPath(query)}` })
			const answer = this.#protocol.readTop(response.data)

			return {
				status: answer.lat !== null && answer.lon !== null ? SnapshotAnswerStatus.Answered : SnapshotAnswerStatus.Empty,
				answer,
				httpStatus: response.status,
				error: null,
				raw: response.data,
				requestedAt,
			}
		} catch (error) {
			const httpStatus = readHTTPStatusFromError(error)
			const message = error instanceof Error ? error.message : String(error)

			return {
				status: SnapshotAnswerStatus.Failed,
				answer: {
					lat: null,
					lon: null,
					label: null,
					resultType: null,
					noResultReason: `request failed: ${message}`,
				},
				httpStatus,
				error: message,
				raw: null,
				requestedAt,
			}
		}
	}
}
