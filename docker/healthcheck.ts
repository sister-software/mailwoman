// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Container health probe for both slim and distroless Mailwoman runtime images.
 *
 * Probes the configured host/port (falling back across IPv4 and IPv6 loopback for wildcard binds)
 * and exits `0` when `/health` returns an OK HTTP response.
 */

// oxlint-disable node/no-process-env, sister-software/no-process-globals -- standalone container healthcheck runs outside the CLI/monorepo config layer
const rawPort = process.env.MAILWOMAN_PORT ?? ""
const port = /^\d+$/.test(rawPort) ? rawPort : (process.env.PORT ?? "9895")
const rawHost = (process.env.MAILWOMAN_HOST ?? process.env.HOST ?? "").trim()
// oxlint-enable node/no-process-env, sister-software/no-process-globals
const host = rawHost.replace(/^\[([^\]]*:[^\]]*)\]$/, "$1")

const urls =
	host && host !== "::"
		? [`http://${host === "0.0.0.0" ? "127.0.0.1" : host.includes(":") ? `[${host}]` : host}:${port}/health`]
		: [`http://127.0.0.1:${port}/health`, `http://[::1]:${port}/health`]

try {
	await Promise.any(
		urls.map(async (url) => {
			const response = await fetch(url)

			if (!response.ok) {
				throw new Error(`HTTP ${response.status}`)
			}
		})
	)
} catch {
	// oxlint-disable-next-line node/no-process-exit -- Docker HEALTHCHECK reads the exit code
	process.exit(1)
}

export {}
