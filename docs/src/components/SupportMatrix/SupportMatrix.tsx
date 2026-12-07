// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { SUPPORT_DEPTHS, SUPPORT_PROMISES, type SupportDepth } from "@mailwoman/codex/support"
import React from "react"

const DEPTH_LABELS: Record<SupportDepth, string> = {
	"address-point": "Address point",
	street: "Street",
	postcode: "Postcode",
	locality: "City or town",
	region: "Region",
	country: "Country",
}

const regions = new Intl.DisplayNames(["en"], { type: "region" })
const locales = new Intl.DisplayNames(["en"], { type: "language" })
const scripts = new Intl.DisplayNames(["en"], { type: "script" })
const list = new Intl.ListFormat("en")

export default function SupportMatrix(): React.ReactElement {
	return (
		<>
			{SUPPORT_DEPTHS.map((depth) => {
				const inputs = new Map<string, string[]>()

				for (const row of SUPPORT_PROMISES.filter((entry) => entry.depth === depth)) {
					const [language, script] = row.input.split("-")
					const label = language && script ? `${locales.of(language)} in ${scripts.of(script)} script` : row.input
					const otherScripts = row.embeddedNameScripts.map((id) => scripts.of(id) ?? id)
					const key = `${label} (${row.input})${otherScripts.length ? `, including names in ${list.format(otherScripts)}` : ""}`
					const countries = inputs.get(key) ?? []
					countries.push(`${regions.of(row.country) ?? row.country} (${row.country})`)
					inputs.set(key, countries)
				}

				if (!inputs.size) return null

				return (
					<section key={depth}>
						<h2>{DEPTH_LABELS[depth]}</h2>
						<ul>
							{Array.from(inputs)
								.toSorted(([a], [b]) => a.localeCompare(b))
								.map(([input, countries]) => (
									<li key={input}>
										<strong>{input}</strong>: {list.format(countries.toSorted((a, b) => a.localeCompare(b)))}.
									</li>
								))}
						</ul>
					</section>
				)
			})}
			{SUPPORT_PROMISES.every((row) => row.embeddedNameScripts.length === 0) && (
				<p>None of these entries covers names written in an additional script.</p>
			)}
		</>
	)
}
