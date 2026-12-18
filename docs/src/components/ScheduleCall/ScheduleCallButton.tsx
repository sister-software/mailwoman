// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { translate } from "@docusaurus/Translate"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

import styles from "./styles.module.css"

/**
 * Default Mailwoman Calendly scheduling page.
 */
export const CALENDLY_MAILWOMAN_URL = "https://calendly.com/hello-sister/mailwoman"

function buildCalendlyEmbedURL(rawURL: string): string {
	const parsed = new URL(rawURL)

	parsed.searchParams.set("embed_type", "Inline")

	if (typeof globalThis.location?.hostname === "string" && globalThis.location.hostname) {
		parsed.searchParams.set("embed_domain", globalThis.location.hostname)
	}

	return parsed.toString()
}

export interface ScheduleCallButtonProps {
	/**
	 * Calendly booking URL (defaults to Mailwoman's scheduling page).
	 */
	url?: string
	/**
	 * Button label text.
	 */
	label?: string
	/**
	 * Optional CSS classes matching surrounding buttons.
	 */
	className?: string
}

/**
 * Opens the Calendly booking page inside a full-viewport native `<dialog>` element.
 */
export function ScheduleCallButton({
	url = CALENDLY_MAILWOMAN_URL,
	label,
	className,
}: ScheduleCallButtonProps): ReactNode {
	const resolvedLabel = label ?? translate({ id: "scheduleCall.buttonLabel", message: "Schedule Call" })
	const closeLabel = translate({ id: "scheduleCall.closeDialog", message: "Close scheduling dialog" })
	const dialogRef = useRef<HTMLDialogElement>(null)
	const [open, setOpen] = useState(false)

	const embedURL = useMemo(() => (open ? buildCalendlyEmbedURL(url) : ""), [open, url])

	useEffect(() => {
		if (!open) {
			return
		}

		const dialog = dialogRef.current

		if (dialog && !dialog.open) {
			dialog.showModal()
		}
	}, [open])

	const handleClose = useCallback(() => {
		const dialog = dialogRef.current

		if (dialog?.open) {
			dialog.close()
		}

		setOpen(false)
	}, [])

	return (
		<>
			<button type="button" className={className} onClick={() => setOpen(true)}>
				{resolvedLabel}
			</button>
			{open && typeof document !== "undefined"
				? createPortal(
						<dialog ref={dialogRef} className={styles.dialog} aria-label={resolvedLabel} onClose={() => setOpen(false)}>
							<button type="button" className={styles.closeButton} aria-label={closeLabel} onClick={handleClose}>
								×
							</button>
							<iframe src={embedURL} title={resolvedLabel} />
						</dialog>,
						document.body
					)
				: null}
		</>
	)
}
