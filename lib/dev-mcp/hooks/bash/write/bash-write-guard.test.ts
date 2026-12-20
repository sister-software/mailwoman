// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The refused set and admitted set define this interface. The admitted set determines whether ordinary commands remain usable, since a guard that refuses ordinary work gets switched off. The first version refused
 *   55 of 56 commands from a working session.
 */

import { fileURLToPath } from "@mailwoman/core/module/file-url"
import { repoRootPath } from "@mailwoman/core/paths"
import { describe, expect, it } from "vitest"

import { ANTIGRAVITY_GUIDANCE_TOOLS, judgeCommand } from "#dev-mcp/hooks/bash/write/rules"
import { runHook } from "#dev-mcp/test/hook-harness"

const HOOK = fileURLToPath(import.meta.resolve("#dev-mcp/hooks/bash/write/guard"))
const REPO_ROOT = repoRootPath().replace(/\/$/u, "")

function refusalFor(command: string): string | null {
	return judgeCommand(command, REPO_ROOT, REPO_ROOT)?.reason ?? null
}

function guidanceFor(command: string): string | null {
	return judgeCommand(command, REPO_ROOT, REPO_ROOT)?.guidance ?? null
}

describe("bash-write-guard: the direct spellings of a file edit", () => {
	it.each([
		["a python heredoc", `cd ${REPO_ROOT} && python3 - <<'PY'\nprint("x")\nPY`],
		["a heredoc writing a module", `cat > packages/core/lib/repo/workspaces.ts <<'TS'\nexport const x = 1\nTS`],
		["sed in place", `sed -i 's|old|new|' packages/tile-worker/wrangler.toml`],
		["sed in place, long flag", `sed --in-place 's/a/b/' AGENTS.md`],
		["sed in place behind a directory change", `cd packages/core && sed -i.bak 's/a/b/' package.json`],
		["awk in place", `awk -i inplace '{print}' AGENTS.md`],
		["sort over its input", `sort -o AGENTS.md AGENTS.md`],
		["an inline node write", `node -e "require('fs').writeFileSync('AGENTS.md', 'x')"`],
		["an inline node copy", `node -e "require('fs').cpSync('/tmp/x','AGENTS.md')"`],
		["an inline python copy", `python3 -c "import shutil; shutil.copy('/tmp/x','AGENTS.md')"`],
		["a redirect into the repository", `echo "{}" > packages/core/tsconfig.json`],
		["an append into the repository", `echo "rule" >> .gitignore`],
		["a numbered redirect into the repository", `yarn compile 2> packages/core/errors.log`],
		["a clobbering redirect", `echo x >| AGENTS.md`],
		["a redirect whose target this hook cannot read", `echo x > "$OUT/AGENTS.md"`],
		["an unadmitted command", `curl -o AGENTS.md https://example.com/x`],
		["a writer behind a wrapper", `env sed -i 's/a/b/' AGENTS.md`],
		["a writer behind xargs", `git ls-files '*.md' | xargs sed -i 's/a/b/'`],
		["a writer behind find", `find packages -name '*.toml' -exec sed -i 's/a/b/' {} \\;`],
		["find deleting", `find packages/core/lib -name '*.ts' -delete`],
		["a writer inside a command substitution", `echo $(sed -i 's/a/b/' AGENTS.md)`],
		["a writer after a single ampersand", `true & sed -i 's/a/b/' AGENTS.md`],
		["a writer in a conditional head", `if sed -i 's/a/b/' AGENTS.md; then echo ok; fi`],
		// A real brace group still opens a command, because bash's own rule is that `{` opens
		// one only Whitespace after the brace marks the boundary where the segmenter now splits.
		["a writer inside a brace group", `{ sed -i 's/a/b/' AGENTS.md; }`],
		["a writer after an apostrophe in prose", `echo "don't" && sed -i 's/a/b/' AGENTS.md`],
		["git restoring the whole tree", `git restore .`],
		["git restoring the tree from its root", `git -C /tmp/x restore :/`],
		["git restoring a glob", `git restore 'packages/*/package.json'`],
		["git checkout over a pathspec", `git checkout -- packages/core`],
		["popping the stash", `git stash pop`],
		["applying a stash entry", `git stash apply 0f4c6a668db23aa251b8d462398d8780105ca9f0`],
		// The stack is shared across every worktree, so the entry at the top is as likely to be another session's.
		["dropping the stash with no index", `git stash drop`],
		["dropping the stash by SHA rather than index", `git stash drop 0f4c6a668db23aa251b8d462398d8780105ca9f0`],
		["git config writing a manifest", `git config -f packages/core/package.json foo.bar baz`],
		["npm rewriting a manifest", `npm pkg set scripts.evil=x`],
		["yarn running an arbitrary program", `yarn dlx replace-in-file a b AGENTS.md`],
		["yarn running a script through node", `yarn node scripts/rewrite.js`],
		["vitest rewriting snapshots", `yarn vitest run -u packages/core`],
		["a copy into the repository", `cp /tmp/x AGENTS.md`],
		["a removal inside the repository", `rm -rf packages/core/lib`],
		["a removal escaping derived output through a parent", `rm -rf packages/core/out/../lib`],
		["a removal whose target this hook cannot read", `rm -rf "$TARGET"`],
		["a removal of the pinned yarn binary", `rm .yarn/releases/yarn-4.18.0.cjs`],
		["a removal naming one derived path and one tracked path", `rm -rf packages/core/out packages/core/lib`],
		["a copy into derived output", `cp /tmp/x packages/core/out/index.js`],
		["tee into the repository", `yarn compile | tee packages/core/build.log`],
	])("refuses %s", (_label, command) => {
		expect(refusalFor(command)).not.toBeNull()
	})

	it("names the command it did not admit", () => {
		expect(refusalFor(`curl -sS https://example.com`)).toContain("`curl`")
	})

	it("reads a removal's derived status below the repository root, for a checkout under a scratchpad directory", () => {
		const root = "/tmp/session/scratchpad/clone"

		expect(judgeCommand(`rm -rf packages/core/lib`, root, root)).not.toBeNull()
		expect(judgeCommand(`rm -rf packages/core/out`, root, root)).toBeNull()
		expect(judgeCommand(`rm -rf scratchpad/notes`, root, root)).toBeNull()
	})
})

describe("bash-write-guard: a Modal launch this shell could kill", () => {
	// Both spellings have cost a training run.
	// `timeout 600 modal run -d …` killed the v3.0.0 span-head probe at step ~1000 of 2000
	// on 2026-07-15 with no checkpoint written; `run_in_background` on `modal run -d …`
	// was stopped by the host's memory guard on 2026-09-09 and Modal cancelled the
	// input at step 21,000 of 60,000, last save at 20,000.
	it.each([
		["a detached launch", `modal run -d launch/app.py --config x.yaml`],
		["a detached launch, long flag", `modal run --detach launch/app.py --config x.yaml`],
		["a timed launch", `timeout 600 modal run -d launch/app.py --config x.yaml`],
		["a timed Modal command with no detach", `timeout 200 modal run launch/app.py::audit`],
		["a detached launch behind a directory change", `cd launch && modal run -d app.py`],
	])("refuses %s", (_label, command) => {
		expect(refusalFor(command)).not.toBeNull()
	})

	it("explains process ownership rather than the Write tool", () => {
		const command = `modal run -d launch/app.py --config x.yaml`

		expect(guidanceFor(command)).toContain("launch.run.ts start")
		expect(guidanceFor(command)).not.toContain("Edit tool")
	})

	it("still points a file-write refusal at the Write tool", () => {
		expect(guidanceFor(`sed -i 's/a/b/' AGENTS.md`)).toContain("Edit tool")
	})

	it("substitutes harness-specific tool names when options.tools is passed", () => {
		const editGuidance = judgeCommand(`sed -i 's/a/b/' AGENTS.md`, REPO_ROOT, REPO_ROOT, {
			tools: ANTIGRAVITY_GUIDANCE_TOOLS,
		})?.guidance

		expect(editGuidance).toContain("`edit_file`")
		expect(editGuidance).toContain("`write_file`")

		const timeoutGuidance = judgeCommand(`timeout 60 node x.ts`, REPO_ROOT, REPO_ROOT, {
			tools: ANTIGRAVITY_GUIDANCE_TOOLS,
		})?.guidance

		expect(timeoutGuidance).toContain("WaitMsBeforeAsync")
		expect(timeoutGuidance).toContain("`schedule`")
	})

	it("explains removal rather than the Write tool", () => {
		const guidance = guidanceFor(`rm -rf packages/core/lib`)

		expect(guidance).toContain("git rm")
		expect(guidance).not.toContain("Edit tool")
	})
})

describe("bash-write-guard: a node script under a shell timeout", () => {
	it.each([
		["a timed wait script", `timeout 570 node packages/mailwoman/tools/dev-tools/wait.run.ts`],
		["a timed script with a kill-after flag", `timeout -k 5 60 node x.ts`],
		["a timed script behind an assignment", `FOO=1 timeout 60 node x.ts`],
		["a timed script behind env assignment", `env FOO=1 timeout 60 node x.ts`],
		["a timed script by absolute path", `/usr/bin/timeout 60 /usr/bin/node x.ts`],
		["a timed script behind a directory change", `cd packages/core && timeout 60 node x.ts`],
	])("refuses %s", (_label, command) => {
		expect(refusalFor(command)).not.toBeNull()
		expect(guidanceFor(command)).toContain("run_in_background")
	})

	it("evaluates pathological wrapper prefixes in linear time without backtracking", () => {
		const adversarial = `${"-/env\t".repeat(40)}node x.ts`
		const started = performance.now()

		refusalFor(adversarial)
		expect(performance.now() - started).toBeLessThan(200)
	})

	it.each([
		["an untimed script", `node x.ts`],
		["a script whose own flag carries a deadline", `node x.ts --timeout 570`],
	])("admits %s", (_label, command) => {
		expect(refusalFor(command)).toBeNull()
	})
})

describe("bash-write-guard: GitHub mutations owned by the development MCP", () => {
	it.each([
		["creating an issue", `gh issue create --title "Feature" --body "Body"`],
		["creating an upstream issue", `gh issue create --repo whosonfirst-data/whosonfirst-data --title "T"`],
		["editing an issue", `gh issue edit 2365 --body "Body"`],
		["editing an upstream issue", `gh issue edit 2282 --repo whosonfirst-data/whosonfirst-data --body "Body"`],
		["commenting on an issue", `gh issue comment 2365 --body "Comment"`],
		[
			"commenting on a sister-software issue",
			`gh issue comment 2365 --repo sister-software/mailwoman --body "Comment"`,
		],
		["commenting on another sister-software repo", `gh issue comment 12 --repo Sister-Software/other --body "Comment"`],
		[
			"commenting on a mailwoman org issue",
			`gh issue comment 12 -R mailwoman/whosonfirst-data-admin-us --body "Comment"`,
		],
		["commenting with an unreadable variable repo", `gh issue comment 2282 --repo "$REPO" --body "Comment"`],
		[
			"commenting with a mixed external and owned repo flag",
			`gh issue comment 2282 --repo whosonfirst-data/whosonfirst-data --repo sister-software/mailwoman --body "Comment"`,
		],
		["creating a pull request", `gh pr create --title "Feature" --body "Body"`],
		["editing a pull request", `gh pr edit 2366 --body "Body"`],
		["commenting on a pull request", `gh pr comment 2366 --body "Comment"`],
		["creating a pull request naming this repository", `gh pr create --repo sister-software/mailwoman --title "F"`],
	])("refuses %s", (_label, command) => {
		expect(refusalFor(command)).not.toBeNull()
		expect(guidanceFor(command)).toContain("mwdev_issue")
		expect(guidanceFor(command)).toContain("mwdev_pull_request")
	})

	it.each([
		["viewing an issue", `gh issue view 2365`],
		["closing an issue", `gh issue close 2365`],
		[
			"commenting on an external issue via --repo",
			`gh issue comment 2282 --repo whosonfirst-data/whosonfirst-data --body "Status"`,
		],
		[
			"commenting on an external issue via --repo=",
			`gh issue comment 2282 --repo=whosonfirst-data/whosonfirst-data --body "Status"`,
		],
		[
			"commenting on an external issue via -R",
			`gh issue comment 117 -R whosonfirst/whosonfirst-properties --body-file /tmp/note.md`,
		],
		[
			"commenting on an external issue with host prefix",
			`gh issue comment 2282 --repo github.com/whosonfirst-data/whosonfirst-data --body "Status"`,
		],
		["viewing a pull request", `gh pr view 2366`],
		["watching checks", `gh pr checks 2366 --watch`],
		["merging a pull request", `gh pr merge 2366 --squash`],
		["reading a workflow run", `gh run view 36142066728`],
		[
			"creating a pull request upstream",
			`gh pr create --repo whosonfirst-data/whosonfirst-data-admin-gb --base master`,
		],
		["commenting on an upstream pull request", `gh pr comment 12 -R whosonfirst-data/whosonfirst-data-admin-gb`],
	])("still admits %s", (_label, command) => {
		expect(refusalFor(command)).toBeNull()
	})
})

describe("bash-write-guard: the work a session actually does", () => {
	it.each([
		["a build whose log lands outside the repository", `{ yarn compile; echo "EXIT=$?"; } > /tmp/compile.log 2>&1`],
		["a test run", `yarn vitest run packages/core --reporter dot 2>&1 | tail -5`],
		["a search", `grep -rn "readPackageJSON" --include="*.ts" packages | head -20`],
		["a probe that prints", `node -e "console.log(require('./package.json').version)"`],
		["a module probe that prints", `node --input-type=module -e "import x from './a.ts'; console.log(x)"`],
		["a probe writing to stdout", `node -e "process.stdout.write('hi')"`],
		// oxlint-disable-next-line mailwoman/prefer-home -- a fixture command string rather than this file reading git state.
		["git staging", `git add -A && git status --porcelain`],
		// A patch is an artifact the author produced and can dry-run.
		// It preserves the target when the context doesn't match.
		// It also applies a bulk deletion without requiring every removed line to be retyped.
		["applying a patch", `git apply /tmp/prune.patch`],
		["dry-running a patch", `git apply --check /tmp/prune.patch`],
		["a formatter over its own inputs", `npx oxfmt .`],
		["the formatter writing its derivation", `yarn oxfmt --write packages/core/lib/env.ts`],
		["the linter applying its own fixes", `yarn oxlint --fix packages/core/lib`],
		["the linter applying its own fixes, bare", `oxlint --fix packages/core/lib`],
		["a compiler emitting into out/", `yarn compile`],
		["discarding output", `git fetch origin main -q 2>/dev/null`],
		["sed in its reading spelling", `sed -n '10,20p' AGENTS.md`],
		["a pipeline of readers", `git ls-files '*.ts' | xargs wc -l | sort -rn | head -5`],
		["a loop over admitted commands", `for f in a b c; do wc -l "$f"; done`],
		["a subshell group piped into a reader", `(git diff --name-only HEAD; git diff --cached --name-only) | sort -u`],
		["process substitution as an argument", `comm -12 <(sort /tmp/a.txt) /tmp/b.txt`],
		["reading the stash", `git stash list`],
		["git restoring a named file", `git restore packages/core/lib/env.ts`],
		["git restoring a named file in another checkout", `git -C /tmp/x restore data/gazetteer/wof-build-manifest.json`],
		// This command writes no file.
		// The standing rule requires clearing an entry after restoration.
		// The explicit index is the condition: it is what stops a bare `drop` from
		// silently taking another session's `stash@{0}`.
		["dropping a named stash entry", `git stash drop stash@{0}`],
		["dropping a named stash entry further down the stack", `git stash drop stash@{12}`],
		// A brace glued to a word is part of that word. The splitter would read each example as two segments, with the second
		// The next segment started with a digit. The guard refused the read-only command with
		// "`1` isn't on the admitted command list".
		// oxlint-disable-next-line mailwoman/prefer-home -- a fixture command string rather than this file reading git state.
		["a reflog selector", `git rev-parse HEAD@{1}`],
		// oxlint-disable-next-line mailwoman/prefer-home -- a fixture command string rather than this file reading git state.
		["an upstream selector", `git log @{upstream}..HEAD --oneline`],
		["a brace expansion", `wc -l packages/core/lib/{env,paths}.ts`],
		["switching branch", `git checkout -b feature/x`],
		["a conditional", `if test -f AGENTS.md; then head -1 AGENTS.md; fi`],
		["a scratch directory", `mkdir -p /tmp/scratch && rm -rf /tmp/scratch`],
		// A directory has no content for the symbol precheck to read.
		// Git also leaves empty directories untracked.
		// The hook admits this path inside the tree while it refuses other path writers.
		["a directory inside the tree", `mkdir -p packages/mailwoman/tools/dev-tools/codex`],
		["the state directory a linked session writes", `mkdir -p .claude/state`],
		["unlinking the issue at task close-out", `rm -f .claude/state/linked-issue`],
		["clearing the temporary Worker wrangler dev wrote", `rm -rf packages/earth/.wrangler/tmp`],
		["clearing the private package's build output", `rm -rf lib/out`],
		[
			"removing a declaration map the compiler orphaned",
			`rm -f lib/out/lib/repo-health/checks/module-surface.d.ts.map`,
		],
		["removing a build cache", `rm packages/core/tsconfig.tsbuildinfo`],
		// Git tracks no path under `scratchpad/`, so a removal there discards only scratch work.
		["removing a stale scratchpad document", `rm scratchpad/2026-08-21-coverage-miss-decomposition.md`],
		["removing a dated scratchpad directory", `rm -rf scratchpad/2026-08-21`],
		["removing a dependency install before a clean install", `rm -rf node_modules && yarn install`],
		["clearing build output by absolute path", `rm -rf ${REPO_ROOT}/packages/core/out`],
		["a copy out of the repository", `cp AGENTS.md /tmp/`],
		["a log captured through tee outside the tree", `yarn compile 2>&1 | tee /tmp/compile.log`],
		["a timeout around a test run", `timeout 600 yarn test`],
		["this repository's operator CLI", `yarn mwops health all`],
		["a short Modal command with no detach and no timeout", `modal run launch/app.py::sync_v540`],
		["a Modal volume read", `modal volume ls mailwoman-training /output-v540/checkpoints`],
		[
			"the detached launcher itself",
			`node packages/mailwoman/tools/dev-tools/host/launch-detached.run.ts --log /tmp/r.log -- modal run -d x.py`,
		],
		["a release checksum", `sha256sum /tmp/package.tgz`],
		["a database probe", `sqlite3 /tmp/wof.db 'select count(*) from place'`],
		["an archive extracted into a scratch directory", `unzip -o -q /tmp/report.zip -d /tmp/report`],
		["an environment assignment", `MAILWOMAN_DATA_ROOT=\${HOME}/data yarn test`],
		// A quoted value used to split the assignment into two words, so the head became
		// the quote placeholder and the `quoted` refusal — a word absent from the input,
		// for a command admitted the moment the quotes came off.
		// A value with `$PWD` or a space requires quoting in ordinary shell syntax.
		["an environment assignment with a quoted value", `MAILWOMAN_DATA_ROOT="/srv/mailwoman-data/x" yarn test`],
		["a quoted PATH before a node script", `PATH="$PWD/node_modules/.bin:$PATH" node config/vale/check-rules.ts`],
		// A quote nested inside another kind of quote.
		// The pair must be read as one span.
		// Mis-pairing it leaves a stray delimiter that swallows the rest of the command.
		// The head then comes from inside the `-e` script.
		["a grep pattern quoting a JSON key", `grep -rc '"spliterator": "^6.5.0"' package.json packages/*/package.json`],
		[
			"that grep before a multi-line node probe",
			`grep -rc '"spliterator": "^6.5.0"' package.json\nnode --input-type=module -e "\nconst { smartSnakeCase } = await import('spliterator')\nconsole.log(smartSnakeCase('x'))\n" 2>&1 | tail -6`,
		],
		["a redirect after changing directory", `cd /tmp && echo hi > probe.txt`],
		["a home-relative redirect", `echo x > ~/notes.txt`],
		// `\b` ends a word at a hyphen, so the arbitrary-program rule read this check's
		// own name as `yarn node …` and refused a read-only guard.
		// The subcommand has to be a whole argument.
		["a health check whose name starts with a refused subcommand", `yarn mwops health node-modules-reacharound`],
		["a script whose name starts with a refused subcommand", `yarn exec-plan --dry-run`],
		["a compressed-size report on the data root", `compsize -x /mnt/mw/db`],
		["a disk-usage report on the data root", `du -sh /mnt/mw/corpus`],
		["a Google Docs plugin command", `gdocs readonly read doc-id`],
		["a Google Drive plugin command", `gdrive readonly ls`],
		["a Google Slides plugin command", `gslides --version`],
		["a Codex CLI MCP verification query", `codex exec "find all the Chinese restaurants in London"`],
	])("admits %s", (_label, command) => {
		expect(refusalFor(command)).toBeNull()
	})
})

describe("bash-write-guard: the hook around the judgment", () => {
	it("answers a deny decision on stdout", () => {
		const output = runHook(HOOK, {
			hook_event_name: "PreToolUse",
			tool_name: "Bash",
			cwd: REPO_ROOT,
			tool_input: { command: `sed -i 's/a/b/' AGENTS.md` },
		})

		expect(output.hookSpecificOutput?.permissionDecision).toBe("deny")
		expect(output.hookSpecificOutput?.permissionDecisionReason).toContain("Edit tool")
	})

	it("denies a Modal launch through the adapter, with the launcher in the reason", () => {
		const output = runHook(HOOK, {
			hook_event_name: "PreToolUse",
			tool_name: "Bash",
			cwd: REPO_ROOT,
			tool_input: { command: `modal run -d launch/app.py --config x.yaml` },
		})

		expect(output.hookSpecificOutput?.permissionDecision).toBe("deny")
		expect(output.hookSpecificOutput?.permissionDecisionReason).toContain("launch.run.ts start")
	})

	it("ignores a tool that is not Bash", () => {
		const output = runHook(HOOK, {
			tool_name: "Write",
			cwd: REPO_ROOT,
			tool_input: { command: `sed -i 's/a/b/' AGENTS.md` },
		})

		expect(output.hookSpecificOutput).toBeUndefined()
	})

	it("admits an unreadable payload rather than halting the shell", () => {
		expect(runHook(HOOK, "{not json")).toEqual({})
	})
})
