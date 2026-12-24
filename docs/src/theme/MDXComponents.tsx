// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { Address, Query, Result } from "@site/src/components/AddressText/AddressText"
import { Countries, Country } from "@site/src/components/CountryCodes/CountryCodes"
import { Groupings } from "@site/src/components/Groupings/Groupings"
import InteractiveTable from "@site/src/components/InteractiveTable/InteractiveTable"
import MDXComponents from "@theme-original/MDXComponents"

/**
 * The default MDX components plus Mailwoman's country-code and semantic address helpers,
 * available on every documentation and marketing page without an import.
 *
 * Every markdown table renders through `InteractiveTable`, which adds sorting and a filter to a long table.
 */
export default {
	...MDXComponents,
	table: InteractiveTable,
	Country,
	Countries,
	Groupings,
	Address,
	Query,
	Result,
}
