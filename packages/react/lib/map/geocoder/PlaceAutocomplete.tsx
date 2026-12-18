// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The `usePlaceAutocomplete` hook owns the state and keyboard navigation.
 */

import type { ReactNode } from "react"

import { cx } from "#common/cx"
import { useMailwomanI18n } from "#i18n"
import type { Suggestion } from "#map/types"

/**
 * Props for {@link PlaceAutocomplete}.
 */
export interface PlaceAutocompleteProps {
	suggestions: Suggestion[]
	/**
	 * The index highlighted by the keyboard, or `-1` for none.
	 */
	activeIndex: number
	onPick: (suggestion: Suggestion) => void
	onHover?: (index: number) => void
	/**
	 * The listbox element id, passed from the hook so it matches the input's `aria-controls`.
	 */
	listboxID: string
	/**
	 * Pass `optionID` from the hook.
	 */
	optionID: (index: number) => string
	/**
	 * The label before the suggestions.
	 *
	 * @defaultValue `"Did you mean:"`
	 */
	caption?: string
}

/**
 * Renders the structured suggestion listbox when suggestions exist.
 * It renders no listbox otherwise.
 */
export function PlaceAutocomplete({
	suggestions,
	activeIndex,
	onPick,
	onHover,
	listboxID,
	optionID,
	caption,
}: PlaceAutocompleteProps): ReactNode {
	const { t } = useMailwomanI18n()

	if (!suggestions.length) return null

	const resolvedCaption = caption ?? t("geocoder.didYouMean")

	return (
		<div className="mw-demo-suggest" id={listboxID} role="listbox" aria-label={t("geocoder.suggestionsLabel")}>
			<span className="mw-demo-suggest__label">{resolvedCaption}</span>
			{suggestions.map((s, i) => (
				<button
					key={`${s.id ?? s.value}-${i}`}
					id={optionID(i)}
					type="button"
					role="option"
					aria-selected={i === activeIndex}
					className={cx("mw-chip", { "mw-chip--active": i === activeIndex })}
					onMouseEnter={() => onHover?.(i)}
					onClick={() => onPick(s)}
					title={s.subtitle ?? s.placetype ?? s.kind}
				>
					<span className="mw-demo-suggest__primary">{s.label ?? s.value}</span>
					{s.subtitle && !(s.label ?? s.value).includes(s.subtitle) ? (
						<span className="mw-demo-suggest__secondary"> · {s.subtitle}</span>
					) : null}
				</button>
			))}
		</div>
	)
}
