// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Registers the site's `custom-megaMenu` navbar item wrapper alongside Docusaurus's built-in types.
 *
 * `@sister.software/docusaurus-theme` imports `MegaMenuNavbarItem` by relative path from `ComponentTypes`.
 * A swizzled `MegaMenuNavbarItem` leaves the registry unchanged unless `ComponentTypes` is also replaced.
 */

import DefaultNavbarItem from "@theme/NavbarItem/DefaultNavbarItem"
import DocNavbarItem from "@theme/NavbarItem/DocNavbarItem"
import DocSidebarNavbarItem from "@theme/NavbarItem/DocSidebarNavbarItem"
import DocsVersionDropdownNavbarItem from "@theme/NavbarItem/DocsVersionDropdownNavbarItem"
import DocsVersionNavbarItem from "@theme/NavbarItem/DocsVersionNavbarItem"
import DropdownNavbarItem from "@theme/NavbarItem/DropdownNavbarItem"
import HtmlNavbarItem from "@theme/NavbarItem/HtmlNavbarItem"
import LocaleDropdownNavbarItem from "@theme/NavbarItem/LocaleDropdownNavbarItem"
import SearchNavbarItem from "@theme/NavbarItem/SearchNavbarItem"

import MegaMenuNavbarItem from "./MegaMenuNavbarItem.tsx"

const ComponentTypes = {
	default: DefaultNavbarItem,
	localeDropdown: LocaleDropdownNavbarItem,
	search: SearchNavbarItem,
	dropdown: DropdownNavbarItem,
	html: HtmlNavbarItem,
	doc: DocNavbarItem,
	docSidebar: DocSidebarNavbarItem,
	docsVersion: DocsVersionNavbarItem,
	docsVersionDropdown: DocsVersionDropdownNavbarItem,
	"custom-megaMenu": MegaMenuNavbarItem,
}

export default ComponentTypes
