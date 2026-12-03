// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Minimal geocoding HTTP server for the example Dockerfile: node:http, no framework, three routes.
//
// `createGeocodeSession` loads the neural model, priors, gazetteer, and any mounted rooftop
// databases once at process startup and reuses them across requests.
// oxlint-disable-next-line typescript/no-restricted-imports -- shipped example asset; runs outside the monorepo
import { createServer } from "node:http"

import { NeuralAddressClassifier } from "@mailwoman/neural"
import { resolveCandidateDBPath } from "mailwoman/engine/resolver-backend"
import { createGeocodeSession, createGeocodeSessionOptions } from "mailwoman/geocode"

// This file is served at /examples/mailwoman-server.mjs and runs in a reader's project, where
// `@mailwoman/core/env` is not a direct dependency.
// oxlint-disable-next-line sister-software/no-process-globals -- shipped example asset; runs outside this repo
const PORT = Number(process.env.PORT ?? 3000)

const candidateDB = await resolveCandidateDBPath()

const session = candidateDB
	? await createGeocodeSession(createGeocodeSessionOptions({ locale: "en-US", defaultCountry: "US" }))
	: null

const classifier = session ? null : await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })

function send(res, status, body) {
	const json = JSON.stringify(body)

	res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(json) })
	res.end(json)
}

const server = createServer(async (req, res) => {
	const url = new URL(req.url, `http://${req.headers.host}`)
	const address = url.searchParams.get("address")

	try {
		if (url.pathname === "/health") return send(res, 200, { ok: true, geocoder: Boolean(session) })

		if (!address) return send(res, 400, { error: "missing ?address=" })

		if (url.pathname === "/parse") {
			if (session) {
				const { tree } = await session.geocode(address)

				return send(res, 200, tree)
			}

			return send(res, 200, await classifier.parse(address, { postcodeRepair: true }))
		}

		if (url.pathname === "/geocode") {
			if (!session) {
				return send(res, 503, { error: "no gazetteer found — mount one at <data-root>/db/wof/candidate.db" })
			}

			const { result } = await session.geocode(address)

			return send(res, 200, result)
		}

		send(res, 404, { error: "not found" })
	} catch (error) {
		send(res, 500, { error: error instanceof Error ? error.message : String(error) })
	}
}).listen(PORT, "0.0.0.0", () => {
	console.error(`listening on http://0.0.0.0:${PORT} (geocoder: ${session ? "ready" : "off"})`)
})

for (const signal of ["SIGINT", "SIGTERM"]) {
	// oxlint-disable-next-line sister-software/no-process-globals -- shipped example asset
	process.on(signal, () => {
		server.close(() => {
			void session?.[Symbol.asyncDispose]().finally(() => {
				// oxlint-disable-next-line sister-software/no-process-globals -- shipped example asset
				process.exit(0)
			})
		})
	})
}
