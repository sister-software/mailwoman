// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Queries a running external geocoder and reads only its top result.
 *
 *   The client never starts a service and refuses shared public endpoints.
 *   A result without a coordinate counts as a miss at every distance threshold.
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
	probeExternalEndpointIdentity,
} from "mailwoman/tools/eval-harness/gauntlet/snapshot/protocol"

const MAX_ATTEMPTS = 3
const BASE_RETRY_DELAY_MS = 250
const REQUEST_TIMEOUT_MS = 20_000

/**
 * A paced client that requests one result per query from a running local external geocoder.
 *
 * Live comparisons always call {@linkcode assertScorableEndpoint} and refuse shared public hosts.
 */
export class ExternalGeocoderClient extends APIClient {
	readonly engine: ExternalEngine
	readonly endpoint: string
	readonly #protocol: ExternalEngineProtocol

	constructor(engine: ExternalEngine, endpoint: string, overrides: Partial<APIClientConfig> = {}) {
		super({
			displayName: `external:${engine}`,
			minRequestIntervalMs: EXTERNAL_ARM_MIN_REQUEST_INTERVAL_MS,
			retry: { maxAttempts: MAX_ATTEMPTS, baseDelayMs: BASE_RETRY_DELAY_MS },
			...overrides,
			axios: {
				timeout: REQUEST_TIMEOUT_MS,
				headers: { "User-Agent": "mailwoman-dev-mcp" },
				...overrides.axios,
			},
		})

		this.engine = engine
		this.endpoint = assertScorableEndpoint(endpoint)
		this.#protocol = externalEngineProtocol(engine)
	}

	/**
	 * Returns the top result for one raw query.
	 *
	 * @throws When the endpoint stays unavailable after retries.
	 */
	async search(query: string): Promise<ExternalAnswer> {
		const response = await this.fetch<unknown>({ url: `${this.endpoint}${this.#protocol.searchPath(query)}` })

		return this.#protocol.readTop(response.data)
	}

	/**
	 * Reads the endpoint's identity from its status and search responses.
	 *
	 * @throws When the search probe fails, or when neither the endpoint nor the caller supplies a version.
	 */
	async probeIdentity(declaredVersion?: string): Promise<ExternalArmIdentity> {
		return probeExternalEndpointIdentity(
			this.engine,
			this.endpoint,
			(url) => this.fetch<unknown>({ url }),
			declaredVersion
		)
	}
}
