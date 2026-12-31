// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `ResolvedPlace` — the "Resolved place" detail list (name, placetype, WOF id, coords, score).
 *   Presentational.
 */

import type { ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import { Fragment, type MouseEvent, type ReactNode } from "react"

import type { WOFLinkTarget } from "./MatchTable.tsx"

/**
 * One parent entry along a resolved WOF place's containment chain.
 */
export interface PlaceHierarchyStep {
	id: number
	name: string
	placetype: string
	depth: number
}

export interface ResolvedPlaceProps {
	place: ResolvedPlaceView
	/**
	 * Ancestors of `place` ordered from immediate parent upward.
	 */
	ancestors?: ReadonlyArray<PlaceHierarchyStep>
	/**
	 * Called on a plain primary click on a WOF id or ancestor link so the map queries that feature in place.
	 */
	onOpenTarget?: (target: WOFLinkTarget) => void
	/**
	 * Optional diagnostic strip rendered when retrieval falls back to a coarser tier.
	 */
	fallbackNote?: ReactNode
}

function wofPermalink(name: string, wofID: number): string {
	return `/?q=${encodeURIComponent(name)}&place=wof:${wofID}`
}

function isPlainPrimaryClick(event: MouseEvent<HTMLAnchorElement>): boolean {
	return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

export function ResolvedPlace({ place, ancestors, onOpenTarget, fallbackNote }: ResolvedPlaceProps): ReactNode {
	const openWOF = (
		event: MouseEvent<HTMLAnchorElement>,
		target: { id: number; name: string; placetype: string | null }
	) => {
		if (!onOpenTarget || !isPlainPrimaryClick(event)) return

		event.preventDefault()

		onOpenTarget({
			name: target.name,
			placetype: target.placetype,
			lngLat: null,
			wofID: target.id,
		})
	}

	return (
		<div className="mw-resolved">
			<h2>Resolved place</h2>
			<dl>
				<dt>name</dt>
				<dd>{place.name}</dd>
				<dt>placetype</dt>
				<dd>{place.placetype}</dd>
				{place.tier ? (
					// A street-tier answer isn't a gazetteer place: it has a precision instead of an id.
					<>
						<dt>precision</dt>
						<dd>
							{place.tier === "address_point"
								? "📍 exact address point (≤10 m)"
								: `≈ interpolated · ±${place.uncertaintyM ?? "?"} m`}
						</dd>
					</>
				) : place.id > 0 ? (
					<>
						<dt>WOF id</dt>
						<dd>
							<a
								className="mw-place-link"
								href={wofPermalink(place.name, place.id)}
								onClick={(event) => openWOF(event, place)}
							>
								{place.id}
							</a>
						</dd>
					</>
				) : null}
				{ancestors?.length ? (
					<>
						<dt>hierarchy</dt>
						<dd>
							<nav className="mw-hierarchy-trail" aria-label="Place hierarchy">
								{ancestors.map((ancestor, index) => (
									<Fragment key={ancestor.id}>
										{index > 0 ? (
											<span className="mw-hierarchy-trail__sep" aria-hidden="true">
												›
											</span>
										) : null}
										<a
											className="mw-place-link"
											href={wofPermalink(ancestor.name, ancestor.id)}
											title={ancestor.placetype}
											onClick={(event) => openWOF(event, ancestor)}
										>
											{ancestor.name}
										</a>
									</Fragment>
								))}
							</nav>
						</dd>
					</>
				) : null}
				<dt>coords</dt>
				<dd>
					{place.lat.toFixed(4)}, {place.lon.toFixed(4)}
				</dd>
				<dt>score</dt>
				<dd>{place.score == null ? "unscored" : place.score.toFixed(3)}</dd>
			</dl>
			{fallbackNote ?? null}
		</div>
	)
}
