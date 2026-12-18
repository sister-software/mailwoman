// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Wraps the classic Layout to display the dismissible client-side locale suggestion banner
 * when a translated equivalent of the current page exists.
 */

import OriginalLayout from "@theme-original/Layout"
import type { Props } from "@theme/Layout"
import type { ReactNode } from "react"

import { LocaleSuggestionBanner } from "../../components/LocaleSuggestionBanner/LocaleSuggestionBanner.tsx"

export default function LayoutWrapper(props: Props): ReactNode {
	return (
		<>
			<LocaleSuggestionBanner />
			<OriginalLayout {...props} />
		</>
	)
}
