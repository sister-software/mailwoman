// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Web Worker entrypoint for off-thread vector-building assembly color resolution,
 *   simplification, triangulation, and 16-byte packed GPU buffer construction.
 */

import { extrudePackedTileRequest, type ExtrudeTileRequest } from "./worker/protocol.ts"

interface WorkerPort {
	addEventListener(type: "message", listener: (event: MessageEvent<ExtrudeTileRequest>) => void): void
	postMessage(message: unknown, transfer: Transferable[]): void
}

function isWorkerPort(value: unknown): value is WorkerPort {
	if (typeof value !== "object" || value === null) return false

	return (
		"addEventListener" in value &&
		typeof value.addEventListener === "function" &&
		"postMessage" in value &&
		typeof value.postMessage === "function"
	)
}

if (isWorkerPort(globalThis)) {
	const port = globalThis

	port.addEventListener("message", (event) => {
		const { response, transfer } = extrudePackedTileRequest(event.data)
		port.postMessage(response, transfer)
	})
}
