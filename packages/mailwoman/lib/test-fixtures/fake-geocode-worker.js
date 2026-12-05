// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * A fake geocode worker (no real model/DB) that proves geocodeStream's wiring.
 *
 * It verifies that `workerData` config and each record arrive and flow back.
 * Each record's address is tagged with the config's session locale and column count.
 *
 * When `profile` is present on `workerData.userData`, it records synthetic entries into
 * a per-worker `MaskProfile` and answers the coordinator's `BroadcastChannel` flush.
 */

import { threadId, workerData } from "node:worker_threads"

import { MaskProfile } from "@mailwoman/core/pipeline"

const { mapping, geocode, profile: profileConfig } = workerData.userData
const profile = profileConfig ? new MaskProfile(profileConfig.options) : null

if (profileConfig && profile) {
	const channel = new BroadcastChannel(profileConfig.channel)

	await new Promise((resolve) => {
		channel.onmessage = (event) => {
			const message = event.data

			if (message.type === "ack" && message.workerID === threadId) {
				resolve(undefined)
			} else if (message.type === "flush") {
				channel.postMessage({ type: "snapshot", workerID: threadId, snapshot: profile.snapshot() })
				channel.close()
			}
		}

		channel.postMessage({ type: "ready", workerID: threadId })
	})
}

/** @param {{ id: string; raw: Record<string, string> }} record */
export function handleItem(record) {
	const cols = Array.isArray(mapping.address) ? mapping.address.length : mapping.address ? 1 : 0

	if (profile) {
		const idNum = Number(record.id)
		const tailCity = idNum % 2 === 0 ? "Oxford" : "Paris"

		profile.record({
			queryShape: {
				knownFormats: [],
				characterClass: "alphanumeric",
				scripts: null,
				totalLength: 10,
				segments: [
					{ body: "10 Main", index: 0, span: { start: 0, end: 7 } },
					{ body: tailCity, index: 1, span: { start: 9, end: 9 + tailCity.length } },
				],
				tokenClasses: [
					{ span: { start: 0, end: 2, body: "10" }, class: "digit", script: null },
					{ span: { start: 3, end: 7, body: "Main" }, class: "alpha", script: null },
					{ span: { start: 9, end: 9 + tailCity.length, body: tailCity }, class: "alpha", script: null },
				],
			},
			tree: {
				raw: `10 Main, ${tailCity}`,
				roots: [
					{ tag: "house_number", value: "10", start: 0, end: 2, confidence: 0.99, children: [] },
					{ tag: "street", value: "Main", start: 3, end: 7, confidence: 0.99, children: [] },
					{ tag: "locality", value: tailCity, start: 9, end: 9 + tailCity.length, confidence: 0.99, children: [] },
				],
			},
			timing: { "token-classify": 2, resolve: 3 },
		})
	}

	return { ...record, address: { tag: geocode.session.locale, cols } }
}
