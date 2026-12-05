// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Renders `mwops` usage text from the registered operation and health registries.
 */

import { shopOperations } from "@mailwoman/license-worker/shop/operations"

import { HostLoad } from "#check-kit/host"
import { hostOperations } from "#check-kit/host/operations"
import { probeOperations } from "#check-kit/probe/operations"
import { pullRequestOperations } from "#check-kit/pull-request/operations"
import { checkCommands } from "#check-kit/registry"
import { worktreeOperations } from "#check-kit/worktree/operations"
import { operations } from "#release-kit"
import { checks, fixes } from "#repo-health"

/**
 * Writes the `mwops` usage summary to `stderr` and returns exit code 2.
 */
export function printUsage(stderr: (text: string) => void): number {
	stderr(
		[
			"mwops — the private operator CLI (a view over the release-kit, shop and repo-health registries)",
			"",
			"  mwops release <operation> [--json] [--dry-run] [--key value …]",
			"  mwops shop <operation> [--json] [--dry-run] [--key value …]",
			"  mwops health <check>|all [--json]",
			"  mwops check <name> [paths…] [--json] [--no-wait] [--max-wait-minutes N] [--log-dir <dir>]   (run a registered check; exits with its status)",
			"  mwops check preflight [--json]   (run the direct-push set: fast suite, lint:prose:code, lint:prose:vocab, health, health-tree)",
			"  mwops host status [--json]       (the host lock holder and the queued or in-progress CI runs)",
			"  mwops host wait-idle [--max-minutes N] [--json]   (exit 0 when idle, 3 when the bound expired busy, 4 when CI stayed unread)",
			"  mwops pr status <number> [--json]   (one pull request's checks; exit 0 passed, 1 failed, 3 pending, 4 unread, 5 no checks)",
			"  mwops pr wait <number> [--max-minutes N] [--poll-seconds S] [--json]   (wait until a check fails or zero are pending; the same exit statuses)",
			"  mwops worktree status --path <dir> [--json]   (what the working tree at <dir> lacks; exit 0 when ready, 1 when not)",
			"  mwops worktree prepare --path <dir> [--json] [--dry-run] [--max-wait-minutes N] [--log-dir <dir>]   (run the missing install, compile and copy-weights steps there)",
			"  mwops probe <workspace> --get <path> [--get <path> …] [--json] [--json-path <dotted path>] [--max-bytes N] [--env NAME=value …] [--env-file <file>] [--startup-timeout-seconds N] [--log-dir <dir>] [-- <server flags…>]",
			"                                   (start the server on 127.0.0.1 with an unused port, GET each path, stop it by pid; exit 0 answered, 1 a request got no response, 3 exited before listening, 4 startup wait expired, 6 a process remained, 130 interrupted)",
			"  mwops checkout                   (confirm this checkout runs on its own packages, not a parent's install)",
			"  mwops ci-scope                   (select CI suites and write GitHub Actions outputs)",
			"  mwops code-blocks [--fix] [--no-cache] [--summary] [--json]   (lint the docs pages' JavaScript and TypeScript code blocks with oxlint)",
			"  mwops ci-replay --ref <sha> --out <file> [--commits N] [--runs N]   (replay test selection over history)",
			"  mwops ci-replay --compare <before> <after>                          (pair two replays row by row)",
			"  mwops ci-test <fast|slow>        (run a root Vitest suite with ci-scope's selected files)",
			"  mwops ci-data-root prepare --out <dir> [--source <dir>] [--github-env <file>] [--no-write-github-env] [--json]",
			"                                   (build a job-scoped symlink-overlay data root and point GITHUB_ENV at it)",
			"  mwops ci-data-root cleanup --path <dir> [--json]   (remove a job-scoped data-root overlay directory)",
			"  mwops effects [<workspace dir>|<module path>]",
			"                                   (print what a workspace's or a module's code reads, writes, fetches and launches)",
			"  mwops effects --out <dir>        (write every workspace's page to a directory)",
			"  mwops effects --diff <checkout>  (list the effects this checkout adds to and removes from another)",
			"  mwops effects --census           (write every source's read, write, network and process edges to out/repo-health/effects/edges.json)",
			"  mwops side-effects               (write the bytes a bare import of each compiled module keeps to out/repo-health/effects/import-sizes.json)",
			"  mwops health baseline debt        (rewrite lib/repo-health/baseline.json from the current readings)",
			"  mwops health fix <check> [--dry-run] [--json]",
			"  mwops health move <from> <to> [<from> <to> …] [--dry-run]   (or --moves <file.json> listing {from, to})",
			"  mwops health move --literals-since <ref> [--dry-run]   (rewrite path literals left stale by renames since <ref>)",
			"  mwops health comments [path]      (rebuild the source-comment inventory and its review leads)",
			"  mwops storage <operation> [--json] [--dry-run] [--key value …]",
			"",
			`release operations: ${operations.length ? operations.map((operation) => `${operation.id} (${operation.effect})`).join(", ") : "(none registered yet)"}`,
			`shop operations:    ${shopOperations.map((operation) => `${operation.id} (${operation.effect})`).join(", ")}`,
			`host operations:    ${hostOperations.map((operation) => `${operation.id} (${operation.effect})`).join(", ")}`,
			`pr operations:      ${pullRequestOperations.map((operation) => `${operation.id} (${operation.effect})`).join(", ")}`,
			`worktree operations: ${worktreeOperations.map((operation) => `${operation.id} (${operation.effect})`).join(", ")}`,
			`probe operations:   ${probeOperations.map((operation) => `${operation.id} (${operation.effect})`).join(", ")}`,
			`checks:             ${checkCommands.map((check) => `${check.name} (${check.effect}${check.hostLoad === HostLoad.Light ? "" : `, ${check.hostLoad}`})`).join(", ")}`,
			`health checks:      ${checks.length ? checks.map((check) => check.id).join(", ") : "(none registered yet)"}`,
			`health fixes:       ${fixes.length ? fixes.map((fix) => fix.id).join(", ") : "(none registered yet)"}`,
			"",
		].join("\n")
	)

	return 2
}
