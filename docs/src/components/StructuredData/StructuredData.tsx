// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Head from "@docusaurus/Head"
import type { ReactNode } from "react"

import { serializeJSONLD } from "../../shared/seo.ts"

export interface StructuredDataProps {
	readonly data: Record<string, unknown>
}

/**
 * Emits a Schema.org JSON-LD script element into the document `<head>`.
 */
export function StructuredData({ data }: StructuredDataProps): ReactNode {
	return (
		<Head>
			<script type="application/ld+json">{serializeJSONLD(data)}</script>
		</Head>
	)
}
