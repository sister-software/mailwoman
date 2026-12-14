// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The card a map click opens: what the click landed on, its coordinate, and the two
 *   things to do with it, search it through the geocoder or copy the coordinate.
 *
 *   A feature with a name is titled by that name, and bare ground by its coordinate.
 */

import { coordinatePairText } from "@mailwoman/spatial/point/text"
import type { ReactNode } from "react"

import { cx } from "#common/cx"
import type { MapPick } from "#map/pick/useMapPick"

import { CopyButton } from "../../common/CopyButton.tsx"
import { SheetClose } from "../chrome/MapSheet.tsx"

export interface MapPlaceCardProps {
	pick: MapPick
	/**
	 * Search the card's subject: the feature's formatted name, or the coordinate for bare ground.
	 */
	onSearch: (query: string, pick: MapPick) => void
	onClose: () => void
	className?: string
}

/**
 * Format a clicked map feature into the display text placed in the search field.
 */
export function formatFeatureToName(pick: Pick<MapPick, "name" | "lngLat">): string {
	const [lon, lat] = pick.lngLat

	return pick.name ?? coordinatePairText(lat, lon)
}

/**
 * The query the card searches: a name when the click had one, else the coordinate pair.
 */
export function pickQuery(pick: MapPick): string {
	return formatFeatureToName(pick)
}

export function MapPlaceCard({ pick, onSearch, onClose, className }: MapPlaceCardProps): ReactNode {
	const [lon, lat] = pick.lngLat
	const coordinates = coordinatePairText(lat, lon)
	const title = pick.name ?? coordinates

	return (
		<aside className={cx("mw-map-card", className)} aria-label="Clicked place">
			<div className="mw-map-card__body">
				<h2 className="mw-map-card__title">{title}</h2>
				<p className="mw-map-card__line">
					{pick.placetype ? <span className="mw-map-card__kind">{pick.placetype}</span> : null}
					{pick.name ? <code className="mw-map-card__coords">{coordinates}</code> : null}
				</p>
				{pick.details?.length ? (
					<dl className="mw-map-card__details" aria-label="Feature details">
						{pick.details.map((detail) => (
							<div key={`${detail.label}:${detail.value}`} className="mw-map-card__detail">
								<dt className="mw-map-card__detail-label">{detail.label}</dt>
								<dd className="mw-map-card__detail-value">{detail.value}</dd>
							</div>
						))}
					</dl>
				) : null}
			</div>

			<div className="mw-map-card__actions">
				<button type="button" className="mw-map-chip" onClick={() => onSearch(pickQuery(pick), pick)}>
					Search
				</button>
				<CopyButton value={coordinates} label="Copy coordinates" copiedLabel="Copied" className="mw-map-chip" />
			</div>

			<SheetClose label="Close the place card" onClose={onClose} />
		</aside>
	)
}
