// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Wraps the shared theme's mega menu with Docusaurus i18n translation and mobile drawer layout.
 *
 * Omits redundant single-section headings and footer links that already appear in the section list.
 * Desktop rendering delegates translated props to `@theme-original/NavbarItem/MegaMenuNavbarItem`.
 */

import Link from "@docusaurus/Link"
import { translate } from "@docusaurus/Translate"
import OriginalMegaMenuNavbarItem from "@theme-original/NavbarItem/MegaMenuNavbarItem"
import clsx from "clsx"
import { useState, type ReactNode } from "react"

import type { MegaMenuLink, MegaMenuNavbarItemProps } from "./mega-menu.d.ts"

const linkProps = (link: MegaMenuLink) => (link.href ? { href: link.href } : { to: link.to ?? "#" })

const normalizeTarget = (target: string) => target.replace(/\/+$/, "") || "/"

function slugKey(value: string): string {
	return value
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-|-$/g, "")
}

function translateMegaMenuProps(props: MegaMenuNavbarItemProps): MegaMenuNavbarItemProps {
	const menuKey = slugKey(props.label)

	return {
		...props,
		label: translate({ id: `theme.megaMenu.${menuKey}.label`, message: props.label }),
		sections: props.sections.map((section) => {
			const sectionKey = slugKey(section.label)

			return {
				...section,
				label: translate({ id: `theme.megaMenu.${menuKey}.section.${sectionKey}.label`, message: section.label }),
				...(section.group
					? {
							group: translate({
								id: `theme.megaMenu.${menuKey}.group.${slugKey(section.group)}.label`,
								message: section.group,
							}),
						}
					: {}),
				...(section.description
					? {
							description: translate({
								id: `theme.megaMenu.${menuKey}.section.${sectionKey}.description`,
								message: section.description,
							}),
						}
					: {}),
				items: section.items.map((item) => {
					const itemKey = slugKey(item.label)

					return {
						...item,
						label: translate({ id: `theme.megaMenu.${menuKey}.item.${itemKey}.label`, message: item.label }),
						...(item.description
							? {
									description: translate({
										id: `theme.megaMenu.${menuKey}.item.${itemKey}.description`,
										message: item.description,
									}),
								}
							: {}),
					}
				}),
			}
		}),
		...(props.footer
			? {
					footer: {
						...props.footer,
						label: translate({ id: `theme.megaMenu.${menuKey}.footer.label`, message: props.footer.label }),
					},
				}
			: {}),
		...(props.featured
			? {
					featured: {
						...props.featured,
						...(props.featured.eyebrow
							? {
									eyebrow: translate({
										id: `theme.megaMenu.${menuKey}.featured.eyebrow`,
										message: props.featured.eyebrow,
									}),
								}
							: {}),
						title: translate({ id: `theme.megaMenu.${menuKey}.featured.title`, message: props.featured.title }),
						...(props.featured.body
							? {
									body: translate({
										id: `theme.megaMenu.${menuKey}.featured.body`,
										message: props.featured.body,
									}),
								}
							: {}),
						...(props.featured.linkLabel
							? {
									linkLabel: translate({
										id: `theme.megaMenu.${menuKey}.featured.linkLabel`,
										message: props.featured.linkLabel,
									}),
								}
							: {}),
					},
				}
			: {}),
	}
}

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
	const localized = translateMegaMenuProps(props)

	if (localized.mobile) return <MobileMegaMenu {...localized} />

	return <OriginalMegaMenuNavbarItem {...localized} />
}
