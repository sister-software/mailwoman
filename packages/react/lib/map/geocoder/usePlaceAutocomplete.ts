// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type KeyboardEvent, useCallback, useEffect, useState } from "react"

import { useDebouncedValue } from "#common/useDebouncedValue"
import type { AutocompleteRequestOptions, MapBias, Suggestion } from "#map/types"

/**
 * Options for {@linkcode usePlaceAutocomplete}.
 */
export interface UsePlaceAutocompleteOptions {
	/**
	 * The controlled input text, dispatched in full to `autocomplete`.
	 */
	text: string

	/**
	 * Sets the input text when a suggestion is picked.
	 */
	setText: (text: string) => void

	/**
	 * Fetches suggestions for a query, receiving viewport bias and an `AbortSignal`.
	 * Without it the hook never suggests anything.
	 */
	autocomplete?: (query: string, options?: AutocompleteRequestOptions) => Promise<Suggestion[]>

	/**
	 * Optional callback reading the current map viewport center and zoom for proximity biasing.
	 */
	getBias?: () => MapBias | null

	/**
	 * Optional callback fired with the full structured {@link Suggestion} when the user picks an option.
	 */
	onSelectSuggestion?: (suggestion: Suggestion) => void

	/**
	 * Minimum trimmed character length before requesting suggestions.
	 *
	 * @defaultValue `1`
	 */
	minChars?: number

	/**
	 * Debounce window in milliseconds before dispatching a request.
	 *
	 * @defaultValue `180`
	 */
	debounceMs?: number
}

/**
 * The combobox ARIA props to spread onto the input.
 */
export interface AutocompleteInputProps {
	role: "combobox"
	"aria-expanded": boolean
	"aria-controls": string
	"aria-autocomplete": "list"
	"aria-activedescendant": string | undefined
	autoComplete: "off"
}

/**
 * The state and handlers that {@linkcode usePlaceAutocomplete} returns.
 */
export interface UsePlaceAutocomplete {
	/**
	 * The current suggestions, empty when none match or the visitor dismissed the list.
	 */
	suggestions: Suggestion[]

	/**
	 * The index highlighted by the keyboard, or `-1` for none.
	 */
	activeIndex: number

	/**
	 * Sets the highlighted index, such as when the pointer enters an option.
	 */
	setActiveIndex: (index: number) => void

	/**
	 * Handles input keys: arrows move the highlight, Enter picks instead of submitting and Escape dismisses.
	 */
	onInputKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void

	/**
	 * Applies the picked suggestion, closes the list, and notifies `onSelectSuggestion`.
	 */
	pick: (suggestion: Suggestion) => void

	/**
	 * Closes the list without picking until the query changes.
	 */
	dismiss: () => void

	/**
	 * The combobox ARIA props to spread onto the input.
	 */
	inputProps: AutocompleteInputProps

	/**
	 * The listbox element ID.
	 * It matches `inputProps["aria-controls"]`.
	 */
	listboxID: string

	optionID: (index: number) => string
}

const LISTBOX_ID = "mw-demo-suggest-list"

const NO_SUGGESTIONS: Suggestion[] = []
const optionID = (index: number) => `mw-demo-suggest-${index}`

/**
 * Fetches debounced, abort-cancelled suggestions for the full input string as the user types,
 * including digit-leading addresses and postcodes, forwarding viewport `near` and `zoom`.
 */
export function usePlaceAutocomplete({
	text,
	setText,
	autocomplete,
	getBias,
	onSelectSuggestion,
	minChars = 1,
	debounceMs = 180,
}: UsePlaceAutocompleteOptions): UsePlaceAutocomplete {
	const [fetched, setFetched] = useState<{ query: string; suggestions: Suggestion[] } | null>(null)

	const [dismissed, setDismissed] = useState<string | null>(null)
	const [activeIndex, setActiveIndex] = useState(-1)

	const query = text.trim()
	const debouncedQuery = useDebouncedValue(query, debounceMs)

	const eligible = Boolean(autocomplete) && debouncedQuery.length >= minChars

	const suggestions =
		eligible && fetched?.query === debouncedQuery && dismissed !== debouncedQuery ? fetched.suggestions : NO_SUGGESTIONS

	useEffect(() => {
		if (!autocomplete || debouncedQuery.length < minChars) return

		if (dismissed === debouncedQuery) return

		const controller = new AbortController()
		const bias = getBias?.() ?? null

		const requestOptions: AutocompleteRequestOptions = {
			signal: controller.signal,
			...(bias ? { near: { lat: bias.center[1], lon: bias.center[0] }, zoom: bias.zoom } : {}),
		}

		void (async () => {
			try {
				const next = await autocomplete(debouncedQuery, requestOptions)

				if (controller.signal.aborted) return
				setFetched({ query: debouncedQuery, suggestions: next })
				setActiveIndex(-1)
			} catch {
				if (controller.signal.aborted) return
				setFetched({ query: debouncedQuery, suggestions: [] })
				setActiveIndex(-1)
			}
		})()

		return () => {
			controller.abort()
		}
	}, [debouncedQuery, autocomplete, getBias, minChars, dismissed])

	const pick = useCallback(
		(suggestion: Suggestion) => {
			const nextText = suggestion.label ?? suggestion.value

			setText(nextText)
			setDismissed(nextText.trim())
			setFetched(null)
			setActiveIndex(-1)
			onSelectSuggestion?.(suggestion)
		},
		[setText, onSelectSuggestion]
	)

	const dismiss = useCallback(() => {
		setDismissed(debouncedQuery)
		setActiveIndex(-1)
	}, [debouncedQuery])

	const onInputKeyDown = useCallback(
		(event: KeyboardEvent<HTMLInputElement>) => {
			if (!suggestions.length) return

			switch (event.key) {
				case "ArrowDown":
					event.preventDefault()
					setActiveIndex((i) => Math.min(i + 1, suggestions.length - 1))
					break
				case "ArrowUp":
					event.preventDefault()
					setActiveIndex((i) => Math.max(i - 1, 0))
					break
				case "Enter":
					if (activeIndex >= 0 && activeIndex < suggestions.length) {
						event.preventDefault()
						pick(suggestions[activeIndex]!)
					}

					break
				case "Escape":
					event.preventDefault()
					dismiss()
					break
			}
		},
		[suggestions, activeIndex, pick, dismiss]
	)

	return {
		suggestions,
		activeIndex,
		setActiveIndex,
		onInputKeyDown,
		pick,
		dismiss,
		inputProps: {
			role: "combobox",
			"aria-expanded": suggestions.length > 0,
			"aria-controls": LISTBOX_ID,
			"aria-autocomplete": "list",
			"aria-activedescendant": activeIndex >= 0 ? optionID(activeIndex) : undefined,
			autoComplete: "off",
		},
		listboxID: LISTBOX_ID,
		optionID,
	}
}
