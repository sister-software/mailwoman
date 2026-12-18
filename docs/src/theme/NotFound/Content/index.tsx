// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The 404 body, ejected from `@docusaurus/theme-classic`.
 *
 *   Upstream's copy is "Please contact the owner of the site that linked you to the
 *   original URL and let them know their link is broken."
 *   On our own 404s the owner is us, so that sentence asks the visitor to report the
 *   problem to the wrong person and offers them nowhere to go.
 *
 *   This explains what happened and hands over the four doors plus the routes people guess —
 *   `/pricing` and `/license` now redirect, but a mistyped doc path still lands here.
 */

import Link from "@docusaurus/Link"
import { useLocation } from "@docusaurus/router"
import Translate, { translate } from "@docusaurus/Translate"
import Heading from "@theme/Heading"
import clsx from "clsx"
import type { ReactNode } from "react"

import styles from "./styles.module.css"

interface Destination {
	to: string
	label: string
	blurb: string
}

function destinations(): readonly Destination[] {
	return [
		{
			to: "/start",
			label: translate({ id: "notFound.destination.start.label", message: "Get started" }),
			blurb: translate({
				id: "notFound.destination.start.blurb",
				message: "Install Mailwoman and inspect a first parse.",
			}),
		},
		{
			to: "/pricing",
			label: translate({ id: "notFound.destination.pricing.label", message: "Pricing" }),
			blurb: translate({
				id: "notFound.destination.pricing.blurb",
				message: "Free under the AGPL, or a flat commercial license.",
			}),
		},
		{
			to: "/reference/http",
			label: translate({ id: "notFound.destination.reference.label", message: "Reference" }),
			blurb: translate({
				id: "notFound.destination.reference.blurb",
				message: "The CLI, the HTTP APIs and the runtime flags.",
			}),
		},
		{
			to: "pathname:///research",
			label: translate({ id: "notFound.destination.research.label", message: "Field notes" }),
			blurb: translate({
				id: "notFound.destination.research.blurb",
				message: "Iteration notes and design log entries.",
			}),
		},
	]
}

export default function NotFoundContent({ className }: { className?: string }): ReactNode {
	const { pathname } = useLocation()

	return (
		<main className={clsx("container margin-vert--xl", className)}>
			<div className="row">
				<div className="col col--8 col--offset-2">
					<Heading as="h1" className="hero__title">
						<Translate id="notFound.title">No page at this address</Translate>
					</Heading>

					<p className={styles.lede}>
						<Translate
							id="notFound.body"
							values={{
								path: <code className={styles.path}>{pathname}</code>,
							}}
						>
							{
								"Nothing is published at {path}. The page may have moved when the docs were reorganized, or the address may have a typo in it."
							}
						</Translate>
					</p>

					<p className={styles.lede}>
						<Translate
							id="notFound.searchHint"
							values={{
								shortcut: (
									<>
										<kbd>⌘</kbd> <kbd>K</kbd>
									</>
								),
							}}
						>
							{"Press {shortcut} to search the site, or start from one of these:"}
						</Translate>
					</p>

					<ul className={styles.doors}>
						{destinations().map((destination) => (
							<li key={destination.to}>
								<Link to={destination.to} className={styles.door}>
									<strong>{destination.label}</strong>
									<span>{destination.blurb}</span>
								</Link>
							</li>
						))}
					</ul>

					<p className={styles.report}>
						<Translate
							id="notFound.report"
							values={{
								issueLink: (
									<Link href="https://github.com/sister-software/mailwoman/issues/new">
										<Translate id="notFound.openIssue">open an issue</Translate>
									</Link>
								),
							}}
						>
							{
								"If a link on this site sent you here, that is ours to fix — {issueLink} and say which page you came from."
							}
						</Translate>
					</p>
				</div>
			</div>
		</main>
	)
}
