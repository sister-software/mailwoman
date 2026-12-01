// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ComponentType } from "react"

export interface MegaMenuLink {
	label: string
	to?: string
	href?: string
	description?: string
}

export interface MegaMenuSection {
	label: string
	group?: string
	description?: string
	items: readonly MegaMenuLink[]
}

export interface MegaMenuFeatured {
	eyebrow?: string
	title: string
	body?: string
	to: string
	linkLabel?: string
	image?: string
}

export interface MegaMenuNavbarItemProps {
	label: string
	sections: readonly MegaMenuSection[]
	footer?: { label: string; to: string }
	featured?: MegaMenuFeatured
	activeBasePath?: string
	mobile?: boolean
	className?: string
}

declare module "@theme-original/NavbarItem/MegaMenuNavbarItem" {
	const MegaMenuNavbarItem: ComponentType<MegaMenuNavbarItemProps>

	export default MegaMenuNavbarItem
}
