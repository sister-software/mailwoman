// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { useCallback, type ReactNode } from "react"

/**
 * Default Mailwoman Calendly scheduling page.
 */
export const CALENDLY_MAILWOMAN_URL = "https://calendly.com/hello-sister/mailwoman"

const CALENDLY_SCRIPT_URL = "https://assets.calendly.com/assets/external/widget.js"
const CALENDLY_STYLE_URL = "https://assets.calendly.com/assets/external/widget.css"

interface CalendlyGlobal {
	initPopupWidget?: (options: { url: string }) => void
}

let calendlyLoader: Promise<CalendlyGlobal | null> | null = null

function getCalendly(): CalendlyGlobal | null {
	return (globalThis as { Calendly?: CalendlyGlobal }).Calendly ?? null
}

/**
 * Injects Calendly's official embed stylesheet and script once on the client.
 */
function loadCalendlyEmbed(): Promise<CalendlyGlobal | null> {
	const existing = getCalendly()

	if (existing?.initPopupWidget) {
		return Promise.resolve(existing)
	}

	if (typeof document === "undefined") {
		return Promise.resolve(null)
	}

	if (calendlyLoader) {
		return calendlyLoader
	}

	calendlyLoader = new Promise((resolve) => {
		if (!document.querySelector(`link[href="${CALENDLY_STYLE_URL}"]`)) {
			const link = document.createElement("link")
			link.rel = "stylesheet"
			link.href = CALENDLY_STYLE_URL
			document.head.append(link)
		}

		const script = document.createElement("script")
		script.src = CALENDLY_SCRIPT_URL
		script.async = true
		script.addEventListener("load", () => resolve(getCalendly()))

		script.addEventListener("error", () => {
			calendlyLoader = null
			resolve(null)
		})

		document.head.append(script)
	})

	return calendlyLoader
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
 * Opens Calendly's official popup widget, falling back to a new tab if the script fails to load.
 */
export function ScheduleCallButton({
	url = CALENDLY_MAILWOMAN_URL,
	label = "Schedule Call",
	className,
}: ScheduleCallButtonProps): ReactNode {
	const handleWarm = useCallback(() => {
		void loadCalendlyEmbed()
	}, [])

	const handleClick = useCallback(async () => {
		const calendly = await loadCalendlyEmbed()

		if (calendly?.initPopupWidget) {
			calendly.initPopupWidget({ url })

			return
		}

		globalThis.open(url, "_blank", "noopener,noreferrer")
	}, [url])

	return (
		<button
			type="button"
			className={className}
			onMouseEnter={handleWarm}
			onFocus={handleWarm}
			onClick={() => void handleClick()}
		>
			{label}
		</button>
	)
}
