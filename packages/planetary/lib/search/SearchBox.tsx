// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The search box is a combobox over the loaded artifact.
 *
 * It uses the shared autocomplete hook and listbox, so the keyboard interface (arrows, Enter, Escape)
 * and ARIA wiring match the Earth geocoder instead of creating a second copy.
 */

import { MapSearchBar } from "@mailwoman/react/map/chrome/MapSearchBar"
import { PlaceAutocomplete } from "@mailwoman/react/map/geocoder/PlaceAutocomplete"
import { usePlaceAutocomplete } from "@mailwoman/react/map/geocoder/usePlaceAutocomplete"
import type { Suggestion } from "@mailwoman/react/map/types"
import { useCallback, useRef, useState } from "react"

import type { PlanetarySearch, SearchHit } from "#search"

export interface SearchBoxProps {
	search: PlanetarySearch | null
	placeholder: string
	onSelect: (hit: SearchHit) => void
}

export function SearchBox({ search, placeholder, onSelect }: SearchBoxProps) {
	const [text, setText] = useState("")
	// The hook picks by suggestion value, a string.
	// The hits behind the last answer are kept here so a pick maps back to the selected feature.
	const lastHits = useRef<Map<string, SearchHit>>(new Map())

	const query = useCallback(
		async (value: string): Promise<Suggestion[]> => {
			if (!search) return []

			const hits = search.query(value)

			lastHits.current = new Map(hits.map((hit) => [hit.name, hit]))

			return hits.map((hit) => ({ value: hit.name, placetype: hit.featureType }))
		},
		[search]
	)

	const autocomplete = usePlaceAutocomplete({ text, setText, autocomplete: query, minChars: 2 })

	const pick = (suggestion: Suggestion) => {
		const hit = lastHits.current.get(suggestion.value)

		autocomplete.pick(suggestion)

		if (hit) {
			onSelect(hit)
		}
	}

	return (
		<div className="search-box">
			{/*
			 * `type="search"` brings its own clear button.
			 * A second cross beside it would duplicate that control.
			 */}
			<MapSearchBar label="Search named features" leading={<span aria-hidden="true">⌕</span>}>
				<input
					{...autocomplete.inputProps}
					type="search"
					value={text}
					placeholder={placeholder}
					aria-label="Search named features"
					disabled={!search}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && autocomplete.activeIndex < 0 && autocomplete.suggestions[0]) {
							event.preventDefault()
							pick(autocomplete.suggestions[0])

							return
						}

						autocomplete.onInputKeyDown(event)

						if (event.key === "Enter" && autocomplete.activeIndex >= 0) {
							const active = autocomplete.suggestions[autocomplete.activeIndex]

							const hit = active ? lastHits.current.get(active.value) : null

							if (hit) {
								onSelect(hit)
							}
						}
					}}
				/>
			</MapSearchBar>

			<PlaceAutocomplete
				suggestions={autocomplete.suggestions}
				activeIndex={autocomplete.activeIndex}
				onPick={pick}
				onHover={autocomplete.setActiveIndex}
				listboxID={autocomplete.listboxID}
				optionID={autocomplete.optionID}
				caption="Features:"
			/>
		</div>
	)
}
