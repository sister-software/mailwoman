// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Root React error boundary keeping `<UpdateNotice />` alive if `<App />` throws,
 * automatically recovering once from stale-deploy lazy chunks and offering a shell-only
 * reset that preserves offline gazetteer, release, and tile caches.
 */

import {
	isStaleModuleError,
	recoverFromStaleModule,
	resetAppShellAndReload,
} from "@mailwoman/universe/site-kit/service-worker-client"
import { Component, type ReactNode } from "react"

import styles from "./app-error-boundary.module.css"

interface AppErrorBoundaryProps {
	readonly children: ReactNode
}

interface AppErrorBoundaryState {
	readonly error: unknown
	readonly recovering: boolean
}

/**
 * Catches render and `React.lazy()` failures inside `<App />` without unmounting `<UpdateNotice />`.
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
	override state: AppErrorBoundaryState = { error: null, recovering: false }

	static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
		return { error, recovering: false }
	}

	override componentDidCatch(error: unknown): void {
		if (isStaleModuleError(error) && recoverFromStaleModule()) {
			this.setState({ recovering: true })
		}
	}

	override render(): ReactNode {
		if (this.state.error == null) return this.props.children

		if (this.state.recovering) {
			return (
				<div className={styles.screen} role="status">
					<div className={styles.card}>
						<p className={styles.message}>Updating Mailwoman Earth…</p>
					</div>
				</div>
			)
		}

		return (
			<div className={styles.screen} role="alert">
				<div className={styles.card}>
					<h1 className={styles.title}>Mailwoman Earth needs a reload</h1>
					<p className={styles.message}>
						A newer deployment replaced a script this tab expected, or the interface hit an unexpected error. Reloading
						refreshes only the app shell and keeps your cached maps, gazetteer, and model files.
					</p>
					<button
						type="button"
						className={styles.action}
						onClick={() => {
							void resetAppShellAndReload()
						}}
					>
						Reload latest version
					</button>
				</div>
			</div>
		)
	}
}
