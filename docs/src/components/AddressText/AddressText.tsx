// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ComponentProps, ReactNode } from "react"

import styles from "./AddressText.module.css"

export interface SemanticAddressProps {
	country?: string
	locality?: string
	region?: string
}

function semanticDataAttributes({ country, locality, region }: SemanticAddressProps): Record<string, string> {
	const attrs: Record<string, string> = {}

	if (country) {
		attrs["data-mw-country"] = country
	}

	if (locality) {
		attrs["data-mw-locality"] = locality
	}

	if (region) {
		attrs["data-mw-region"] = region
	}

	return attrs
}

/**
 * Editorial inline address example in prose.
 */
export function Address({
	country,
	locality,
	region,
	className,
	...props
}: ComponentProps<"span"> & SemanticAddressProps): ReactNode {
	return (
		<span
			dir="auto"
			className={className ? `${styles.address} ${className}` : styles.address}
			{...semanticDataAttributes({ country, locality, region })}
			{...props}
		/>
	)
}

/**
 * Raw geocoder or parser input query rendered in editorial prose without code-pill chrome.
 */
export function Query({
	country,
	locality,
	region,
	className,
	...props
}: ComponentProps<"kbd"> & SemanticAddressProps): ReactNode {
	return (
		<kbd
			dir="auto"
			className={className ? `${styles.query} ${className}` : styles.query}
			{...semanticDataAttributes({ country, locality, region })}
			{...props}
		/>
	)
}

/**
 * Geocoder or parser output rendered in editorial prose with tabular numerals.
 */
export function Result({
	country,
	locality,
	region,
	className,
	...props
}: ComponentProps<"samp"> & SemanticAddressProps): ReactNode {
	return (
		<samp
			dir="auto"
			className={className ? `${styles.result} ${className}` : styles.result}
			{...semanticDataAttributes({ country, locality, region })}
			{...props}
		/>
	)
}
