// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Decides from the command text by itself whether a Bash command may run.
 *
 *   The symbol precheck hook runs only on the Write and Edit tools,
 *   so this guard steers file edits away from Bash.
 *   It also refuses Modal launches that a shell signal could cancel.
 *
 *   The guard is an allowlist because the shell accepts aliases, quoting, redirection, and heredocs.
 *   A denylist cannot cover every form.
 *
 *   It doesn't sandbox anything: an admitted program such as `node script.js` can still write any file.
 *
 *   Quoted text and heredoc bodies are removed before any decision, because their words are data.
 */

import { isAbsolute, resolvePath } from "path-ts"

/**
 * Commands that may run anywhere.
 *
 * None of them takes file content from the agent as an argument.
 * Each admitted command creates only output derived from its arguments.
 */
const ADMITTED = new Set([
	"awk",
	"aws",
	"basename",
	"cat",
	"column",
	"comm",
	// Reports mounted filesystems and writes only to stdout.
	"findmnt",
	// `compsize` reports a btrfs tree's on-disk size after compression, and writes only to stdout.
	// `du` reports the size before compression.
	"compsize",
	// ImageMagick's `convert` rasterizes an SVG into the path its last argument names,
	// for checking a diagram's layout.
	// It derives its output from its arguments like `zstd`.
	"convert",
	"date",
	"diff",
	"dirname",
	"du",
	"echo",
	"false",
	// `ffmpeg` transcodes the media file its input names into the path its last argument names,
	// and `ffprobe` reads a media file's streams and writes only to stdout.
	"ffmpeg",
	"ffprobe",
	"file",
	"find",
	// `free`, `journalctl`, `nproc` and `uptime` report host memory,
	// kernel logs (an OOM kill), cores and load.
	// A heavy job on the shared lab host is checked against them, and each writes only to stdout.
	"free",
	// `getent`, `ip`, `ping`, `tracepath`, `traceroute` and `mtr` trace why a remote host
	// doesn't answer: name resolution, the routing table and the hop where packets stop.
	// Each writes only to stdout.
	"getent",
	"grep",
	"ip",
	"lsblk",
	"mtr",
	"ping",
	"tracepath",
	"traceroute",
	"head",
	"java",
	"journalctl",
	"jq",
	"kill",
	"ls",
	"nproc",
	"paste",
	"pgrep",
	"podman",
	"podman-compose",
	"printf",
	"ps",
	"pwd",
	"readlink",
	"realpath",
	"rg",
	"sed",
	"seq",
	"set",
	"sha256sum",
	"sleep",
	"sort",
	"stat",
	"tac",
	"tail",
	"test",
	"tr",
	"tree",
	"true",
	"uniq",
	"uptime",
	"wc",
	"which",
	"xxd",
	// Recipe outputs publish zstd-compressed and no repository code compresses them,
	// so rebuilding one calls this command.
	// It derives its output from its arguments like `sha256sum`.
	"zstd",
	"gh",
	"git",
	// `mkdir` creates no file content and cannot overwrite a file.
	// Git doesn't track empty directories.
	"mkdir",
	// `cargo` builds and tests the Rust crates under `packages/mtf`.
	// Its outputs are compiled from the crate sources into `target/`.
	"cargo",
	// `elan`, `lake`, and `lean` build and verify the Lean 4 proofs under `formal/`.
	// Lake writes compiled outputs into `formal/.lake/`.
	"elan",
	"lake",
	"lean",
	// `codex` runs end-to-end MCP client verification queries against `@mailwoman/mcp`.
	"codex",
	"docker",
	"duckdb",
	// Google Workspace plugin CLIs act on remote Google Docs, Drive, and Slides resources.
	"gdocs",
	"gdrive",
	"gslides",
	"hf",
	"mailwoman",
	"modal",
	"mw",
	"mwops",
	"node",
	"npm",
	"npx",
	"ogrinfo",
	"osmium",
	"oxfmt",
	"oxlint",
	"rclone",
	"sqlite3",
	"tar",
	"tsc",
	"unzip",
	"uv",
	"uvx",
	"vale",
	"vitest",
	"wrangler",
	"yarn",
])

/**
 * Commands that write to the paths in their arguments.
 *
 * Each is admitted only when no written path lands inside the repository.
 * The value indicates whether every operand is written or only the last one.
 */
const PATH_WRITERS: Readonly<Record<string, "all" | "last">> = {
	chmod: "all",
	cp: "last",
	install: "last",
	ln: "last",
	mv: "last",
	rm: "all",
	tee: "all",
	touch: "all",
	truncate: "all",
}

/**
 * Repository paths that hold no tracked file: compiler output, installed dependencies, and scratch work.
 *
 * No tracked path matches.
 * `tsc -b` or `yarn install` restores `out`, `dist` and `node_modules`.
 *
 * `scratchpad/` holds one-off notes and scripts.
 * `scratchpad/AGENTS.md` describes those files as temporary and outside the main codebase.
 *
 * Git tracks no path there, so a removal discards only uncommitted scratch work,
 * and the hook deletes a stale document permanently.
 *
 * A build restores the three directories above.
 * A removal from `scratchpad/` stays permanent.
 *
 * `.claude/state/` holds the session's link to its GitHub issue.
 * The task-intake skill removes that link at close-out.
 *
 * `.gitignore` excludes the directory, and the development MCP rewrites the link on the next intake.
 *
 * `.wrangler/` holds Wrangler's local state and the temporary Worker it writes for `wrangler dev`.
 * `.gitignore` excludes it, and the next `wrangler` run recreates it.
 *
 * `.yarn/` is excluded because it holds the tracked yarn binary.
 *
 * Only {@link REMOVER} gets this exemption.
 * The hook can remove these paths safely, but a hand-written file such as
 * `out/<subpath>.d.ts` would stand in for source that doesn't exist.
 */
const DERIVED_PATH = /(?:^|\/)(?:out|dist|node_modules|scratchpad|\.claude\/state|\.wrangler)(?:\/|$)|\.tsbuildinfo$/u

const REMOVER = "rm"

/**
 * Commands that run another command.
 * The guard judges the wrapped command instead.
 */
const WRAPPERS = new Set(["command", "env", "nohup", "time", "timeout", "xargs"])

/**
 * Matches a wrapper's own argument, such as `600` in `timeout 600 yarn test` or `-n1` in `xargs -n1 wc -l`.
 */
const WRAPPER_ARGUMENT = /^(?:-|\d)/u

/**
 * The advice for the two Modal launch refusals.
 */
const DETACHED_LAUNCH_GUIDANCE =
	"Launch training with `node packages/mailwoman/tools/training/launch/launch.run.ts start --config <yaml> " +
	"--commercial`, which " +
	"runs the preflight on the host, starts a detached sandbox and exits, so no signal aimed at this shell can reach the " +
	"run. Read it with `launch.run.ts status <run key>` or `logs <run key>`, and resume a stopped run with " +
	"`restart <run key>`, which continues from the run's last save."

/**
 * The advice for a {@link REMOVER} refusal.
 */
const REMOVAL_GUIDANCE =
	"Removing DERIVED output is admitted: a path under `out/`, `dist/`, `node_modules/`, `scratchpad/`, " +
	"`.claude/state/` or `.wrangler/`, or a `*.tsbuildinfo`, read " +
	"after any `..` is resolved. Anything else inside the repository is tracked or is someone's scratch file — remove a " +
	"tracked path with `git rm`, so the index and the worktree agree. A target this hook cannot read, such as one behind " +
	"a variable, is never derived; name the path in full."

/**
 * The replacement for GitHub issue and pull-request mutations owned by the development MCP.
 */
const GITHUB_MUTATION_GUIDANCE =
	"Use `mwdev_issue` for issue creation, edits, task updates, and comments. Use `mwdev_pull_request` for pull-request " +
	"creation, edits, and comments. Those tools Vale-check prose, preserve the issue's marker-owned task list, require " +
	"the closing issue when creating a pull request, and start CI monitoring. Other `gh` operations remain available."

/**
 * Tool names interpolated into shell refusal guidance for a specific agent harness.
 */
export interface CommandGuidanceTools {
	editTool: string
	writeTool: string
	backgroundCommand: string
	waitTool: string
}

/**
 * Default refusal guidance tool names for Claude Code.
 */
export const CLAUDE_GUIDANCE_TOOLS: CommandGuidanceTools = {
	editTool: "the Edit tool",
	writeTool: "the Write tool",
	backgroundCommand: "`run_in_background`",
	waitTool: "the Monitor tool with an until-loop",
}

/**
 * Refusal guidance tool names for Antigravity.
 */
export const ANTIGRAVITY_GUIDANCE_TOOLS: CommandGuidanceTools = {
	editTool: "`edit_file`",
	writeTool: "`write_file`",
	backgroundCommand: "`run_command` with `WaitMsBeforeAsync` and `NotificationTimeoutSeconds`",
	waitTool: "`schedule`",
}

/**
 * Optional configuration for {@link judgeCommand}.
 */
export interface JudgeCommandOptions {
	tools?: CommandGuidanceTools
}

function buildDefaultGuidance(tools: CommandGuidanceTools): string {
	return (
		`Use ${tools.editTool} for a change to an existing file and ${tools.writeTool} for a new one. Those tools carry ` +
		"the symbol precheck, which identifies an existing home before a duplicate is written; a shell edit skips it. " +
		"Reading, searching, git, the toolchain and a file written outside the repository are all admitted — the admitted " +
		"list is `ADMITTED` in lib/dev-mcp/hooks/bash/write/rules.ts, and adding a command there is a normal change. A " +
		"redirect target this hook cannot read, such as one behind a variable, counts as inside the repository; specify " +
		"the path in full."
	)
}

function buildNodeTimeoutGuidance(tools: CommandGuidanceTools): string {
	return (
		`Run a long \`node\` command with ${tools.backgroundCommand}, which notifies the session when it exits. To wait ` +
		`for a condition, use ${tools.waitTool}. A script that needs a deadline takes one as a flag and enforces it ` +
		"itself, so it can report what it saw before exiting."
	)
}

const OWNED_GITHUB_ORGS = new Set(["sister-software", "mailwoman"])
const GITHUB_REPO_SPEC = /^(?:[A-Za-z0-9.-]+\.[A-Za-z0-9.-]+\/)?(?<owner>[A-Za-z0-9_.-]+)\/(?<name>[A-Za-z0-9_.-]+)$/u

/**
 * Returns whether a `gh` command segment explicitly targets a repository outside our GitHub organizations.
 */
function targetsExternalGitHubOrg(segment: string): boolean {
	const matches = [...segment.matchAll(/(?:^|\s)(?:--repo(?:=|\s+)|-R(?:=|\s+))(?<repo>\S+)/gu)]

	if (!matches.length) return false

	// Every explicit repo flag must point outside our organizations so a later flag cannot override an earlier one.
	return matches.every((match) => {
		const parsed = GITHUB_REPO_SPEC.exec(match.groups?.["repo"] ?? "")
		const owner = parsed?.groups?.["owner"]

		if (!owner) return false

		return !OWNED_GITHUB_ORGS.has(owner.toLowerCase())
	})
}

/**
 * Forms of an admitted command that the guard refuses.
 *
 * Each rule matches a shell wrapper (`wrapper`) or a regex tested against the segment (`pattern`).
 * A rule without `guidance` uses {@link buildDefaultGuidance}.
 */
const REFUSED_SPELLINGS: ReadonlyArray<{
	head: string
	wrapper?: string
	pattern?: RegExp
	unless?: (segment: string) => boolean
	because: string
	guidance?: string | ((tools: CommandGuidanceTools) => string)
}> = [
	{
		head: "modal",
		// `-d` marks a run meant to outlive the shell.
		// A short `modal run` without it stays admitted.
		pattern: /(?:^|\s)run\b[^\n]*(?:\s-d\b|\s--detach\b)/u,
		because:
			"`modal run -d` from Bash leaves the client in this shell's process group, and killing the client cancels the remote run",
		guidance: DETACHED_LAUNCH_GUIDANCE,
	},
	{
		head: "modal",
		// Every timed Modal command is refused, because the expiry kills the client.
		wrapper: "timeout",
		because: "a shell `timeout` kills the `modal` client when it expires, which cancels whatever it was running",
		guidance: DETACHED_LAUNCH_GUIDANCE,
	},
	{
		head: "node",
		// A `timeout` wrapper anywhere in the command prefix runs the script under a shell deadline.
		wrapper: "timeout",
		because:
			"a shell `timeout` around `node` kills the script at the deadline without letting it report or clean up, and a wait script under it blocks the session for the whole deadline",
		guidance: buildNodeTimeoutGuidance,
	},
	{
		head: "gh",
		pattern: /(?:^|\s)issue\s+(?:create|edit)\b/u,
		because: "the development MCP owns this GitHub issue mutation",
		guidance: GITHUB_MUTATION_GUIDANCE,
	},
	{
		head: "gh",
		// `mwdev_issue` owns issue comments for our own organizations (`sister-software` and `mailwoman`).
		// Comments targeting an external repository via `--repo` or `-R` remain admitted.
		pattern: /(?:^|\s)issue\s+comment\b/u,
		unless: targetsExternalGitHubOrg,
		because: "the development MCP owns this GitHub issue mutation",
		guidance: GITHUB_MUTATION_GUIDANCE,
	},
	{
		head: "gh",
		// `mwdev_pull_request` opens pull requests in this repository only.
		// A `--repo` or `-R` naming another repository, such as an upstream data fork, is admitted.
		pattern:
			/^(?![^\n]*(?:\s--repo[=\s]+|\s-R\s+)(?!sister-software\/mailwoman(?:\s|$)))[^\n]*?(?:^|\s)pr\s+(?:create|edit|comment)\b/u,
		because: "the development MCP owns this GitHub pull-request mutation",
		guidance: GITHUB_MUTATION_GUIDANCE,
	},
	{ head: "sed", pattern: /(?:^|\s)(?:-[a-zA-Z]*i|--in-place)/u, because: "`sed` in place edits a file" },
	{ head: "sort", pattern: /(?:^|\s)(?:-[a-zA-Z]*o\b|--output)/u, because: "`sort` with an output flag overwrites" },
	{ head: "awk", pattern: /(?:^|\s)-i\s+inplace/u, because: "`awk -i inplace` edits a file" },
	{
		head: "find",
		pattern: /(?:^|\s)-(?:exec|execdir|delete)\b/u,
		because: "`find` is running a command over its hits",
	},
	{
		head: "git",
		// Only forms that overwrite the working tree are refused.
		// `stash list`, `stash show` and a branch `checkout` stay admitted.
		//
		// `git stash drop` is admitted only with an explicit `stash@{N}`.
		// The stash stack is shared by every worktree, so a bare drop could remove another session's entry.
		//
		// `git apply` stays admitted.
		// A patch fails when its context doesn't match, rather than overwriting files.
		// It can also apply a large mechanical change exactly.
		//
		// `git restore` is admitted when it names files, so an agent can discard a
		// change its own command wrote to a tracked file.
		// A pathspec covering the tree (`.`, `:/`, a glob) is refused, because it would
		// also discard other sessions' uncommitted work.
		// A quoted or variable argument arrives masked as `QUOTED` or `$VAR`,
		// so the hook cannot read it and refuses it the same way.
		pattern:
			/(?:^|\s)(?:restore\b[^\n]*(?:\s\.(?:\/)?(?=\s|$)|\s:\/|[*?[]|QUOTED|\$)|stash\s+(?!list\b|show\b|drop\s+stash@\{\d+\}\s*$)|checkout\s+[^\n]*--\s)/u,
		because: "this `git` subcommand overwrites the working tree",
	},
	{ head: "git", pattern: /(?:^|\s)config\s+-f/u, because: "`git config -f` writes an arbitrary file" },
	{ head: "npm", pattern: /(?:^|\s)pkg\s+set\b/u, because: "`npm pkg set` writes a manifest" },
	// The subcommand must be a whole argument.
	// A `\b` boundary would also match `node-modules-…`.
	{
		head: "yarn",
		pattern: /(?:^|\s)(?:dlx|exec|node)(?=\s|$)/u,
		because: "`yarn` is running an arbitrary program",
	},
	{ head: "npx", pattern: /(?:^|\s)-{1,2}y(?:es)?\b/u, because: "`npx -y` fetches and runs an unreviewed package" },
	{ head: "vitest", pattern: /(?:^|\s)(?:-u\b|--update\b)/u, because: "`vitest -u` rewrites snapshots" },
	{ head: "yarn", pattern: /(?:^|\s)vitest\b[^\n]*(?:\s-u\b|--update\b)/u, because: "`vitest -u` rewrites snapshots" },
	// `oxlint --fix` and `oxfmt --write` stay admitted because they derive their output from the rules.
	// A snapshot update is refused because it replaces the assertion with whatever the code produced.
]

/**
 * Matches an inline script call that reaches the filesystem or spawns a process.
 *
 * An inline `-e` or `-c` script may print, but a write inside one counts as an edit.
 */
const INLINE_WRITE =
	/(?:writeFile|appendFile|createWriteStream|openSync|cpSync|renameSync|rmSync|unlinkSync|mkdirSync|execSync|spawnSync|shutil\.|os\.system|subprocess\.)/u

/**
 * Matches a heredoc that feeds an interpreter its script.
 *
 * The pattern excludes `<<<`, which is a here-string.
 */
const INTERPRETER_HEREDOC = /<<(?!<)-?\s*['"]?[A-Za-z_]/u

/**
 * Matches a redirect and its target, including `&>` and a numbered descriptor.
 *
 * A descriptor duplication such as `2>&1` yields no target.
 */
const REDIRECT = /(?:&|\d)?>>?\|?\s*(?:&[\d-]|(?<target>[^\s;|&<>]*))/gu

/**
 * Shell grammar words that precede a command.
 *
 * A loop header's word list is data.
 * The guard drops body keywords and judges the word after them.
 */
const LOOP_HEADER = /^(?:for|select)\s+\w+\s+in\b/u
const CONTROL_FLOW_WORDS = new Set(["do", "done", "then", "elif", "else", "fi", "esac", "while", "until", "if", "case"])

/**
 * Replaces heredoc bodies and quoted spans with placeholders.
 *
 * All three quote kinds are matched in one pass so the earliest quote wins.
 * Separate passes would
 * let the apostrophe in `don't` pair with a later quote.
 */
function withoutQuotedText(command: string): string {
	return (
		command
			.replaceAll(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[\s\S]*?^\t*\2$/gmu, " HEREDOC ")
			// A placeholder stays glued to a preceding character, so `path="$PWD/bin" node x.ts` keeps
			// one assignment word. The glued character mustn't be a quote, or it would consume an
			// opening delimiter and mispair every later quote.
			.replaceAll(/([^\s'"`]?)(?:'[^']*'|"(?:[^"\\]|\\.)*"|`[^`]*`)/gu, (_match, glued: string) =>
				glued ? `${glued}QUOTED` : " QUOTED "
			)
	)
}

/**
 * Returns each command in the text with its head word and stripped wrappers.
 *
 * A command substitution becomes a command of its own.
 */
function commandSegments(stripped: string): Array<{ head: string; segment: string; wrappers: readonly string[] }> {
	const found: Array<{ head: string; segment: string; wrappers: readonly string[] }> = []

	const expanded = stripped
		// A braced expansion stays glued to its word, so `FOO=${home}/data` remains one assignment.
		.replaceAll(/\$\{[^}]*\}/gu, "$VAR")
		// Redirects are removed so `2>&1` doesn't split on `&`. Their targets are checked later
		// against the unmasked text.
		.replaceAll(REDIRECT, " ")
		// An opener starts a new command. A closer doesn't. Otherwise `comm -12 <(sort a) b`
		// would produce a segment headed by the filename `b`.
		//
		// A brace opens a group only when whitespace follows it. It closes one after whitespace or a separator, as in bash.
		// A brace glued to a word, as in `stash@{0}`, belongs to that word.
		.replaceAll(/\$\(|<\(|\(|\{(?=\s|$)|(?<=^|\s)\}/gu, " ; ")
		.replaceAll(")", " ")

	for (const rawSegment of expanded.split(/(?:&&|\|\||[;|&\n])/u)) {
		const segment = rawSegment.trim()

		// A loop header's word list is data.
		// The loop body starts after the next separator.
		if (!segment || LOOP_HEADER.test(segment)) continue

		let words = segment.split(/\s+/u).filter((word) => word.length)

		// Assignments, `!`, and control-flow keywords can precede the command word.
		while (
			words.length &&
			(/^[A-Za-z_][A-Za-z0-9_]*=/u.test(words[0]!) || words[0] === "!" || CONTROL_FLOW_WORDS.has(words[0]!))
		) {
			words = words.slice(1)
		}

		// A wrapper runs the command that follows its own arguments.
		const wrappers: string[] = []

		while (words.length && WRAPPERS.has(words[0]!.replace(/^.*\//u, ""))) {
			const wrapper = words[0]!.replace(/^.*\//u, "")

			const isWrapperWord =
				wrapper === "env"
					? (word: string) => WRAPPER_ARGUMENT.test(word) || /^[A-Za-z_][A-Za-z0-9_]*=/u.test(word)
					: (word: string) => WRAPPER_ARGUMENT.test(word)

			wrappers.push(wrapper)
			words = words.slice(1)

			while (words.length && isWrapperWord(words[0]!)) {
				words = words.slice(1)
			}
		}

		const head = words[0]

		if (!head || head.startsWith("-") || head.startsWith(">") || head.startsWith("<")) continue

		found.push({ head: head.replace(/^.*\//u, ""), segment, wrappers })
	}

	return found
}

/**
 * Returns the directory that relative paths resolve against, following the first literal `cd`.
 */
function workingDirectory(stripped: string, cwd: string): string {
	const match = stripped.match(/(?:^|[;&|]\s*)cd\s+(?<target>[^\s;|&]+)/u)
	const target = match?.groups?.["target"]

	if (!target || target.includes("$")) return cwd

	return isAbsolute(target) ? target : resolvePath(cwd, target)
}

/**
 * The home directory that `~` expands to.
 *
 * The hook must answer fast and never fail on an unset variable, so this reads `process.env` directly.
 */
// oxlint-disable-next-line sister-software/no-process-globals -- see above.
const HOME_DIRECTORY = process.env["HOME"] ?? ""

function expandHome(path: string): string {
	return path.startsWith("~") ? `${HOME_DIRECTORY}${path.slice(1)}` : path
}

/**
 * Returns the absolute path of a target, or null when the target is a placeholder or a variable.
 *
 * `resolvePath` normalizes `..`, so `out/../lib` doesn't count as derived output.
 */
function resolveTarget(raw: string, cwd: string): string | null {
	if (!raw || raw === "QUOTED" || raw === "HEREDOC" || raw.includes("$")) return null

	const expanded = expandHome(raw)

	return isAbsolute(expanded) ? expanded : resolvePath(cwd, expanded)
}

/**
 * Returns true when a path lands inside the repository.
 *
 * An unreadable target counts as inside, so the guard refuses it.
 */
function insideRepository(raw: string, repoRoot: string, cwd: string): boolean {
	if (!raw || raw.startsWith("/dev/")) return false

	const resolved = resolveTarget(raw, cwd)

	if (!resolved) return true

	return resolved === repoRoot || resolved.startsWith(`${repoRoot}/`)
}

/**
 * Returns true when a path's part below the repository root matches {@link DERIVED_PATH}.
 *
 * The match reads the path relative to the root, so a checkout that itself sits under
 * a `scratchpad/` or `out/` directory doesn't make every file in it derived.
 * An unreadable target never counts as derived.
 */
function isDerivedPath(raw: string, repoRoot: string, cwd: string): boolean {
	const resolved = resolveTarget(raw, cwd)

	if (resolved === null) return false

	const relative = resolved.startsWith(`${repoRoot}/`) ? resolved.slice(repoRoot.length + 1) : resolved

	return DERIVED_PATH.test(relative)
}

/**
 * A command word that starts a Python interpreter or its package installer, such as `python3.12` or `pip`.
 */
const PYTHON_HEAD = /^(?:python[\d.]*|pip[\d.]*)$/u

/**
 * A refusal with its reason and the advice on what to do instead.
 */
export interface CommandRefusal {
	reason: string
	guidance: string
}

/**
 * Returns the refusal for a command, or `null` when every part of it is admitted.
 *
 * @param command The shell command as written.
 * @param repoRoot The absolute repository path, without a trailing separator.
 * @param sessionCwd The directory that relative paths resolve against before any `cd` in the command.
 * @param options Optional harness-specific guidance overrides.
 */
export function judgeCommand(
	command: string,
	repoRoot: string,
	sessionCwd: string,
	options?: JudgeCommandOptions
): CommandRefusal | null {
	const tools = options?.tools ?? CLAUDE_GUIDANCE_TOOLS
	const stripped = withoutQuotedText(command)
	const cwd = workingDirectory(stripped, sessionCwd)
	const segments = commandSegments(stripped)

	// Python isn't part of this toolchain, whatever it would do.
	// This runs first so its message is the one shown.
	if (segments.some(({ head }) => PYTHON_HEAD.test(head))) {
		return { reason: "Python is not allowed.", guidance: "Use TypeScript via Node" }
	}

	// Inline scripts and heredoc bodies were stripped above, so these checks read the raw command.
	// They apply only when an interpreter runs, so `grep -rn writeFile packages` stays admitted.
	if (segments.some(({ head }) => head === "node")) {
		if (INTERPRETER_HEREDOC.test(command)) {
			return refuse("This runs a script from a heredoc, which rewrites a file whole.", tools)
		}

		if (INLINE_WRITE.test(command)) return refuse("This inline script reaches the filesystem.", tools)
	}

	for (const { head, segment, wrappers } of segments) {
		if (head === "cd") continue

		for (const { head: refusedHead, wrapper, pattern, unless, because, guidance } of REFUSED_SPELLINGS) {
			if (head !== refusedHead) continue

			const matched = (wrapper != null && wrappers.includes(wrapper)) || (pattern != null && pattern.test(segment))

			if (matched && !unless?.(segment)) {
				const resolvedGuidance = typeof guidance === "function" ? guidance(tools) : guidance

				return refuse(`${because}.`, tools, resolvedGuidance)
			}
		}

		const writes = PATH_WRITERS[head]

		if (writes) {
			const operands = segment
				.split(/\s+/u)
				.slice(1)
				.filter((word) => word.length > 0 && !word.startsWith("-"))

			const targets = writes === "last" ? operands.slice(-1) : operands
			const guarded = head === REMOVER ? targets.filter((target) => !isDerivedPath(target, repoRoot, cwd)) : targets

			if (guarded.some((target) => insideRepository(target, repoRoot, cwd))) {
				return head === REMOVER
					? refuse("`rm` removes a repository path that is not derived output.", tools, REMOVAL_GUIDANCE)
					: refuse(`\`${head}\` writes inside the repository.`, tools)
			}

			continue
		}

		if (!ADMITTED.has(head)) return refuse(`\`${head}\` is not on the admitted command list.`, tools)
	}

	for (const match of stripped.matchAll(REDIRECT)) {
		if (insideRepository(match.groups?.["target"] ?? "", repoRoot, cwd)) {
			return refuse("This redirects output into a file inside the repository.", tools)
		}
	}

	return null
}

/**
 * Builds a refusal that uses {@link buildDefaultGuidance} unless the rule supplies its own advice.
 */
function refuse(reason: string, tools: CommandGuidanceTools, guidance?: string): CommandRefusal {
	return { reason, guidance: guidance ?? buildDefaultGuidance(tools) }
}

/**
 * The default advice attached to a Claude Code refusal.
 */
export const GUIDANCE = buildDefaultGuidance(CLAUDE_GUIDANCE_TOOLS)
