// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ReactNode } from "react"

/**
 * Renders inline backtick-delimited segments as `<code>` elements inside prose strings.
 */
export function renderInlineCode(text: string): ReactNode {
	return text
		.split(/(`[^`]+`)/g)
		.map((part, index) =>
			part.startsWith("`") && part.endsWith("`") ? <code key={index}>{part.slice(1, -1)}</code> : part
		)
}
