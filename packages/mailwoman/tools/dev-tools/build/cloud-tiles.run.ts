// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Cloud EC2 and R2 orchestration CLI for split `hrt` tile builds.
 *
 * Replaces `packages/hrt/aws/build-region.sh` with one typed entry point for preflight checks,
 * binary and WOF staging, EC2 launch, SSM probes, and schedule cleanup.
 *
 * The `--spot` flag requires the AWSServiceRoleForEC2Spot role in the target AWS account.
 * Create it once via `aws iam create-service-linked-role --aws-service-name spot.amazonaws.com`.
 *
 * Usage:
 *   node --env-file=.env packages/mailwoman/tools/dev-tools/build/cloud-tiles.run.ts \
 *     --mode check|stage-hrt|stage-wof|launch|status|probe|cleanup-schedule [options]
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalBuffer } from "@mailwoman/core/fs/writers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { CommandError } from "@mailwoman/core/scripting/command"
import { runProcess } from "@mailwoman/core/scripting/process"
import { childEnv } from "@mailwoman/core/scripting/utils"
import { sleep } from "@mailwoman/core/utils/sleep"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { PathBuilder } from "path-ts"
import { TextSpliterator } from "spliterator"

import { $private } from "#env"
import {
	type BuildingsMode,
	BUILDINGS_MODES,
	cloudBuildLogKey,
	type CloudTileBuildConfig,
	DEFAULT_PLANET_BUILD_CONFIG,
	formatSchedulerDeadline,
	parseCloudTileLayers,
	renderCloudInitUserData,
} from "#tools/tiles/cloud/build"

const MODES = ["check", "stage-hrt", "stage-wof", "launch", "status", "probe", "cleanup-schedule"] as const

type Mode = (typeof MODES)[number]

const DEFAULT_REGION = "us-west-2"
const DEFAULT_INSTANCE_TYPE = "r8gd.16xlarge"
const DEFAULT_AMI_PARAM = "/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id"
const DEFAULT_SUBNET_ID = "subnet-0bb53f09488437182"
const DEFAULT_SECURITY_GROUP_ID = "sg-0578c3146319b4af7"
const DEFAULT_INSTANCE_PROFILE = "mailwoman-tile-build-instance"
const DEFAULT_SCHEDULER_ROLE_ARN = "arn:aws:iam::211125528428:role/mailwoman-tile-build-scheduler"
const LOG_TAIL_LINES = 35
const SSM_POLL_DELAY_MS = 4000

const { values } = parseArguments({
	options: {
		mode: { type: "string" },
		area: { type: "string" },
		"geofabrik-path": { type: "string" },
		bbox: { type: "string" },
		"output-prefix": { type: "string" },
		layers: { type: "string" },
		"buildings-mode": { type: "string" },
		"instance-type": { type: "string" },
		"instance-id": { type: "string" },
		"binary-path": { type: "string" },
		"max-hours": { type: "string" },
		"worldcover-jobs": { type: "string" },
		"chm-smod-min-class": { type: "string" },
		"chm-smod-key": { type: "string" },
		"chm-cache-prefix": { type: "string" },
		"chm-jobs": { type: "string" },
		"chm-extra-bboxes": { type: "string" },
		"osm-staging-prefix": { type: "string" },
		"ssm-prefix": { type: "string" },
		"subnet-id": { type: "string" },
		commercial: { type: "boolean", default: true },
		"no-commercial": { type: "boolean", default: false },
		worldcover: { type: "boolean", default: true },
		"no-worldcover": { type: "boolean", default: false },
		spot: { type: "boolean", default: false },
		"dry-run": { type: "boolean", default: false },
	},
})

function awsEnv(): NodeJS.ProcessEnv {
	const accessKey = $private.AWS_TILE_BUILD_ACCESS_KEY_ID
	const secretKey = $private.AWS_TILE_BUILD_SECRET_ACCESS_KEY

	if (!accessKey || !secretKey) {
		throw new CommandError("missing AWS_TILE_BUILD_ACCESS_KEY_ID / AWS_TILE_BUILD_SECRET_ACCESS_KEY in environment")
	}

	return childEnv({
		AWS_ACCESS_KEY_ID: accessKey,
		AWS_SECRET_ACCESS_KEY: secretKey,
		AWS_REGION: DEFAULT_REGION,
	})
}

function rcloneEnv(): NodeJS.ProcessEnv {
	return childEnv({
		RCLONE_S3_PROVIDER: "Cloudflare",
		RCLONE_S3_REGION: "auto",
		RCLONE_S3_NO_CHECK_BUCKET: "true",
	})
}

async function execChecked(command: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<string> {
	const result = await runProcess(command, [...args], { env, reject: false })

	if (result.exitCode !== 0) {
		throw new CommandError(`${command} ${args[0] ?? ""} exited ${result.exitCode}: ${result.stderr.trim()}`)
	}

	return result.stdout.trim()
}

function parseMode(raw: unknown): Mode {
	if (typeof raw === "string" && (MODES as readonly string[]).includes(raw)) {
		return raw as Mode
	}

	throw new CommandError(`--mode must be one of: ${MODES.join(", ")}`)
}

function buildConfigFromFlags(): CloudTileBuildConfig {
	const buildingsModeRaw = typeof values["buildings-mode"] === "string" ? values["buildings-mode"] : "full"

	if (!(BUILDINGS_MODES as readonly string[]).includes(buildingsModeRaw)) {
		throw new CommandError(`--buildings-mode must be one of: ${BUILDINGS_MODES.join(", ")}`)
	}

	const maxHours =
		typeof values["max-hours"] === "string" ? Number(values["max-hours"]) : DEFAULT_PLANET_BUILD_CONFIG.maxHours

	const worldCoverJobs = typeof values["worldcover-jobs"] === "string" ? Number(values["worldcover-jobs"]) : undefined

	const chmSmodMinClass =
		typeof values["chm-smod-min-class"] === "string" ? Number(values["chm-smod-min-class"]) : undefined

	const chmJobs = typeof values["chm-jobs"] === "string" ? Number(values["chm-jobs"]) : undefined

	return {
		...DEFAULT_PLANET_BUILD_CONFIG,
		area: typeof values.area === "string" && values.area.length ? values.area : DEFAULT_PLANET_BUILD_CONFIG.area,
		geofabrikPath: typeof values["geofabrik-path"] === "string" ? values["geofabrik-path"] : undefined,
		bbox: typeof values.bbox === "string" ? values.bbox : undefined,
		outputPrefix:
			typeof values["output-prefix"] === "string" && values["output-prefix"].length
				? values["output-prefix"]
				: DEFAULT_PLANET_BUILD_CONFIG.outputPrefix,
		layers:
			typeof values.layers === "string" && values.layers.length
				? parseCloudTileLayers(values.layers)
				: DEFAULT_PLANET_BUILD_CONFIG.layers,
		buildingsMode: buildingsModeRaw as BuildingsMode,
		ssmPrefix:
			typeof values["ssm-prefix"] === "string" && values["ssm-prefix"].length
				? values["ssm-prefix"]
				: DEFAULT_PLANET_BUILD_CONFIG.ssmPrefix,
		enableCommercial: Boolean(values.commercial) && !values["no-commercial"],
		enableWorldCover: Boolean(values.worldcover) && !values["no-worldcover"],
		osmStagingPrefix: typeof values["osm-staging-prefix"] === "string" ? values["osm-staging-prefix"] : undefined,
		worldCoverJobs,
		chmSmodMinClass,
		chmSmodKey: typeof values["chm-smod-key"] === "string" ? values["chm-smod-key"] : undefined,
		chmCachePrefix: typeof values["chm-cache-prefix"] === "string" ? values["chm-cache-prefix"] : undefined,
		chmJobs,
		chmExtraBboxes: typeof values["chm-extra-bboxes"] === "string" ? values["chm-extra-bboxes"] : undefined,
		maxHours,
	}
}

async function inspectCloudState(): Promise<void> {
	const aws = awsEnv()
	const r2 = rcloneEnv()

	const identity = await execChecked("aws", ["sts", "get-caller-identity", "--region", DEFAULT_REGION], aws)

	const instances = await execChecked(
		"aws",
		[
			"ec2",
			"describe-instances",
			"--region",
			DEFAULT_REGION,
			"--filters",
			"Name=tag:mailwoman:purpose,Values=tile-build",
			"Name=instance-state-name,Values=pending,running,stopping",
			"--query",
			"Reservations[].Instances[].{Id:InstanceId,Type:InstanceType,State:State.Name,Launch:LaunchTime}",
			"--output",
			"json",
		],
		aws
	)

	const binListing = await execChecked("rclone", ["ls", ":s3:mailwoman-tiles/bin/"], r2)
	const wofListing = await execChecked("rclone", ["ls", ":s3:mailwoman-tiles/inputs/wof-hrt/"], r2)

	process.stdout.write(
		`AWS caller:\n${identity}\n\nActive tile-build hosts:\n${instances}\n\nR2 bin/:\n${binListing}\n\nR2 inputs/wof-hrt/:\n${wofListing}\n`
	)
}

async function stageHRTBinary(): Promise<void> {
	const binaryPath = typeof values["binary-path"] === "string" ? values["binary-path"] : ""

	if (!binaryPath) {
		throw new CommandError("--binary-path is required for --mode stage-hrt")
	}

	const r2 = rcloneEnv()

	await execChecked("rclone", ["copyto", binaryPath, ":s3:mailwoman-tiles/bin/hrt-linux-aarch64"], r2)
	const listing = await execChecked("rclone", ["ls", ":s3:mailwoman-tiles/bin/"], r2)

	process.stdout.write(`Staged bin/hrt-linux-aarch64:\n${listing}\n`)
}

async function stageWOFInputs(): Promise<void> {
	const r2 = rcloneEnv()
	const wofDir = PathBuilder.from(dataRootPath("db", "wof", "hrt"))

	for (const name of ["borders.json", "places.csv", "wof-wikidata.csv"]) {
		await execChecked("rclone", ["copyto", wofDir(name).toString(), `:s3:mailwoman-tiles/inputs/wof-hrt/${name}`], r2)
	}

	const listing = await execChecked("rclone", ["ls", ":s3:mailwoman-tiles/inputs/wof-hrt/"], r2)

	process.stdout.write(`Staged inputs/wof-hrt/:\n${listing}\n`)
}

async function launchCloudBuild(): Promise<void> {
	const config = buildConfigFromFlags()
	const { gzipped } = renderCloudInitUserData(config)

	const instanceType =
		typeof values["instance-type"] === "string" && values["instance-type"].length
			? values["instance-type"]
			: DEFAULT_INSTANCE_TYPE

	if (values["dry-run"]) {
		process.stdout.write(
			`Dry run validated: instanceType=${instanceType}, layers=${config.layers.join(",")}, outputPrefix=${config.outputPrefix}, gzippedUserData=${gzipped.length} bytes\n`
		)

		return
	}

	const aws = awsEnv()

	const amiID = await execChecked(
		"aws",
		[
			"ssm",
			"get-parameter",
			"--region",
			DEFAULT_REGION,
			"--name",
			DEFAULT_AMI_PARAM,
			"--query",
			"Parameter.Value",
			"--output",
			"text",
		],
		aws
	)

	await using scratch = await temporaryDirectory("cloud-tile-build-")
	const userDataPath = scratch.path("user-data.gz")

	await writeLocalBuffer(gzipped, userDataPath)

	const subnetID =
		typeof values["subnet-id"] === "string" && values["subnet-id"].length ? values["subnet-id"] : DEFAULT_SUBNET_ID

	const launchArgs = [
		"ec2",
		"run-instances",
		"--region",
		DEFAULT_REGION,
		"--image-id",
		amiID,
		"--instance-type",
		instanceType,
		"--instance-initiated-shutdown-behavior",
		"terminate",
		"--metadata-options",
		"HttpTokens=required,HttpEndpoint=enabled,HttpPutResponseHopLimit=1",
		"--iam-instance-profile",
		`Name=${DEFAULT_INSTANCE_PROFILE}`,
		"--security-group-ids",
		DEFAULT_SECURITY_GROUP_ID,
		"--subnet-id",
		subnetID,
		"--block-device-mappings",
		"DeviceName=/dev/sda1,Ebs={VolumeSize=40,VolumeType=gp3,Encrypted=true,DeleteOnTermination=true}",
		"--user-data",
		`fileb://${userDataPath.toString()}`,
		"--tag-specifications",
		`ResourceType=instance,Tags=[{Key=Name,Value=mailwoman-${config.area}},{Key=mailwoman:purpose,Value=tile-build}]`,
		`ResourceType=volume,Tags=[{Key=Name,Value=mailwoman-${config.area}},{Key=mailwoman:purpose,Value=tile-build}]`,
		"--query",
		"Instances[0].{InstanceId:InstanceId,AZ:Placement.AvailabilityZone}",
		"--output",
		"json",
	]

	if (values.spot) {
		launchArgs.push(
			"--instance-market-options",
			"MarketType=spot,SpotOptions={SpotInstanceType=one-time,InstanceInterruptionBehavior=terminate}"
		)
	}

	const launched = parseJSONStrict<{ InstanceId: string; AZ: string }>(await execChecked("aws", launchArgs, aws))
	const deadline = formatSchedulerDeadline(new Date(), config.maxHours)

	await execChecked(
		"aws",
		[
			"scheduler",
			"create-schedule",
			"--region",
			DEFAULT_REGION,
			"--name",
			`mailwoman-tile-build-${launched.InstanceId}`,
			"--schedule-expression",
			`at(${deadline})`,
			"--flexible-time-window",
			"Mode=OFF",
			"--action-after-completion",
			"DELETE",
			"--target",
			stringifyJSON({
				Arn: "arn:aws:scheduler:::aws-sdk:ec2:terminateInstances",
				RoleArn: DEFAULT_SCHEDULER_ROLE_ARN,
				Input: stringifyJSON({ InstanceIds: [launched.InstanceId] }),
			}),
		],
		aws
	)

	await execChecked(
		"aws",
		["ec2", "wait", "instance-running", "--region", DEFAULT_REGION, "--instance-ids", launched.InstanceId],
		aws
	)

	process.stdout.write(`Launched ${launched.InstanceId} (${instanceType}, AZ=${launched.AZ}, cutoff=${deadline}Z)\n`)
}

async function readCloudStatus(): Promise<void> {
	const instanceID = typeof values["instance-id"] === "string" ? values["instance-id"] : ""

	const outputPrefix =
		typeof values["output-prefix"] === "string" && values["output-prefix"].length
			? values["output-prefix"]
			: DEFAULT_PLANET_BUILD_CONFIG.outputPrefix

	const r2 = rcloneEnv()

	if (instanceID) {
		const aws = awsEnv()

		const state = await execChecked(
			"aws",
			[
				"ec2",
				"describe-instances",
				"--region",
				DEFAULT_REGION,
				"--instance-ids",
				instanceID,
				"--query",
				"Reservations[0].Instances[0].{State:State.Name,Type:InstanceType,Launch:LaunchTime,Reason:StateTransitionReason}",
				"--output",
				"json",
			],
			aws
		)

		process.stdout.write(`EC2:\n${state}\n\n`)
	}

	const layers =
		typeof values.layers === "string" && values.layers.length ? parseCloudTileLayers(values.layers) : undefined

	const logKey = cloudBuildLogKey(outputPrefix, layers)
	const log = await execChecked("rclone", ["cat", `:s3:mailwoman-tiles/${logKey}`], r2)
	const tailWindow: string[] = []

	for (const line of TextSpliterator.from(log, { skipEmpty: false })) {
		tailWindow.push(line)

		if (tailWindow.length > LOG_TAIL_LINES) {
			tailWindow.shift()
		}
	}

	process.stdout.write(`Log tail (${logKey}):\n${tailWindow.join("\n")}\n`)
}

async function probeCloudHost(): Promise<void> {
	const instanceID = typeof values["instance-id"] === "string" ? values["instance-id"] : ""

	if (!instanceID) {
		throw new CommandError("--instance-id is required for --mode probe")
	}

	const aws = awsEnv()

	const commandID = await execChecked(
		"aws",
		[
			"ssm",
			"send-command",
			"--region",
			DEFAULT_REGION,
			"--instance-ids",
			instanceID,
			"--document-name",
			"AWS-RunShellScript",
			"--parameters",
			stringifyJSON({
				commands: [
					"date -u",
					"uptime; free -h",
					"df -h /mnt/build",
					"ps -eo pid,pcpu,pmem,rss,etime,args --sort=-pcpu | head -n 8",
					"tail -n 20 /var/log/hrt-build.log 2>/dev/null || true",
				],
			}),
			"--query",
			"Command.CommandId",
			"--output",
			"text",
		],
		aws
	)

	await sleep(SSM_POLL_DELAY_MS)

	const output = await execChecked(
		"aws",
		[
			"ssm",
			"get-command-invocation",
			"--region",
			DEFAULT_REGION,
			"--command-id",
			commandID,
			"--instance-id",
			instanceID,
			"--query",
			"StandardOutputContent",
			"--output",
			"text",
		],
		aws
	)

	process.stdout.write(`${output}\n`)
}

async function deleteCutoffSchedule(): Promise<void> {
	const instanceID = typeof values["instance-id"] === "string" ? values["instance-id"] : ""

	if (!instanceID) {
		throw new CommandError("--instance-id is required for --mode cleanup-schedule")
	}

	const aws = awsEnv()

	await execChecked(
		"aws",
		["scheduler", "delete-schedule", "--region", DEFAULT_REGION, "--name", `mailwoman-tile-build-${instanceID}`],
		aws
	)

	process.stdout.write(`Deleted schedule mailwoman-tile-build-${instanceID}\n`)
}

async function main(): Promise<void> {
	const mode = parseMode(values.mode)

	switch (mode) {
		case "check":
			await inspectCloudState()
			break
		case "stage-hrt":
			await stageHRTBinary()
			break
		case "stage-wof":
			await stageWOFInputs()
			break
		case "launch":
			await launchCloudBuild()
			break
		case "status":
			await readCloudStatus()
			break
		case "probe":
			await probeCloudHost()
			break
		case "cleanup-schedule":
			await deleteCutoffSchedule()
			break
	}
}

await main()
