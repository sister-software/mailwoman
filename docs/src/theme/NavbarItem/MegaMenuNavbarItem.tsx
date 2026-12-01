// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Wraps the shared theme's mega menu for the mobile drawer.
 *
 * Omits redundant single-section headings and footer links that already appear in the section list.
 * Desktop rendering delegates unchanged to `@theme-original/NavbarItem/MegaMenuNavbarItem`.
 */

import Link from "@docusaurus/Link"
import OriginalMegaMenuNavbarItem from "@theme-original/NavbarItem/MegaMenuNavbarItem"
import clsx from "clsx"
import { useState, type ReactNode } from "react"

import type { MegaMenuLink, MegaMenuNavbarItemProps } from "./mega-menu.d.ts"

const linkProps = (link: MegaMenuLink) => (link.href ? { href: link.href } : { to: link.to ?? "#" })

const normalizeTarget = (target: string) => target.replace(/\/+$/, "") || "/"

function MobileMegaMenu({ label, sections, footer, className }: MegaMenuNavbarItemProps): ReactNode {
	const [open, setOpen] = useState(false)

	const existingTargets = new Set(
		sections
			.flatMap((section) =>
				section.items.map((item) => item.to ?? item.href).filter((target): target is string => target != null)
			)
			.map(normalizeTarget)
	)

	const distinctFooter = footer && !existingTargets.has(normalizeTarget(footer.to)) ? footer : undefined
	const singleSection = sections.length === 1 ? sections[0] : undefined

	return (
		<li className={clsx("menu__list-item", !open && "menu__list-item--collapsed", className)}>
			<button
				type="button"
				className="menu__link menu__link--sublist menu__link--sublist-caret ss-megamenu-mobile-toggle"
				aria-expanded={open}
				onClick={() => setOpen((value) => !value)}
			>
				{label}
			</button>
			{open ? (
				<ul className="menu__list">
					{singleSection
						? singleSection.items.map((item) => (
								<li key={item.to ?? item.href ?? item.label} className="menu__list-item">
									<Link className="menu__link" {...linkProps(item)}>
										{item.label}
									</Link>
								</li>
							))
						: sections.map((section) => {
								const repeatsParent = section.label.trim().toLowerCase() === label.trim().toLowerCase()

								return (
									<li key={section.label} className="menu__list-item">
										{repeatsParent ? null : <span className="ss-megamenu-mobile-heading">{section.label}</span>}
										<ul className="menu__list">
											{section.items.map((item) => (
												<li key={item.to ?? item.href ?? item.label} className="menu__list-item">
													<Link className="menu__link" {...linkProps(item)}>
														{item.label}
													</Link>
												</li>
											))}
										</ul>
									</li>
								)
							})}
					{distinctFooter ? (
						<li className="menu__list-item">
							<Link className="menu__link" to={distinctFooter.to}>
								{distinctFooter.label}
							</Link>
						</li>
					) : null}
				</ul>
			) : null}
		</li>
	)
}

export default function MegaMenuNavbarItem(props: MegaMenuNavbarItemProps): ReactNode {
	if (props.mobile) return <MobileMegaMenu {...props} />

	return <OriginalMegaMenuNavbarItem {...props} />
}
