// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Hostname handling shared by designated http clients' allowlists.
 */

import { ResourceError } from "@mailwoman/sdk/errors/schema"

/**
 * A trailing dot makes a hostname fully qualified.
 *
 * Both hostnames reach the same server.
 * The allowlist contains `www.sec.gov` without the final dot.
 * The WHATWG parser preserves the dot.
 *
 * Stripped before the lookup so the fqdn form is admitted rather than rejected as an unknown host.
 */
export function canonicalHostname(url: URL): string {
	return url.hostname.endsWith(".") ? url.hostname.slice(0, -1) : url.hostname
}

/**
 * The status a refused request reports.
 *
 * The request itself is malformed for this client rather than the upstream.
 */
const HTTP_BAD_REQUEST = 400

export interface AssertAllowedHostOptions {
	/**
	 * Exact hostnames this client may reach.
	 *
	 * This check uses a `Set` lookup rather than a suffix check.
	 * `host.attacker.example` must not match.
	 * An `.endsWith(...)`-style test would admit it.
	 */
	allowed: ReadonlySet<string>
	/**
	 * Names the factory in the refusal, e.g. `createSECClient`.
	 */
	scope: string
	/**
	 * The {@link ResourceError} source segment, e.g. `sec`.
	 */
	clientName: string
	/**
	 * Replaces the plain host list in the not-allowed refusal, e.g. `SEC edgar hosts (…)`.
	 */
	hostsDescription?: string
	/**
	 * The client's own sentence after the host list — why the list is what it is.
	 */
	hostNote: string
}

/**
 * Reject a URL a designated client must not send its identifying headers to:
 * https only, allowlisted hosts only.
 *
 * @throws {ResourceError} With URN kind `request` — never transient, because
 * re-issuing the identical URL can only fail identically.
 */
export function assertAllowedHost(url: URL, options: AssertAllowedHostOptions): void {
	if (url.protocol !== "https:") {
		throw ResourceError.from(
			HTTP_BAD_REQUEST,
			`${options.scope}: refusing to request "${url}" over ${url.protocol.replace(":", "")} — this client only ` +
				"sends requests over https, so the configured User-Agent (a contact address) is never sent in cleartext.",
			options.clientName,
			"request",
			"insecure-scheme"
		)
	}

	if (!options.allowed.has(canonicalHostname(url))) {
		throw ResourceError.from(
			HTTP_BAD_REQUEST,
			`${options.scope}: refusing to request "${url}" — this client only sends requests to ` +
				`${options.hostsDescription ?? [...options.allowed].join(", ")}. ${options.hostNote}`,
			options.clientName,
			"request",
			"host-not-allowed"
		)
	}
}
