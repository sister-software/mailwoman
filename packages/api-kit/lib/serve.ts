// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Node serve wrapper over `@hono/node-server`.
 *
 *   The one place the node listener is created — surface packages stay web-standard
 *   (they only export `fetch`-shaped apps) so an edge deployment needs no changes to them.
 */

import { serve, type ServerType } from "@hono/node-server"
import { ConsoleLogger } from "@mailwoman/logger"

/**
 * A `fetch`-shaped request handler (what `OpenAPIHono.fetch` provides).
 */
export type FetchLike = (request: Request, ...args: never[]) => Response | Promise<Response>

/**
 * Options for `serveNode()`.
 *
 * Extracted since Hono doesn't seem to export them.
 */
export type ServeNodeOptions = Parameters<typeof serve>[0] & {
	/**
	 * Called once the listener is bound — receives the actual port (useful with `port: 0`).
	 */
	onListen?: (info: { port: number; address: string }) => void
}

/**
 * The listener and the port it bound.
 * Callers that pass `port: 0` need the selected port.
 *
 * The wrapper adds only `port`.
 * `net.Server` already owns an `address()` method.
 *
 * Node's cluster child calls that method in its `listening` handler.
 * A value property with the same name breaks cluster workers when they listen.
 */
export type ServerHandle = ServerType &
	AsyncDisposable & {
		readonly port: number
	}

function formatListenAddress(address: string): string {
	return address.includes(":") && !address.startsWith("[") ? `[${address}]` : address
}

const defaultOnListen = ({ port, address }: { port: number; address: string }) =>
	ConsoleLogger.prefix("mailwoman").info(`HTTP + OGC API listening on http://${formatListenAddress(address)}:${port}`)

/**
 * Boot a node http listener for a Hono app.
 *
 * @returns An async-disposable handle once the listener is ready.
 */
export function serveNode({ onListen = defaultOnListen, ...options }: ServeNodeOptions): Promise<ServerHandle> {
	return new Promise<ServerHandle>((resolve, reject) => {
		const server = serve(options, (info) => {
			server.off("error", reject)

			Object.defineProperty(server, "port", { value: info.port, writable: false })

			try {
				onListen(info)
				resolve(server as ServerHandle)
			} catch (error) {
				void server[Symbol.asyncDispose]().then(() => reject(error), reject)
			}
		})

		server.once("error", reject)
	})
}
