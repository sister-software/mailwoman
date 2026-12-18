// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The body of `/license/issued`: polls the worker's claim route and renders the key,
 *   refresh secret, `.env` fragment and install commands.
 *   Every answer the worker returns lives only in the DOM.
 */

import Link from "@docusaurus/Link"
import Translate from "@docusaurus/Translate"
import type { IssuedClaim } from "@mailwoman/license-worker/claim-interface"
import {
	CLAIM_INTERVAL_MS,
	fetchClaim,
	initialClaimState,
	nextClaimState,
	type ClaimState,
} from "@mailwoman/license-worker/client/claim"
import { BILLING_PORTAL_URL } from "@mailwoman/license-worker/client/constants"
import { SUPPORT_EMAIL } from "@mailwoman/license/product/agreement"
import { useClipboard } from "@mailwoman/react"
import type React from "react"
import { useEffect, useReducer } from "react"

import styles from "./styles.module.css"

const CopyButton: React.FC<{ text: string; label: string }> = ({ text, label }) => {
	const { copied, copy } = useClipboard()

	return (
		<button type="button" className={styles.copyButton} onClick={() => void copy(text)} title={label}>
			{copied ? "✓ Copied" : label}
		</button>
	)
}

const supportLink = (subject: string) => (
	<a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`}>{SUPPORT_EMAIL}</a>
)

const Issued: React.FC<{ claim: IssuedClaim }> = ({ claim }) => {
	const adopt = claim.refresh_secret
		? `mailwoman license adopt "${claim.token}" --secret "${claim.refresh_secret}"`
		: `mailwoman license adopt "${claim.token}"`

	const envFragment = `MAILWOMAN_LICENSE_KEY="${claim.token}"`

	return (
		<>
			<dl className={styles.facts}>
				<dt>Licensee</dt>
				<dd>{claim.licensee}</dd>
				<dt>Scope</dt>
				<dd>all packages</dd>
				<dt>Issued</dt>
				<dd>{claim.issued}</dd>
				<dt>Valid until</dt>
				<dd>{claim.expires} (UTC, inclusive)</dd>
				<dt>License id</dt>
				<dd>
					<code>{claim.lid}</code>
				</dd>
			</dl>

			<h2>Your key</h2>
			<pre className={styles.token}>{claim.token}</pre>
			<div className={styles.copyRow}>
				<CopyButton text={claim.token} label="Copy key" />
				<CopyButton text={envFragment} label="Copy as .env line" />
			</div>

			{claim.refresh_secret ? (
				<div className={styles.secret}>
					<h2>Your refresh secret</h2>
					<p>
						<strong>Shown once.</strong> Keep it with the key; it is what fetches your renewals.
					</p>
					<pre className={styles.token}>{claim.refresh_secret}</pre>
					<div className={styles.copyRow}>
						<CopyButton text={claim.refresh_secret} label="Copy secret" />
					</div>
				</div>
			) : (
				<p>
					The refresh secret was shown when this page first loaded, and is in your first email. It is not shown again.
				</p>
			)}

			<h2>Install it</h2>
			<p>On each machine that runs mailwoman, adopt the key once and check it:</p>
			<pre className={styles.token}>
				{adopt}
				{"\n"}
				mailwoman license verify --online
			</pre>
			<div className={styles.copyRow}>
				<CopyButton text={`${adopt}\nmailwoman license verify --online`} label="Copy commands" />
			</div>
			<p>
				Or set <code>{envFragment.split("=")[0]}</code> in the environment. After a renewal,{" "}
				<code>mailwoman license refresh</code> fetches the current key.
			</p>

			<p>
				The same key is in your email. Change the card, the plan, or cancel at{" "}
				<a href={BILLING_PORTAL_URL}>the billing portal</a>.
			</p>
		</>
	)
}

const Phase: React.FC<{ state: ClaimState; sessionID: string }> = ({ state, sessionID }) => {
	switch (state.phase) {
		case "polling":
			return <p>Confirming your payment with Stripe… This takes a few seconds; the page updates on its own.</p>
		case "issued":
			return <Issued claim={state.claim} />
		case "waiting_too_long":
			return (
				<p>
					Your payment is recorded but the key is not ready yet. It arrives by email on its own. If it has not arrived
					within an hour, write to {supportLink(`License not issued for ${sessionID}`)} with your session id{" "}
					<code>{sessionID}</code>.
				</p>
			)
		case "revoked":
			return <p>This license has been revoked. Write to {supportLink(`Revoked license ${sessionID}`)}.</p>
		case "not_found":
			return (
				<p>
					Stripe does not know this session. Use the link Stripe sent you, or write to{" "}
					{supportLink(`Unknown session ${sessionID}`)}.
				</p>
			)
		default:
			return (
				<p>The license service did not answer. The key arrives by email on its own; reload this page to try again.</p>
			)
	}
}

export const IssuedLicense: React.FC<{ sessionID: string | null }> = ({ sessionID }) => {
	const [state, dispatch] = useReducer(nextClaimState, undefined, initialClaimState)

	useEffect(() => {
		if (!sessionID || state.phase !== "polling") return undefined

		const controller = new AbortController()
		let timer: ReturnType<typeof setTimeout> | null = null

		const poll = async () => {
			const event = await fetchClaim(sessionID, controller.signal)

			if (controller.signal.aborted) return

			dispatch(event)
			timer = setTimeout(() => void poll(), CLAIM_INTERVAL_MS)
		}

		void poll()

		return () => {
			controller.abort()

			if (timer) {
				clearTimeout(timer)
			}
		}
		// `state.phase` is a dependency so the cleanup aborts the loop when polling ends.
	}, [sessionID, state.phase])

	if (!sessionID) {
		return (
			<p>
				<Translate
					id="license.issued.missingSession"
					values={{
						licenseLink: (
							<Link to="/license">
								<Translate id="license.issued.licensePageLink">the license page</Translate>
							</Link>
						),
					}}
				>
					{"This page is where Stripe sends you after payment. To provide a license, start at {licenseLink}."}
				</Translate>
			</p>
		)
	}

	return <Phase state={state} sessionID={sessionID} />
}
