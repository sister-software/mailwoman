// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Adds a status notice above decision records and a localized English-fallback notice
 * (with `<div lang="en">` accessibility markup) on untranslated docs pages.
 */

import Link from "@docusaurus/Link"
import { useDoc } from "@docusaurus/plugin-content-docs/client"
import Translate, { translate } from "@docusaurus/Translate"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import Content from "@theme-original/DocItem/Content"
import type { Props } from "@theme/DocItem/Content"
import clsx from "clsx"
import type { ReactNode } from "react"

import styles from "./styles.module.css"

function getStatusCopy(status: string): { label: string; tagline?: string } | null {
	if (status === "active-decision") {
		return {
			label: translate({ id: "docRecord.status.activeDecision", message: "Active decision" }),
			tagline: translate({
				id: "docRecord.tagline.activeDecision",
				message: "An open design decision — current until a successor supersedes it.",
			}),
		}
	}

	if (status === "superseded") {
		return {
			label: translate({ id: "docRecord.status.superseded", message: "Superseded" }),
		}
	}

	return null
}

function DocRecordChrome(): ReactNode {
	const { frontMatter } = useDoc()
	// `DocFrontMatter` types only the Docusaurus-owned fields.
	// The record-class fields are site-specific pass-throughs, so they're read as `unknown` and narrowed.
	const status: unknown = (frontMatter as Record<string, unknown>).status

	if (typeof status !== "string") return null

	const copy = getStatusCopy(status)

	if (!copy) return null

	const supersededBy: unknown = (frontMatter as Record<string, unknown>)["superseded-by"]

	return (
		<aside className={clsx("alert", "alert--info", styles.recordChrome)} role="note">
			<strong>{copy.label}.</strong>
			{copy.tagline ? <> {copy.tagline}</> : null}
			{typeof supersededBy === "string" && supersededBy ? (
				<>
					{" "}
					<Translate id="docRecord.supersededBy" values={{ link: <Link to={supersededBy}>{supersededBy}</Link> }}>
						{"Superseded by {link}."}
					</Translate>
				</>
			) : null}
		</aside>
	)
}

export default function ContentWrapper(props: Props): ReactNode {
	const { metadata } = useDoc()

	const {
		i18n: { currentLocale, defaultLocale, localeConfigs },
	} = useDocusaurusContext()

	const isEnglishFallback =
		currentLocale !== defaultLocale && !metadata.source.startsWith(`@site/i18n/${currentLocale}/`)

	const localeLabel = localeConfigs[currentLocale]?.label ?? currentLocale

	return (
		<>
			<DocRecordChrome />
			{isEnglishFallback ? (
				<aside className={clsx("alert", "alert--info", styles.recordChrome)} role="note">
					<Translate id="i18n.fallbackNotice" values={{ language: localeLabel }}>
						{"This page is not yet translated into {language}. Showing the English original."}
					</Translate>
				</aside>
			) : null}
			{isEnglishFallback ? (
				<div lang="en">
					<Content {...props} />
				</div>
			) : (
				<Content {...props} />
			)}
		</>
	)
}
