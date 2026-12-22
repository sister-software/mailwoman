// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Resolves the bind host and TCP port for the Mailwoman container entrypoint.
 *
 * `MAILWOMAN_PORT` takes precedence over `PORT`, defaulting to `MAILWOMAN_API_DEFAULT_PORT` (`9895`).
 * `MAILWOMAN_HOST` takes precedence over `HOST`, defaulting to `::` for dual-stack IPv6 and IPv4.
 */

import { MAILWOMAN_API_DEFAULT_PORT } from "@mailwoman/api"

import { $public } from "#env"

const DEFAULT_CONTAINER_HOST = "::"

function normalizeBindHost(host: string): string {
	if (host.startsWith("[") && host.endsWith("]") && host.includes(":")) {
		return host.slice(1, -1)
	}

	return host
}

/**
 * Resolves the hostname and TCP port the container server binds from environment variables.
 *
 * Precedence is `MAILWOMAN_PORT`, then `PORT`, then `9895` for the port.
 * Precedence is `MAILWOMAN_HOST`, then `HOST`, then `::` for the host.
 *
 * Bracketed IPv6 literals such as `[::1]` are unbracketed for `net.Server.listen`.
 */
export function resolveContainerListenOptions(
	env: {
		readonly MAILWOMAN_PORT?: number
		readonly PORT?: number
		readonly MAILWOMAN_HOST?: string
		readonly HOST?: string
	} = $public
): { readonly hostname: string; readonly port: number } {
	const port = env.MAILWOMAN_PORT ?? env.PORT ?? MAILWOMAN_API_DEFAULT_PORT
	const rawHost = env.MAILWOMAN_HOST ?? env.HOST ?? DEFAULT_CONTAINER_HOST

	return {
		hostname: normalizeBindHost(rawHost),
		port,
	}
}
