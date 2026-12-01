// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Google Maps–style place overview rendered at the top of Earth's results pane.
 *
 *   Fetches Wikipedia/Wikidata context only while online (`useReachability`)
 *   and aborts immediately when the selected candidate changes or unmounts.
 *   Offline or unmatched places render no extra chrome so the offline geocoder output stands intact.
 */

import type { ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import { useReachability } from "@mailwoman/react/network/ReachabilityProvider"
import type { PlaceSummaryResponse } from "@mailwoman/resolver-wof-wasm/remote/place-info"
import type React from "react"
import { useEffect, useState } from "react"

import { PRODUCTION_CONFIG } from "#config"
import { fetchEarthPlaceSummary } from "#runtime/place/info"

import styles from "./place-summary.module.css"

export interface PlaceSummaryProps {
	place: ResolvedPlaceView | null
	lookupWikidataID: (place: ResolvedPlaceView) => Promise<string | null>
}

const COMPACT_NUMBER = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })
const INTEGER_NUMBER = new Intl.NumberFormat("en", { maximumFractionDigits: 0 })

/**
 * Skips rich encyclopedic lookups for street addresses, postcodes, and raw coordinates.
 */
const SUMMARY_SKIP_PLACETYPES = new Set([
	"address_point",
	"interpolated",
	"street",
	"postalcode",
	"postcode",
	"point",
	"coordinates",
	"plus_code",
	"h3",
	"geohash",
	"digipin",
])

function formatWebsiteHost(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./u, "")
	} catch {
		return url
	}
}

export const PlaceSummary: React.FC<PlaceSummaryProps> = ({ place, lookupWikidataID }) => {
	const reachable = useReachability()
	const [loaded, setLoaded] = useState<{ key: string; summary: PlaceSummaryResponse | null } | null>(null)
	const [imageFailed, setImageFailed] = useState(false)

	const placetype = place?.placetype?.toLowerCase() ?? ""
	const eligible = Boolean(place && reachable && !SUMMARY_SKIP_PLACETYPES.has(placetype))
	const placeKey = place ? `${place.id}:${place.name}:${place.lat}:${place.lon}` : ""

	useEffect(() => {
		if (!eligible || !place) return

		const controller = new AbortController()
		let active = true

		void (async () => {
			const qid = await lookupWikidataID(place).catch(() => null)

			if (!active || controller.signal.aborted) return

			const title = place.name && !place.name.startsWith("wof:") ? place.name : null

			if (!qid && !title) return

			const summary = await fetchEarthPlaceSummary(PRODUCTION_CONFIG.landmarkAPIURL, { qid, title }, controller.signal)

			if (active && !controller.signal.aborted) {
				setImageFailed(false)
				setLoaded({ key: placeKey, summary })
			}
		})()

		return () => {
			active = false
			controller.abort()
		}
	}, [eligible, place, placeKey, lookupWikidataID])

	const summary = loaded?.key === placeKey ? loaded.summary : null

	if (!summary) return null

	const { facts } = summary

	const hasFacts =
		facts.population != null || facts.areaKm2 != null || facts.elevationM != null || facts.website != null

	return (
		<section className={styles.card} aria-label={`About ${summary.title}`}>
			{summary.thumbnailURL && !imageFailed ? (
				<div className={styles.media}>
					<img
						className={styles.thumbnail}
						src={summary.thumbnailURL}
						alt={summary.title}
						loading="lazy"
						decoding="async"
						referrerPolicy="no-referrer"
						onError={() => setImageFailed(true)}
					/>
				</div>
			) : null}

			<div className={styles.header}>
				<h2 className={styles.title}>{summary.title}</h2>
				{summary.description || place?.placetype ? (
					<p className={styles.subtitle}>{summary.description ?? place?.placetype}</p>
				) : null}
			</div>

			{summary.extract ? <p className={styles.extract}>{summary.extract}</p> : null}

			{hasFacts ? (
				<ul className={styles.facts}>
					{facts.population != null ? (
						<li>
							<span className={styles.factLabel}>Population</span> {COMPACT_NUMBER.format(facts.population)}
						</li>
					) : null}
					{facts.areaKm2 != null ? (
						<li>
							<span className={styles.factLabel}>Area</span> {INTEGER_NUMBER.format(facts.areaKm2)} km²
						</li>
					) : null}
					{facts.elevationM != null ? (
						<li>
							<span className={styles.factLabel}>Elevation</span> {INTEGER_NUMBER.format(facts.elevationM)} m
						</li>
					) : null}
					{facts.website ? (
						<li>
							<a className={styles.link} href={facts.website} target="_blank" rel="noopener noreferrer">
								{formatWebsiteHost(facts.website)}
							</a>
						</li>
					) : null}
				</ul>
			) : null}

			<div className={styles.footer}>
				<span>{summary.attribution}</span>
				{summary.wikipediaURL ? (
					<a className={styles.link} href={summary.wikipediaURL} target="_blank" rel="noopener noreferrer">
						Wikipedia ↗
					</a>
				) : null}
			</div>
		</section>
	)
}
