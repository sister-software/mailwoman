// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Usage: node packages/mailwoman/tools/dev-tools/data/publish-public-bucket.run.ts
 *   --src <staged-dir> [--bucket mailwoman-public] [--prefix mailwoman] [--dry-run]
 */

import {
	formatPublicBucketPublishResult,
	publishToPublicBucket,
} from "@mailwoman/gazetteer/tools/publish/public-bucket"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"

import { $public } from "#env"

const { values } = parseArguments({
	options: {
		src: { type: "string", description: "Staged asset directory mirroring the R2 layout below the prefix" },
		bucket: { type: "string", default: $public.MAILWOMAN_PUBLIC_BUCKET, description: "R2 bucket" },
		prefix: { type: "string", default: "mailwoman", description: "R2 key prefix" },
		"dry-run": { type: "boolean", default: false, description: "Validate and print objects without uploading" },
	},
})

if (!values.src) throw new Error("missing required option --src <staged-dir>")

const result = await publishToPublicBucket({
	src: values.src,
	bucket: values.bucket,
	prefix: values.prefix,
	dryRun: values["dry-run"],
	onObject: console.log,
})

console.log(formatPublicBucketPublishResult(result, values["dry-run"]))
