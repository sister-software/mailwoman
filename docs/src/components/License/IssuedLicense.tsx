// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The body of `/license/issued`: polls the worker's claim route and renders the key,
 *   refresh secret, `.env` fragment and install commands.
 *   Every answer the worker returns lives only in the DOM.
 */

import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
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
	const copiedText = translate({ id: "license.issued.copied", message: "✓ Copied" })

	return (
		<button type="button" className={styles.copyButton} onClick={() => void copy(text)} title={label}>
			{copied ? copiedText : label}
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
	const portalURL = claim.portal_url || BILLING_PORTAL_URL

	return (
		<>
			<dl className={styles.facts}>
				<dt>
					<Translate id="license.issued.field.licensee">Licensee</Translate>
				</dt>
				<dd>{claim.licensee}</dd>
				{claim.plan ? (
					<>
						<dt>
							<Translate id="license.issued.field.plan">Plan</Translate>
						</dt>
						<dd>
							<code>{claim.plan}</code>
						</dd>
					</>
				) : null}
				<dt>
					<Translate id="license.issued.field.scope">Scope</Translate>
				</dt>
				<dd>
					<Translate id="license.issued.scopeAll">all packages</Translate>
				</dd>
				<dt>
					<Translate id="license.issued.field.issued">Issued</Translate>
				</dt>
				<dd>{claim.issued}</dd>
				<dt>
					<Translate id="license.issued.field.validUntil">Valid until</Translate>
				</dt>
				<dd>
					<Translate id="license.issued.validUntilValue" values={{ expires: claim.expires }}>
						{"{expires} (UTC, inclusive)"}
					</Translate>
				</dd>
				<dt>
					<Translate id="license.issued.field.licenseId">License id</Translate>
				</dt>
				<dd>
					<code>{claim.lid}</code>
				</dd>
			</dl>

			<h2>
				<Translate id="license.issued.yourKey">Your key</Translate>
			</h2>
			<pre className={styles.token}>{claim.token}</pre>
			<div className={styles.copyRow}>
				<CopyButton text={claim.token} label={translate({ id: "license.issued.copyKey", message: "Copy key" })} />
				<CopyButton
					text={envFragment}
					label={translate({ id: "license.issued.copyEnv", message: "Copy as .env line" })}
				/>
			</div>

			{claim.refresh_secret ? (
				<div className={styles.secret}>
					<h2>
						<Translate id="license.issued.yourSecret">Your refresh secret</Translate>
					</h2>
					<p>
						<strong>
							<Translate id="license.issued.shownOnce">Shown once.</Translate>
						</strong>{" "}
						<Translate id="license.issued.keepSecret">
							Keep it with the key; it is what fetches your renewals.
						</Translate>
					</p>
					<pre className={styles.token}>{claim.refresh_secret}</pre>
					<div className={styles.copyRow}>
						<CopyButton
							text={claim.refresh_secret}
							label={translate({ id: "license.issued.copySecret", message: "Copy secret" })}
						/>
					</div>
				</div>
			) : (
				<p>
					<Translate id="license.issued.secretAlreadyShown">
						The refresh secret was shown when this page first loaded, and is in your first email. It is not shown again.
					</Translate>
				</p>
			)}

			<h2>
				<Translate id="license.issued.installHeading">Install it</Translate>
			</h2>
			<p>
				<Translate id="license.issued.installLead">
					On each machine that runs mailwoman, adopt the key once and check it:
				</Translate>
			</p>
			<pre className={styles.token}>
				{adopt}
				{"\n"}
				mailwoman license verify --online
			</pre>
			<div className={styles.copyRow}>
				<CopyButton
					text={`${adopt}\nmailwoman license verify --online`}
					label={translate({ id: "license.issued.copyCommands", message: "Copy commands" })}
				/>
			</div>
			<p>
				<Translate
					id="license.issued.envHint"
					values={{
						envVar: <code>{envFragment.split("=")[0]}</code>,
						refreshCmd: <code>mailwoman license refresh</code>,
					}}
				>
					{"Or set {envVar} in the environment. After a renewal, {refreshCmd} fetches the current key."}
				</Translate>
			</p>

			<p>
				<Translate
					id="license.issued.billingPortal"
					values={{
						portalLink: (
							<a href={portalURL}>
								<Translate id="license.issued.portalLink">the billing portal</Translate>
							</a>
						),
					}}
				>
					{"The same key is in your email. Change the card, the plan, or cancel at {portalLink}."}
				</Translate>
			</p>
		</>
	)
}

const Phase: React.FC<{ state: ClaimState; sessionID: string }> = ({ state, sessionID }) => {
	switch (state.phase) {
		case "polling":
			return (
				<p>
					<Translate id="license.issued.polling">
						Confirming your payment with Stripe… This takes a few seconds; the page updates on its own.
					</Translate>
				</p>
			)
		case "issued":
			return <Issued claim={state.claim} />
		case "waiting_too_long":
			return (
				<p>
					<Translate
						id="license.issued.waitingTooLong"
						values={{
							support: supportLink(`License not issued for ${sessionID}`),
							sessionID: <code>{sessionID}</code>,
						}}
					>
						{
							"Your payment is recorded but the key is not ready yet. It arrives by email on its own. If it has not arrived within an hour, write to {support} with your session id {sessionID}."
						}
					</Translate>
				</p>
			)
		case "revoked":
			return (
				<p>
					<Translate id="license.issued.revoked" values={{ support: supportLink(`Revoked license ${sessionID}`) }}>
						{"This license has been revoked. Write to {support}."}
					</Translate>
				</p>
			)
		case "not_found":
			return (
				<p>
					<Translate id="license.issued.notFound" values={{ support: supportLink(`Unknown session ${sessionID}`) }}>
						{"Stripe does not know this session. Use the link Stripe sent you, or write to {support}."}
					</Translate>
				</p>
			)
		default:
			return (
				<p>
					<Translate id="license.issued.serviceUnavailable">
						The license service did not answer. The key arrives by email on its own; reload this page to try again.
					</Translate>
				</p>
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
