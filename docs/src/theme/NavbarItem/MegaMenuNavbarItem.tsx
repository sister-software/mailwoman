// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Localized mega menu for the desktop category bar and mobile navigation drawer.
 *
 * Desktop menus open in a native modal `<dialog>` with horizontal tabs.
 * The modal locks page scrolling, traps focus, and aligns its backdrop under the sticky navbar.
 */

import Link from "@docusaurus/Link"
import { useLocation } from "@docusaurus/router"
import { translate } from "@docusaurus/Translate"
import useBaseUrl from "@docusaurus/useBaseUrl"
import clsx from "clsx"
import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
	type KeyboardEvent,
	type MouseEvent,
	type ReactNode,
} from "react"

import { groupMegaMenuTabs, slugKey } from "./mega-menu-tabs.ts"
import type { MegaMenuLink, MegaMenuNavbarItemProps, MegaMenuSection } from "./mega-menu.d.ts"

const OPEN_EVENT = "ss-megamenu-open"
const DESKTOP_MIN_WIDTH = 997

/**
 * Minimum link count in an unfeatured section before widening from two columns to three on wide screens.
 */
const THREE_COLUMN_ITEM_THRESHOLD = 6

const linkProps = (link: MegaMenuLink) => (link.href ? { href: link.href } : { to: link.to ?? "#" })

const normalizeTarget = (target: string) => target.replace(/\/+$/, "") || "/"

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

function useMenuActive(sections: readonly MegaMenuSection[], activeBasePath?: string): boolean {
	const { pathname } = useLocation()
	const base = useBaseUrl(activeBasePath ?? "/__none__")
	const strip = (path: string) => path.replace(/\/$/, "")

	if (activeBasePath && pathname.startsWith(strip(base))) return true

	return sections.some((section) =>
		section.items.some((item) => item.to && strip(pathname).startsWith(strip(item.to)) && item.to !== "/")
	)
}

function measureNavbarBottom(anchor: HTMLElement | null): number {
	const navbar = anchor?.closest<HTMLElement>(".navbar")

	return Math.max(0, Math.round(navbar?.getBoundingClientRect().bottom ?? 0))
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

function DesktopMegaMenu({
	label,
	sections,
	footer,
	featured,
	activeBasePath,
	className,
}: MegaMenuNavbarItemProps): ReactNode {
	// The menu stores the pathname where it opened so route changes close it automatically.
	const [openOn, setOpenOn] = useState<string | null>(null)
	const [current, setCurrent] = useState(0)
	const [topOffset, setTopOffset] = useState<number | null>(null)
	const id = useId()
	const rootRef = useRef<HTMLDivElement>(null)
	const triggerRef = useRef<HTMLButtonElement>(null)
	const dialogRef = useRef<HTMLDialogElement>(null)
	const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
	const restoreFocusRef = useRef(false)
	const { pathname } = useLocation()
	const active = useMenuActive(sections, activeBasePath)
	const featuredImage = useBaseUrl(featured?.image ?? "")
	const tabs = useMemo(() => groupMegaMenuTabs(sections), [sections])

	const open = openOn === pathname
	const activeIndex = current < tabs.length ? current : 0
	const activeTab = tabs[activeIndex] ?? tabs[0]

	const closeLabel = translate({ id: "theme.megaMenu.close", message: "Close {label} menu" }, { label })

	const close = useCallback((restoreFocus = false) => {
		restoreFocusRef.current = restoreFocus
		const dialog = dialogRef.current

		if (dialog?.open) {
			dialog.close()
		}

		setOpenOn(null)
	}, [])

	useEffect(() => {
		const onOther = (event: Event) => {
			if ((event as CustomEvent<string>).detail !== id) {
				close(false)
			}
		}

		globalThis.addEventListener(OPEN_EVENT, onOther)

		return () => globalThis.removeEventListener(OPEN_EVENT, onOther)
	}, [id, close])

	useEffect(() => {
		if (!open) return

		const dialog = dialogRef.current

		if (!dialog) return

		const top = measureNavbarBottom(rootRef.current)
		setTopOffset(top)
		document.documentElement.style.setProperty("--mw-megamenu-top", `${top}px`)

		const scrollbarWidth = Math.max(0, globalThis.innerWidth - document.documentElement.clientWidth)
		document.documentElement.style.setProperty("--mw-scroll-lock-gutter", `${scrollbarWidth}px`)

		if (!dialog.open) {
			dialog.showModal()
		}

		const onResize = () => {
			if (globalThis.innerWidth < DESKTOP_MIN_WIDTH) {
				close(false)

				return
			}

			const updatedTop = measureNavbarBottom(rootRef.current)
			setTopOffset(updatedTop)
			document.documentElement.style.setProperty("--mw-megamenu-top", `${updatedTop}px`)
		}

		globalThis.addEventListener("resize", onResize)

		return () => {
			globalThis.removeEventListener("resize", onResize)

			if (dialog.open) {
				dialog.close()
			}

			if (!document.querySelector("dialog.mw-megamenu-dialog[open]")) {
				document.documentElement.style.removeProperty("--mw-megamenu-top")
				document.documentElement.style.removeProperty("--mw-scroll-lock-gutter")
			}
		}
	}, [open, close])

	const toggle = () => {
		if (open) {
			close(false)

			return
		}

		globalThis.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: id }))
		setTopOffset(measureNavbarBottom(rootRef.current))
		setOpenOn(pathname)
	}

	const handleDialogCancel = () => {
		restoreFocusRef.current = true
	}

	const handleDialogClose = () => {
		setOpenOn(null)

		if (restoreFocusRef.current) {
			restoreFocusRef.current = false
			triggerRef.current?.focus()
		}
	}

	const handleDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
		const dialog = dialogRef.current

		if (!dialog || event.target !== dialog) return

		const { clientX, clientY } = event
		close(false)

		if (clientX > 0 || clientY > 0) {
			const hit = document.elementFromPoint(clientX, clientY)
			const navbarControl = hit?.closest<HTMLElement>(".navbar a, .navbar button")

			if (navbarControl && navbarControl !== triggerRef.current) {
				navbarControl.click()
			}
		}
	}

	const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		const isRTL = document.documentElement.dir === "rtl"
		const nextKey = isRTL ? "ArrowLeft" : "ArrowRight"
		const prevKey = isRTL ? "ArrowRight" : "ArrowLeft"
		let targetIndex: number | null = null

		if (event.key === nextKey) {
			targetIndex = (index + 1) % tabs.length
		} else if (event.key === prevKey) {
			targetIndex = (index - 1 + tabs.length) % tabs.length
		} else if (event.key === "Home") {
			targetIndex = 0
		} else if (event.key === "End") {
			targetIndex = tabs.length - 1
		}

		if (targetIndex == null) return

		event.preventDefault()
		setCurrent(targetIndex)
		tabRefs.current[targetIndex]?.focus()
	}

	const dialogStyle = topOffset != null ? ({ "--mw-megamenu-top": `${topOffset}px` } as CSSProperties) : undefined

	const hasTabs = tabs.length > 1
	const activeTabID = activeTab ? `${id}-tab-${activeTab.key}` : undefined
	const panelID = `${id}-panel`
	const isGroupedTab = (activeTab?.sections.length ?? 0) > 1
	const singleSection = activeTab?.sections.length === 1 ? activeTab.sections[0] : undefined
	const denseLinks = !featured && (singleSection?.items.length ?? 0) >= THREE_COLUMN_ITEM_THRESHOLD

	return (
		<div ref={rootRef} className={clsx("ss-megamenu", open && "ss-megamenu--open", className)}>
			<button
				ref={triggerRef}
				type="button"
				className={clsx("navbar__item navbar__link ss-megamenu-tab", active && "navbar__link--active")}
				aria-expanded={open}
				aria-haspopup="dialog"
				aria-controls={open ? id : undefined}
				onClick={toggle}
			>
				{label}
			</button>

			{open ? (
				<dialog
					ref={dialogRef}
					id={id}
					className={clsx("mw-megamenu-dialog", className)}
					style={dialogStyle}
					aria-label={label}
					onCancel={handleDialogCancel}
					onClose={handleDialogClose}
					onClick={handleDialogClick}
				>
					<div className={clsx("mw-megamenu-surface", featured && "mw-megamenu-surface--featured")}>
						<div className="mw-megamenu-main">
							<div className="mw-megamenu-header">
								{hasTabs ? (
									<div className="mw-megamenu-tabs" role="tablist" aria-label={`${label} sections`}>
										{tabs.map((tab, index) => {
											const selected = index === activeIndex

											return (
												<button
													key={tab.key}
													ref={(element) => {
														tabRefs.current[index] = element
													}}
													id={`${id}-tab-${tab.key}`}
													type="button"
													role="tab"
													className={clsx("mw-megamenu-tab", selected && "mw-megamenu-tab--active")}
													aria-selected={selected}
													aria-controls={panelID}
													tabIndex={selected ? 0 : -1}
													onClick={() => setCurrent(index)}
													onKeyDown={(event) => handleTabKeyDown(event, index)}
												>
													{tab.label}
												</button>
											)
										})}
									</div>
								) : activeTab ? (
									<h2 className="mw-megamenu-single-title">{activeTab.label}</h2>
								) : null}

								<div className="mw-megamenu-header-actions">
									{footer ? (
										<Link className="mw-megamenu-footer-link" to={footer.to} onClick={() => close(false)}>
											{footer.label} <span aria-hidden="true">→</span>
										</Link>
									) : null}
									<button
										type="button"
										className="mw-megamenu-close"
										aria-label={closeLabel}
										onClick={() => close(true)}
									>
										<span aria-hidden="true">×</span>
									</button>
								</div>
							</div>

							{activeTab ? (
								<div
									id={panelID}
									role={hasTabs ? "tabpanel" : undefined}
									aria-labelledby={hasTabs ? activeTabID : undefined}
									className="mw-megamenu-body"
								>
									{activeTab.description ? <p className="mw-megamenu-description">{activeTab.description}</p> : null}

									{isGroupedTab ? (
										<div className="mw-megamenu-subsections">
											{activeTab.sections.map((section) => (
												<section key={section.label} className="mw-megamenu-subsection">
													<h3 className="mw-megamenu-subsection-title">{section.label}</h3>
													<ul className="mw-megamenu-subsection-list">
														{section.items.map((item) => (
															<li key={item.to ?? item.href ?? item.label}>
																<Link className="ss-megamenu-link" {...linkProps(item)} onClick={() => close(false)}>
																	{item.label}
																</Link>
																{item.description ? <p>{item.description}</p> : null}
															</li>
														))}
													</ul>
												</section>
											))}
										</div>
									) : singleSection ? (
										<ul className={clsx("mw-megamenu-links", denseLinks && "mw-megamenu-links--three-col")}>
											{singleSection.items.map((item) => (
												<li key={item.to ?? item.href ?? item.label} className="mw-megamenu-item">
													<Link
														className="ss-megamenu-link mw-megamenu-item-link"
														{...linkProps(item)}
														onClick={() => close(false)}
													>
														{item.label}
													</Link>
													{item.description ? <p className="mw-megamenu-item-desc">{item.description}</p> : null}
												</li>
											))}
										</ul>
									) : null}
								</div>
							) : null}
						</div>

						{featured ? (
							<aside className="ss-megamenu-featured mw-megamenu-featured">
								{featured.eyebrow ? <p className="ss-megamenu-eyebrow">{featured.eyebrow}</p> : null}
								<Link className="ss-megamenu-card" to={featured.to} onClick={() => close(false)}>
									{featured.image ? <img src={featuredImage} alt="" loading="lazy" /> : null}
									<strong>{featured.title}</strong>
									{featured.body ? <span>{featured.body}</span> : null}
									<span className="ss-megamenu-card-link">{featured.linkLabel ?? "Learn more"} →</span>
								</Link>
							</aside>
						) : null}
					</div>
				</dialog>
			) : null}
		</div>
	)
}

export default function MegaMenuNavbarItem(props: MegaMenuNavbarItemProps): ReactNode {
	const localized = translateMegaMenuProps(props)

	if (localized.mobile) return <MobileMegaMenu {...localized} />

	return <DesktopMegaMenu {...localized} />
}
