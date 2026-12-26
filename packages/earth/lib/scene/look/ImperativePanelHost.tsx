// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * React 19 ref-callback host for imperative zero-React `@mailwoman/maplibre-scene-controls`
 * panels mounted inside `<MapSheet>`.
 */

import type { ScenePanelHandle } from "@mailwoman/maplibre-scene-controls/shell"
import { type ReactNode, useCallback } from "react"

/**
 * Props for {@link ImperativePanelHost}.
 */
export interface ImperativePanelHostProps {
	readonly mount: () => ScenePanelHandle
}

/**
 * Mounts an imperative DOM panel synchronously via React 19 ref callback cleanup.
 */
export function ImperativePanelHost({ mount }: ImperativePanelHostProps): ReactNode {
	const attach = useCallback(
		(container: HTMLDivElement | null) => {
			if (!container) return

			const handle = mount()
			container.replaceChildren(handle.element)

			return () => {
				handle.dispose()
				container.replaceChildren()
			}
		},
		[mount]
	)

	return <div className="mw-scene-panel-host" ref={attach} />
}
