// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<CameraPermalink>` keeps the address bar on the map's camera, as `/@<lat>,<lon>,<zoom>z`.
 */

import type React from "react"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { pathWithCamera } from "#routes"

const PERMALINK_THROTTLE_MS = 300

/**
 * Writes the camera into the URL after every move, so a copied address reopens the same view.
 *
 * The write uses a trailing throttle around `replaceState` so rapid move sequences stay
 * within browser history rate limits while the back button still leaves the map in one step.
 */
export const CameraPermalink: React.FC = () => {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		let timer: ReturnType<typeof setTimeout> | null = null
		let lastWrite = 0

		const flush = () => {
			timer = null
			lastWrite = Date.now()
			const { lng, lat } = map.getCenter()

			history.replaceState(history.state, "", pathWithCamera(new URL(location.href), [lng, lat], map.getZoom()))
		}

		const write = () => {
			const elapsed = Date.now() - lastWrite

			if (elapsed >= PERMALINK_THROTTLE_MS) {
				if (timer) {
					clearTimeout(timer)
				}

				flush()

				return
			}

			if (!timer) {
				timer = setTimeout(flush, PERMALINK_THROTTLE_MS - elapsed)
			}
		}

		map.on("moveend", write)

		return () => {
			map.off("moveend", write)

			if (timer) {
				clearTimeout(timer)
			}
		}
	}, [map])

	return null
}
