// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `MatchTable` — what the data held for each parsed component.
 *   Presentational.
 */

import type { ComponentMatch } from "@mailwoman/core/pipeline/client-result"
import { isPresent } from "@mailwoman/core/values/objects"
import type { MouseEvent, ReactNode } from "react"

export interface WOFLinkTarget {
	name: string | null
	placetype: string | null
	lngLat: null
	wofID: number
}

export interface MatchTableProps {
	matches: ComponentMatch[]
	/**
	 * Intercepts primary clicks on WOF match links to query that feature.
	 *
	 * Modified and middle clicks follow the permanent link directly.
	 */
	onOpenTarget?: (target: WOFLinkTarget) => void
}

const WOF_ID_PATTERN = /^wof:(\d+)$/u

function parseWOFID(placeID: string | null): number | null {
	if (!placeID) return null

	const match = WOF_ID_PATTERN.exec(placeID)

	if (!match) return null

	const id = Number(match[1])

	return Number.isSafeInteger(id) && id > 0 ? id : null
}

function wofPermalink(name: string, wofID: number): string {
	return `/?q=${encodeURIComponent(name)}&place=wof:${wofID}`
}

function isPlainPrimaryClick(event: MouseEvent<HTMLAnchorElement>): boolean {
	return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

function describeMatch({ matched, name, placetype, placeID, note }: ComponentMatch): string {
	if (!matched) return note ? `no match: ${note}` : "no match"

	const found = [name, placetype ? `(${placetype})` : null, placeID].filter(isPresent).join(" ")

	return note ? `${found}: ${note}` : found
}

export function MatchTable({ matches, onOpenTarget }: MatchTableProps): ReactNode {
	return (
		<table className="mw-components">
			<thead>
				<tr>
					<th>tag</th>
					<th>value</th>
					<th>matched</th>
				</tr>
			</thead>
			<tbody>
				{matches.map((match, i) => {
					const wofID = match.matched ? parseWOFID(match.placeID) : null
					const text = describeMatch(match)

					if (wofID !== null) {
						const queryName = match.name ?? match.value

						return (
							<tr key={i}>
								<td>{match.tag}</td>
								<td>{match.value}</td>
								<td>
									<a
										className="mw-place-link"
										href={wofPermalink(queryName, wofID)}
										onClick={(event) => {
											if (!onOpenTarget || !isPlainPrimaryClick(event)) return

											event.preventDefault()

											onOpenTarget({
												name: queryName,
												placetype: match.placetype,
												lngLat: null,
												wofID,
											})
										}}
									>
										{text}
									</a>
								</td>
							</tr>
						)
					}

					return (
						<tr key={i}>
							<td>{match.tag}</td>
							<td>{match.value}</td>
							<td>{text}</td>
						</tr>
					)
				})}
			</tbody>
		</table>
	)
}
