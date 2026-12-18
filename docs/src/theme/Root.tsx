// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Root theme wrapper that propagates Docusaurus's active locale into `@mailwoman/react`.
 */

import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { MailwomanI18nProvider } from "@mailwoman/react/i18n"
import type { ReactNode } from "react"

export default function Root({ children }: { children: ReactNode }): ReactNode {
	const {
		i18n: { currentLocale },
	} = useDocusaurusContext()

	return <MailwomanI18nProvider locale={currentLocale}>{children}</MailwomanI18nProvider>
}
