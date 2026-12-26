// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Handler for `GET /ready`.
 */

import type { OpenAPIHono } from "@hono/zod-openapi"
import { toHonoRoute } from "@mailwoman/api-kit/hono-operation"

import { API_CAPABILITIES, type APICapability } from "#capabilities"
import type { MailwomanAPIEngine } from "#engine"
import { type CapabilityStatus, RetrieveReadyOperation } from "#operations/retrieve/ready"

/**
 * Options for registering `GET /ready`.
 */
export interface ReadyRouteOptions {
	capabilities: ReadonlySet<APICapability> | null
	dataPolicy: string | null
	ogcMounted?: boolean
	tilesMounted?: boolean
	processesMounted?: boolean
}

/**
 * Register `GET /ready` against an injected {@link MailwomanAPIEngine}.
 */
export function registerReadyRoute(app: OpenAPIHono, engine: MailwomanAPIEngine, options: ReadyRouteOptions): void {
	const { capabilities, dataPolicy, ogcMounted, tilesMounted, processesMounted } = options

	const capEnabled = (capability: APICapability): boolean => capabilities === null || capabilities.has(capability)

	app.openapi(toHonoRoute(RetrieveReadyOperation), async (c) => {
		const snapshot = await engine.readiness?.()
		const capStates: Record<string, CapabilityStatus> = {}

		for (const capability of API_CAPABILITIES) {
			if (!capEnabled(capability)) {
				capStates[capability] = "disabled"

				continue
			}

			switch (capability) {
				case "parse":
					capStates[capability] = engine.parse ? "ready" : "degraded"

					break
				case "format":
					capStates[capability] = "ready"

					break
				case "geocode":
					capStates[capability] = engine.geocode ? "ready" : "degraded"

					break
				case "reverse":
					capStates[capability] = engine.reverse ? "ready" : "degraded"

					break
				case "poi":
					capStates[capability] = engine.geocode ? "ready" : "degraded"

					break
				case "tiles":
					capStates[capability] = tilesMounted ? "ready" : capabilities ? "degraded" : "disabled"

					break
				case "ogc":
					capStates[capability] = ogcMounted ? "ready" : capabilities ? "degraded" : "disabled"

					break
				case "processes":
					capStates[capability] = processesMounted ? "ready" : capabilities ? "degraded" : "disabled"

					break
			}
		}

		if (snapshot?.capabilities) {
			for (const [key, value] of Object.entries(snapshot.capabilities)) {
				if (value != null) {
					capStates[key] = value
				}
			}
		}

		const degraded = Object.values(capStates).some((status) => status === "degraded")

		const body = {
			status: degraded ? ("degraded" as const) : ("ready" as const),
			capabilities: capStates,
			data_policy: snapshot && "dataPolicy" in snapshot ? (snapshot.dataPolicy ?? null) : dataPolicy,
			policy_refusals: snapshot?.policyRefusals ? [...snapshot.policyRefusals] : [],
			layers: snapshot?.layers ? { ...snapshot.layers } : {},
		}

		return c.json(body, degraded ? 503 : 200)
	})
}
