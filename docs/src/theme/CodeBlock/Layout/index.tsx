// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Localized code block layout matching `@sister.software/docusaurus-theme`.
 *
 * Reads `theme.CodeBlock.*` translations so copy controls localize across all locales.
 */

import { useCodeBlockContext } from "@docusaurus/theme-common/internal"
import { translate } from "@docusaurus/Translate"
import Container from "@theme/CodeBlock/Container"
import Content from "@theme/CodeBlock/Content"
import clsx from "clsx"
import { useEffect, useRef, useState, type ReactNode } from "react"

const ShellLanguages = new Set(["bash", "sh", "shell", "zsh", "console"])

function CopyButton({ code }: { code: string }): ReactNode {
	const [state, setState] = useState<"idle" | "copied" | "failed">("idle")
	const timeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined)

	useEffect(() => () => clearTimeout(timeoutRef.current), [])

	const copy = async () => {
		clearTimeout(timeoutRef.current)

		let next: "copied" | "failed"

		try {
			await navigator.clipboard.writeText(code)
			next = "copied"
		} catch {
			next = "failed"
		}

		setState(next)
		timeoutRef.current = setTimeout(() => setState("idle"), 1600)
	}

	const copyLabel = translate({ id: "theme.CodeBlock.copy", message: "Copy" })
	const copiedLabel = translate({ id: "theme.CodeBlock.copied", message: "Copied" })
	const failedLabel = translate({ id: "theme.CodeBlock.copyFailed", message: "Copy failed" })
	const ariaLabel = translate({ id: "theme.CodeBlock.copyButtonAriaLabel", message: "Copy code to clipboard" })

	return (
		<button type="button" className="ss-code-copy" onClick={() => void copy()} aria-label={ariaLabel}>
			<span aria-live="polite">{state === "copied" ? copiedLabel : state === "failed" ? failedLabel : copyLabel}</span>
		</button>
	)
}

export default function CodeBlockLayout({ className }: { className?: string }): ReactNode {
	const { metadata } = useCodeBlockContext()
	const label = metadata.title || metadata.language
	const shell = ShellLanguages.has(metadata.language ?? "")

	return (
		<Container as="div" className={clsx("ss-code", shell && "ss-code--shell", className, metadata.className)}>
			{label ? <span className="ss-code-lang">{label}</span> : null}
			<div className="ss-code-content">
				<Content />
				<CopyButton code={metadata.code} />
			</div>
		</Container>
	)
}
