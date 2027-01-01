// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { flag, text } from "#release-kit/operations/inputs"
import { smokeContainer } from "#release-kit/release/smoke/container"

const targetResultSchema = z.object({
	variant: z.enum(["slim", "distroless"]),
	image: z.string(),
	sizeBytes: z.number(),
	uid: z.string(),
	arbitraryUID: z.string(),
	arbitraryUIDParseOK: z.boolean(),
	hasOnnxruntimeNode: z.boolean(),
	nativeBindingsCount: z.number(),
	wasmCount: z.number(),
	modelOnnxCount: z.number(),
	coldHealthMs: z.number(),
	firstParseMs: z.number(),
	offlineNetworkNoneParseOK: z.boolean(),
	readOnlyGeocodeOK: z.boolean(),
	ogcSearchFeatures: z.number(),
	sigtermExitCode: z.number(),
	libpostalDropInOK: z.boolean(),
})

/**
 * `release.smoke-container` — validates CycloneDX VEX files and probes slim and distroless containers.
 */
export const smokeContainerOperation = defineOperation({
	id: "release.smoke-container",
	description:
		"Validate docker/vex/*.vex.json and probe slim and distroless Mailwoman container targets under hardened flags (--read-only, --tmpfs /tmp, --cap-drop ALL, --network none, /data:ro).",
	effect: OperationEffect.LocalWrite,
	options: {
		"vex-only": { type: "boolean" },
		"keep-images": { type: "boolean" },
		runtime: { type: "string" },
		"slim-image": { type: "string" },
		"distroless-image": { type: "string" },
	},
	inputSchema: z
		.object({
			"vex-only": flag,
			"keep-images": flag,
			runtime: z.enum(["podman", "docker"]).optional(),
			"slim-image": text,
			"distroless-image": text,
		})
		.strict(),
	outputSchema: z.object({
		runtime: z.enum(["podman", "docker", "none"]),
		vexFilesValidated: z.array(z.string()),
		targets: z.array(targetResultSchema),
	}),
	run: (input, context) =>
		smokeContainer({
			repoRoot: context.repoRoot,
			vexOnly: input["vex-only"],
			keepImages: input["keep-images"],
			...(input.runtime ? { runtime: input.runtime } : {}),
			...(input["slim-image"] ? { slimImage: input["slim-image"] } : {}),
			...(input["distroless-image"] ? { distrolessImage: input["distroless-image"] } : {}),
			log: context.log,
		}),
})
