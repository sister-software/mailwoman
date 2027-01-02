// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createRecognizer } from "@mailwoman/recognizer"

import { postal } from "#recognizer/postal.generated"

let cachedPostalRecognizer: ReturnType<typeof createRecognizer> | null = null

/**
 * Returns the lazily initialized shared recognizer configured with the `postal` family only.
 */
export function getPostalRecognizer(): ReturnType<typeof createRecognizer> {
	cachedPostalRecognizer ??= createRecognizer([postal])

	return cachedPostalRecognizer
}
