// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Debt counters for patterns not covered by a simple lint rule.
 *
 * Counts are compared against `baseline.json`.
 * Higher counts fail.
 * Lower counts warn so the baseline can be ratcheted.
 */

import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { readWorkspaceDirectories } from "@mailwoman/platform-node/repo/workspaces"
import { relative, resolvePath } from "path-ts"
import { TextSpliterator } from "spliterator"
import * as ts from "typescript/ast"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck, type RepoContext } from "#repo-health/check"
import { findDanglingLinks } from "#repo-health/checks/doc-link-targets"
import { findDuplicateShapes } from "#repo-health/checks/duplicate-exported-shape"
import { findAffixPairs } from "#repo-health/checks/export-name-affix"
import { findTestOnlyExports } from "#repo-health/checks/exports/test-only"
import { findPrivateNameShadows } from "#repo-health/checks/private-name-shadows"
import { parseContextSource, readContextSource, readContextSources } from "#repo-health/context"
import { trackedSourcePaths } from "#repo-health/tracked-sources"

export interface DebtCounters {
	/**
	 * Private functions shadowing exported names from other modules.
	 */
	privateNameShadows: number
	/**
	 * Export names that are longer affix forms of another exported name.
	 */
	exportNameAffix: number
	/**
	 * `{@link}` targets that do not exist in the repository.
	 */
	danglingDocLinks: number
	/**
	 * Exported interfaces and type aliases whose body another workspace also exports, one per site.
	 */
	duplicateExportedShapes: number
	/**
	 * Exports whose only importers are tests, outside a published package's explicit `exports` subpaths.
	 */
	testOnlyExports: number
	asNever: number
	doubleCast: number
	deepRelativeImports: number
	filterBoolean: number
	/**
	 * Non-generated, non-test source files over 1,000 lines of code.
	 *
	 * Comment and blank lines are excluded, so the count tracks what a file does
	 * rather than how its comments are laid out.
	 */
	productionFilesOver1000Lines: number
	selfPackageImports: number
	synchronousFilesystemCalls: number
	/**
	 * Raw NUL bytes in tracked TypeScript files.
	 */
	rawNULBytes: number
	/**
	 * Matches of the retired vocabulary pattern in tracked text.
	 */
	bannedVocabulary: number
	/**
	 * `stack.push(...node.children)` style manual tree walks.
	 */
	handRolledTreeWalks: number
}

/**
 * Counter names.
 */
type DebtCounterKind = Extract<keyof DebtCounters, string>

/**
 * Path to the committed debt baseline.
 */
export const BASELINE_PATH = repoRootPath("lib", "repo-health", "baseline.json")

/**
 * Repo-relative path to this file.
 */
const SELF = "lib/repo-health/checks/debt.ts"

/**
 * Maximum code lines allowed for non-generated, non-test source files.
 */
const PRODUCTION_FILE_LINE_CEILING = 1000

/**
 * Lines of a source file that contain code. {@link PRODUCTION_FILE_LINE_CEILING} bounds this count.
 *
 * A raw line count measures comment layout as much as file size.
 * This repository sets comments one sentence per line (`config/oxlint/comment-reflow`),
 * and adopting that layout took `packages/tiger/lib/class-code.ts` from 978 lines
 * to 1,088 without adding a member to its table.
 *
 * That file documents 164 Census feature-class codes in 167 lines of code.
 *
 * Block-comment state persists across lines, so a continuation line counts as comment however it begins.
 * A `//` or block marker inside a string literal counts as a comment here.
 * This undercounts a file containing one.
 *
 * The ceiling is a size heuristic.
 * A few lines either way do not move a file across 1,000.
 */
function codeLineCount(text: string): number {
	let count = 0
	let inBlock = false

	for (const rawLine of TextSpliterator.from(text)) {
		let rest = rawLine
		let code = ""

		while (rest !== "") {
			if (inBlock) {
				const end = rest.indexOf("*/")

				if (end === -1) break

				inBlock = false
				rest = rest.slice(end + 2)

				continue
			}

			const lineComment = rest.indexOf("//")
			const blockOpen = rest.indexOf("/*")

			if (blockOpen !== -1 && (lineComment === -1 || blockOpen < lineComment)) {
				code += rest.slice(0, blockOpen)
				rest = rest.slice(blockOpen + 2)
				inBlock = true

				continue
			}

			if (lineComment !== -1) {
				code += rest.slice(0, lineComment)

				break
			}

			code += rest

			break
		}

		if (code.trim() !== "") {
			count++
		}
	}

	return count
}

/**
 * Collected locations for each counter.
 */
type DebtSites = Record<DebtCounterKind, string[]>

/**
 * Aggregated counters and sites for one repository walk.
 */
interface DebtLedger {
	counters: DebtCounters
	sites: DebtSites
	root: string
}

/**
 * Increment a counter and record its site.
 */
function note(ledger: DebtLedger, name: keyof DebtCounters, site: string): void {
	ledger.counters[name]++
	ledger.sites[name].push(site)
}

/**
 * Record one AST node occurrence at its start line.
 */
function noteNode(ledger: DebtLedger, name: keyof DebtCounters, source: ts.SourceFile, node: ts.Node): void {
	const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))

	note(ledger, name, `${relative(ledger.root, source.fileName)}:${line + 1}`)
}

function emptySites(): DebtSites {
	const initialCounters = createDebtRecord()
	const keys = Object.keys(initialCounters) as DebtCounterKind[]

	return Object.fromEntries(keys.map((name): [DebtCounterKind, string[]] => [name, []])) as DebtSites
}

function createDebtRecord(): DebtCounters {
	return {
		privateNameShadows: 0,
		exportNameAffix: 0,
		danglingDocLinks: 0,
		duplicateExportedShapes: 0,
		testOnlyExports: 0,
		asNever: 0,
		doubleCast: 0,
		deepRelativeImports: 0,
		filterBoolean: 0,
		productionFilesOver1000Lines: 0,
		selfPackageImports: 0,
		synchronousFilesystemCalls: 0,
		rawNULBytes: 0,
		bannedVocabulary: 0,
		handRolledTreeWalks: 0,
	}
}

/**
 * Strip wrappers from a cast type (array/readonly/parenthesized).
 */
function unwrapTypeNode(type: ts.TypeNode): ts.TypeNode {
	if (ts.isArrayTypeNode(type)) return unwrapTypeNode(type.elementType)

	if (ts.isParenthesizedTypeNode(type)) return unwrapTypeNode(type.type)

	if (ts.isTypeOperatorNode(type) && type.operator === ts.SyntaxKind.ReadonlyKeyword) {
		return unwrapTypeNode(type.type)
	}

	return type
}

function isNeverCast(node: ts.Node): boolean {
	return ts.isAsExpression(node) && unwrapTypeNode(node.type).kind === ts.SyntaxKind.NeverKeyword
}

function isUnknownCast(node: ts.Node): node is ts.AsExpression {
	return ts.isAsExpression(node) && node.type.kind === ts.SyntaxKind.UnknownKeyword
}

function isDeepRelativeSpecifier(value: string): boolean {
	return /^(?:[.][.]\/){3}/.test(value)
}

function isSelfPackageSpecifier(value: string, packageName: string | null): boolean {
	return packageName !== null && (value === packageName || value.startsWith(`${packageName}/`))
}

/**
 * Known synchronous filesystem call names.
 */
const SYNCHRONOUS_FILESYSTEM_CALLS = new Set([
	"accessSync",
	"appendFileSync",
	"chmodSync",
	"closeSync",
	"copyFileSync",
	"cpSync",
	"existsSync",
	"globSync",
	"lstatSync",
	"mkdirSync",
	"mkdtempSync",
	"openSync",
	"readFileSync",
	"readSync",
	"readdirSync",
	"readlinkSync",
	"realpathSync",
	"renameSync",
	"rmSync",
	"rmdirSync",
	"statSync",
	"symlinkSync",
	"unlinkSync",
	"utimesSync",
	"writeFileSync",
	"writeSync",
])

/**
 * True when a node is a direct synchronous filesystem call.
 */
function isSynchronousFilesystemCall(node: ts.Node): boolean {
	if (!ts.isCallExpression(node)) return false

	if (ts.isIdentifier(node.expression)) return SYNCHRONOUS_FILESYSTEM_CALLS.has(node.expression.text)

	return (
		ts.isPropertyAccessExpression(node.expression) &&
		ts.isIdentifier(node.expression.expression) &&
		node.expression.expression.text === "fs" &&
		SYNCHRONOUS_FILESYSTEM_CALLS.has(node.expression.name.text)
	)
}

/**
 * Detect `stack.push(...node.children)` style tree-walk pushes.
 */
function isChildrenSpreadPush(node: ts.Node): boolean {
	return (
		ts.isCallExpression(node) &&
		ts.isPropertyAccessExpression(node.expression) &&
		node.expression.name.text === "push" &&
		node.arguments.some(
			(argument) =>
				ts.isSpreadElement(argument) &&
				ts.isPropertyAccessExpression(argument.expression) &&
				argument.expression.name.text === "children"
		)
	)
}

function visit(
	source: ts.SourceFile,
	ledger: DebtLedger,
	packageName: string | null,
	countSelfPackageImports: boolean
): void {
	function walk(node: ts.Node): void {
		if (isSynchronousFilesystemCall(node)) {
			noteNode(ledger, "synchronousFilesystemCalls", source, node)
		}

		if (isNeverCast(node)) {
			noteNode(ledger, "asNever", source, node)
		}

		if (ts.isAsExpression(node) && isUnknownCast(node.expression)) {
			noteNode(ledger, "doubleCast", source, node)
		}

		if (isChildrenSpreadPush(node)) {
			noteNode(ledger, "handRolledTreeWalks", source, node)
		}

		if (
			(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
			node.moduleSpecifier &&
			ts.isStringLiteral(node.moduleSpecifier) &&
			isDeepRelativeSpecifier(node.moduleSpecifier.text)
		) {
			noteNode(ledger, "deepRelativeImports", source, node)
		}

		if (
			(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
			node.moduleSpecifier &&
			ts.isStringLiteral(node.moduleSpecifier) &&
			countSelfPackageImports &&
			isSelfPackageSpecifier(node.moduleSpecifier.text, packageName)
		) {
			noteNode(ledger, "selfPackageImports", source, node)
		}

		if (
			ts.isCallExpression(node) &&
			node.expression.kind === ts.SyntaxKind.ImportKeyword &&
			node.arguments.length === 1 &&
			ts.isStringLiteral(node.arguments[0]!) &&
			isDeepRelativeSpecifier(node.arguments[0]!.text)
		) {
			noteNode(ledger, "deepRelativeImports", source, node)
		}

		if (
			ts.isCallExpression(node) &&
			node.expression.kind === ts.SyntaxKind.ImportKeyword &&
			node.arguments.length === 1 &&
			ts.isStringLiteral(node.arguments[0]!) &&
			countSelfPackageImports &&
			isSelfPackageSpecifier(node.arguments[0]!.text, packageName)
		) {
			noteNode(ledger, "selfPackageImports", source, node)
		}

		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === "filter" &&
			node.arguments.length === 1 &&
			ts.isIdentifier(node.arguments[0]!) &&
			node.arguments[0]!.text === "Boolean"
		) {
			noteNode(ledger, "filterBoolean", source, node)
		}

		node.forEachChild(walk)
	}

	walk(source)
}

/**
 * Tracked source prefixes excluded from debt counting.
 */
const UNCOUNTED = [
	// Runtime implementation files.
	"packages/platform-node/lib/fs/",
	// This checker file itself.
	SELF,
]

/**
 * A tracked TypeScript source, the files the sub-checks below also read through the context.
 */
const TYPESCRIPT_SOURCE = /\.tsx?$/u

/**
 * Regex for retired vocabulary matches.
 *
 * The family that matches `seam` exempts the ordinary words that contain it:
 * `seamer`, `seaman` and `seamount`.
 * A seamount is an undersea mountain, the commonest feature type in the GEBCO gazetteer.
 */
const BANNED_VOCABULARY =
	/(?<!\p{L})(?:[Ss]hard|SHARD)(?:s|ed|ing|S|ED|ING)?(?!\p{L})|(?<!\p{L})[A-Za-z_]*(?:[Ss]hard|SHARD)[A-Za-z_]*(?!\p{L})|(?<!\p{L})(?:[A-Za-z_]*[a-z0-9_](?=Lever|LEVER)|[A-Za-z_]*_(?=lever))?(?:[Ll]ever|LEVER)(?!ag|AG|ano|ANO|ton|TON|ock|OCK|stock|STOCK|dalsveien|DALSVEIEN|kusen|KUSEN|n\b|N\b)[A-Za-z_]*(?!\p{L})|(?<!\p{L})[A-Za-z_]*(?:[Ss]eam|SEAM)(?!er\b|ER\b|an\b|AN\b|ounts?\b|OUNTS?\b)[A-Za-z_]*(?!\p{L})|(?<!\p{L})(?<!Golden )(?:gat(?:e|es|ed|ing)|Gat(?:e|es|ed|ing)|GAT(?:E|ES|ED|ING))(?!\p{L})|(?<![\p{L}])[a-z][A-Za-z]*Gat(?:e|es|ed|ing)[A-Za-z]*(?!\p{L})|(?<!\p{L})[A-Za-z_]*_gat(?:e|es|ed|ing)_[A-Za-z_]*(?!\p{L})|(?<!\p{L})gat(?:e|es|ed|ing)_[A-Za-z_]*(?!\p{L})|(?<!\p{L})[A-Za-z_]*_gat(?:e|es|ed)(?!\p{L})|(?<!\p{L})[A-Z_]*GAT(?:E|ES|ED|ING)_[A-Z_]*(?!\p{L})|(?<!\p{L})[Cc]ut(?:s|ting)?(?!\p{L}|\s-[a-z])|(?<!\p{L})CUT(?:S|TING)?(?!\p{L})/gu

/**
 * The path ending of a fixture file: `<name>.fixture.<ext>`.
 *
 * A fixture holds data copied verbatim from a source, such as the IANA registry's language
 * codes, so the vocabulary census reads its words as identifiers and never as prose.
 */
const FIXTURE_FILE = /\.fixture\.[a-z0-9]+$/u

/**
 * Allowed path prefixes for retired-vocabulary matches, with reasons.
 */
const BANNED_VOCABULARY_ALLOWED: ReadonlyArray<readonly [prefix: string, reason: string]> = [
	[SELF, "the pattern above has to spell the words it bans"],
	["config/vale/styles/", "the Vale rules that REFUSE the word must name it"],
	[
		"packages/corpus/tools/source-register/build.ts",
		"the substitution that keeps the word out of the address-source register must name what it replaces",
	],
	[
		"lib/repo-health/checks/vocab-census.ts",
		"the ambiguous-shorthand census files a match under one of four words and must name each",
	],
	["lib/repo-health/checks/vocab-census.test.ts", "the census fixtures are lines of source quoted verbatim"],
	["config/vale/fixtures/", "Vale fixtures whose purpose is to keep failing, permanently"],
	[".claude/output-styles/", "the same refusal list, mirrored for agent replies"],
	["AGENTS.md", "carries that refusal list, plus the note recording that this family reached zero"],
	// Data and records may contain real names that must remain verbatim.
	["packages/dictionaries/data/", "libpostal dictionaries — real given names and surnames"],
	["data/", "address rows and reference tables carry real place names: Golden Gate Bridge, South Gate, Cut Bank"],
	[
		"packages/trainer/data/outcome-masks/",
		"a corpus's shared surfaces are place and feature names quoted verbatim from its rows, such as golden gate",
	],
	[
		"packages/registry/data/normalized/",
		"OurAirports airport names are external names kept verbatim: Cut Bank Municipal Airport, Seam",
	],
	[
		"packages/structures/data/facade/",
		"Arnis's tables quote Minecraft block ids and OpenStreetMap tag values verbatim: `cut_sandstone_slab`, `historic=city_gate`",
	],
	[
		"packages/structures/data/landmarks.json",
		"landmark catalog records real-world proper names verbatim: Golden Gate Bridge, Brandenburg Gate",
	],
	[
		"packages/hrt/crates/hrt-facade/tests/",
		"the parity fixtures record Arnis's own outputs verbatim, Minecraft block ids such as `cut_sandstone_slab` included",
	],
	[
		"packages/corpus/fixtures/",
		"an adapter fixture is address rows, and a street type is a common noun in its own language: " +
			"`gate` is Norwegian for street, so `Karl Johans gate` is the most ordinary address Norway has",
	],
	[
		"packages/codex/lib/gb/designators.ts",
		"an airport gate is a numbered unit an address states: `Gate 12, Terminal 2, Manchester Airport`",
	],
	[
		"packages/codex/lib/labels/street/thoroughfare-classes.ts",
		"Norwegian street type `gate` (street) in the thoroughfare classification table",
	],
	[
		"packages/codex/lib/labels/street/thoroughfare-classes.test.ts",
		"unit test covering the Norwegian street type `gate` (street)",
	],
	[
		"packages/resolver-wof-sqlite/lib/labels/street/canonical.ts",
		"Norwegian fused street-type suffix `gate` (street) in Nordic canonical street-key splitting",
	],
	[
		"packages/resolver-wof-sqlite/lib/labels/street/canonical.test.ts",
		"unit test covering Norwegian street names with `gate` (street), such as `Karl Johans gate`",
	],
	["packages/codex/lib/designators/tables.test.ts", "the test quotes that board address verbatim"],
	[
		"packages/mailwoman/tools/eval-harness/famous-places/",
		"the famous-places fixture and its builder's title list carry landmarks' real names: Brandenburg Gate",
	],
	[
		"packages/corpus/sdk/no/adapters/matrikkelen/adapter.test.ts",
		"the assertions quote the rendered form of those fixture rows, so they carry the same street types",
	],
	[
		"packages/mailwoman/tools/eval-harness/gauntlet/cases/",
		"board rows are register data and carry real building names verbatim: Kew Gate, Singapore",
	],
	["evals/", "the score ledger's rows are dated notes on committed board cases"],
	// Records cite receipts by historical path.
	// Keep those paths byte-exact.
	[
		"packages/mailwoman/tools/eval-harness/baselines.json",
		"the precision note cites a scratchpad script by its historical path",
	],
	[
		"packages/mailwoman/tools/eval-harness/specs/v2.3.0-nl-postcode.json",
		"the us.postcode revision cites its evidence receipt by historical path",
	],
	[
		"packages/mailwoman/tools/eval-harness/specs/v5.2.0-nordic.json",
		"the us.postcode revision cites its evidence receipt by historical path",
	],
	[
		"packages/mailwoman/tools/eval-harness/specs/v5.3.0-family.json",
		"the us.postcode revision cites its evidence receipt by historical path",
	],
	[
		"packages/mailwoman/tools/eval-harness/specs/v6.0.0-shipped-baseline.json",
		"the provenance note cites the v264 battery run by its historical path",
	],
	[
		"packages/neural-weights-en-us/model-card.json",
		"the card's eval history cites receipts and retired spec files by historical path",
	],
	["release.config.json", "the weights lineage cites its promotion receipts by historical path"],
	["packages/corpus/data/", "the sub-venue lexicon: an airport gate is a real sub-venue token"],
	["packages/source-register/data/", "the address-source register quotes publisher terms and place names verbatim"],
	["packages/corpus/tools/recipes/sub-venue", "sub-venue recipes name the physical gate"],
	["packages/corpus/tools/sub-venue", "sub-venue tooling names the physical gate"],
	["packages/corpus/lib/subvenue/", "the sub-venue lexicon readers name the physical gate"],
	["packages/corpus/tools/overture-subvenue.ts", "sub-venue extraction names the physical gate"],
	["packages/corpus/sdk/fetch/", "sub-venue source fetchers name the physical gate"],
	["packages/osm/taginfo.json", "the taginfo project file lists OpenStreetMap tag values verbatim: `aeroway=gate`"],
	["packages/osm/sdk/extract/subvenue.ts", "sub-venue extraction names the physical gate"],
	["packages/osm/sdk/extract/subvenue/rules.ts", "the sub-venue tag rules name the physical gate"],
	["packages/osm/sdk/extract/subvenue/subvenue.test.ts", "sub-venue extraction tests name the physical gate"],
	["packages/neural/lib/labels/venue/structure.ts", "venue structure names the physical gate"],
	["packages/neural/lib/span/proposal-prior.ts", "span proposals name the physical gate"],
	["packages/core/lib/pipeline/span-proposer.ts", "span proposals name the physical gate"],
	["packages/core/lib/pipeline/span-proposer.test.ts", "span proposal tests name the physical gate"],
	[
		"packages/neural/lib/span/proposer-lexicon.test.ts",
		"the tests quote a Norwegian street (`Friggs gate 6`) beside an airport gate (`Gate 6, Heathrow Airport`)",
	],
	["packages/core/lib/decoder/containment.ts", "containment names the physical gate"],
	["packages/mailwoman/lib/geocode/result.ts", "the result shape names the physical gate"],
	["packages/mailwoman/lib/geocode/intent/refusal.ts", "unanchored fragment refusal names the physical gate"],
	["packages/mailwoman/lib/geocode/intent/refusal.test.ts", "unanchored fragment refusal tests name the physical gate"],
	[
		"packages/mailwoman/tools/eval-harness/conformance/punctuation.ts",
		"punctuation conformance names the physical gate",
	],
	[
		"packages/mailwoman/tools/eval-harness/conformance/punctuation.test.ts",
		"punctuation conformance tests name the physical gate",
	],
	[
		"packages/mailwoman/lib/poi/venue-structure-confounds.integration.test.ts",
		"venue confounds name the physical gate",
	],
	["packages/codex/lib/designators/level-semantics.ts", "GATEPLAN is Norwegian for street level"],
	["packages/codex/lib/designators/level-semantics.test.ts", "GATEPLAN is Norwegian for street level"],
	["packages/activity-lexicon/", "activity phrases name real-world actions"],
	["packages/poi-taxonomy/", "category names come from Overture verbatim"],
	["packages/geographic-model/", "world concepts name real-world things"],
	[".yarnrc.yml", "npmMinimalAgeGate is Yarn's own setting name"],
	["docs/static/sbom/", "an SBOM describes a published tarball; rewriting it fails verification"],
	["docs/static/img/", "binary images"],
	[
		"packages/mailwoman/tools/eval-harness/semantic-utility/",
		"a pre-registered probe definition is frozen by content hash; rewriting it breaks every receipt that cites the hash",
	],
	[
		"packages/mailwoman/tools/eval-harness/phase-2-decision/",
		"a pre-registered decision definition is frozen by content hash; rewriting it breaks every receipt that cites the hash",
	],
	["packages/neural/test/fixtures/", "a binary tokenizer model"],
	["data/gazetteer/", "gazetteer place names"],
	[
		"packages/mailwoman/tools/eval-harness/fixtures/",
		"eval fixtures hold real addresses: Norwegian streets end in gate, and GB venues are named Gate",
	],
	[
		"packages/mailwoman/tools/eval-harness/gauntlet/cases/gb/regression.jsonl",
		"the Manchester case is a real venue, Gate 12",
	],
	[
		"packages/mtf/test/fixtures/",
		"tokenizer reference fixtures quote every gauntlet board input and its pieces, such as the Manchester venue Gate 12",
	],
	["docs/static/benchmarks/", "benchmark panels hold real addresses such as Hobsons Gate"],
	["packages/mailwoman/data/county-population-ranked.json", "Gates County is a real North Carolina county"],
	["packages/osm/fixtures/", "OSM fixtures carry tags verbatim, such as aeroway=gate"],
	[
		"docs/engineering/reference/wof-osm-placetype-map.mdx",
		"the placetype map quotes OSM's aeroway tag values verbatim, as packages/neural/lib/labels/venue/structure.ts does",
	],
	[
		"config/vale/.vale-code-census.ini",
		"the census config quotes the OSM tag to explain why its listed files hold the word as data",
	],
	[
		"packages/hrt/crates/hrt-profile/src/layers/",
		"the basemap layers match OSM tags verbatim, such as barrier=gate and seamark:type=cable_submarine",
	],
	[".yarn/", "vendored third-party release"],
	[
		"packages/trainer/crates/trainer-export/proto/",
		"the ONNX project's onnx.proto, whose sharding messages keep their upstream names",
	],
	[
		"docs/i18n/",
		"translated non-English documentation contains ordinary non-English words outside English prose rules",
	],
]

const LOCALIZED_README = /(?:^|\/)README\.[^/]+\.md$/

/**
 * Compute all debt counters.
 */
export async function computeDebtCounters(context: RepoContext): Promise<DebtCounters> {
	return (await computeDebtLedger(context)).counters
}

/**
 * Compute counters and record per-counter sites.
 */
async function computeDebtLedger(context: RepoContext): Promise<DebtLedger> {
	const root = context.repoRoot

	// Skip tracked files missing from the working tree.
	const paths = await trackedSourcePaths(context, { excludePrefixes: UNCOUNTED, existingOnly: true })

	const ledger: DebtLedger = { counters: createDebtRecord(), sites: emptySites(), root }

	const workspacePackages = await Promise.all(
		(await readWorkspaceDirectories(root)).map(async (workspace) => {
			const { name } = await readPackageJSON(resolvePath(root, workspace, "package.json"))

			return { directory: resolvePath(root, workspace), name }
		})
	)

	const texts = await readContextSources(context, paths)

	for (const [index, path] of paths.entries()) {
		const text = texts[index]!
		const source = await parseContextSource(context, path)
		const workspacePackage = workspacePackages.find(({ directory }) => path.startsWith(`${directory}/`))

		// Tests may self-import by package name.
		const countSelfPackageImports = !path.includes("/test/") && !/[.]test[.]tsx?$/.test(path)

		visit(source, ledger, workspacePackage?.name ?? null, countSelfPackageImports)

		// oxlint-disable-next-line mailwoman/prefer-spliterator -- File text already loaded.
		const nulBytes = text.split("\0").length - 1

		for (let i = 0; i < nulBytes; i++) {
			note(ledger, "rawNULBytes", relative(root, path))
		}

		const lineCount = codeLineCount(text)
		const generated = /(?:@generated|This file was generated by:)/.test(text.slice(0, 1000))

		if (!generated && !/[.]test[.]tsx?$/.test(path) && lineCount > PRODUCTION_FILE_LINE_CEILING) {
			note(ledger, "productionFilesOver1000Lines", `${relative(root, path)} (${lineCount} code lines)`)
		}
	}

	// Scan all tracked text files for retired vocabulary.
	for (const trackedPath of await trackedSourcePaths(context, { globs: ["*"], existingOnly: true })) {
		const relativePath = relative(root, trackedPath)

		if (FIXTURE_FILE.test(relativePath) || LOCALIZED_README.test(relativePath)) continue

		if (BANNED_VOCABULARY_ALLOWED.some(([prefix]) => relativePath.startsWith(prefix))) continue

		let text: string

		try {
			// The context already holds the TypeScript sources.
			// Every other file is read once here.
			text = await (TYPESCRIPT_SOURCE.test(trackedPath)
				? readContextSource(context, trackedPath)
				: readLocalTextFile(trackedPath))
		} catch {
			continue
		}

		for (const match of text.matchAll(BANNED_VOCABULARY)) {
			const line = (text.slice(0, match.index).match(/\n/g)?.length ?? 0) + 1

			note(ledger, "bannedVocabulary", `${relativePath}:${line} — ${match[0]}`)
		}
	}

	for (const shadow of await findPrivateNameShadows(context)) {
		note(ledger, "privateNameShadows", `${shadow.file}:${shadow.line}`)
	}

	for (const pair of await findAffixPairs(context)) {
		note(ledger, "exportNameAffix", `${pair.file}:${pair.line}`)
	}

	for (const link of await findDanglingLinks(context)) {
		note(ledger, "danglingDocLinks", `${link.file}:${link.line}`)
	}

	for (const duplicate of await findDuplicateShapes(context)) {
		for (const site of duplicate.sites) {
			note(ledger, "duplicateExportedShapes", `${site.file}:${site.line} ${site.name}`)
		}
	}

	for (const finding of await findTestOnlyExports(context)) {
		if (!finding.publicEntry) {
			note(ledger, "testOnlyExports", `${finding.file}:${finding.line} ${finding.name}`)
		}
	}

	return ledger
}

/**
 * Read committed baseline counters.
 */
async function readBaseline(): Promise<DebtCounters> {
	return readLocalJSONFile<DebtCounters>(BASELINE_PATH)
}

/**
 * Cap listed sites so one counter doesn't flood output.
 */
function listSites(sites: readonly string[]): string[] {
	if (sites.length <= SITE_CEILING) return [...sites]

	return [...sites.slice(0, SITE_CEILING), `… and ${sites.length - SITE_CEILING} more`]
}

/**
 * Max sites shown per counter.
 */
const SITE_CEILING = 40

/**
 * Debt check against baseline counters.
 */
export const debtCheck: RepoCheck = {
	id: "debt",
	description:
		"Monotonic debt counters against baseline.json: a counter that grew fails, one that fell asks for a ratchet.",
	async run(context) {
		const [ledger, baseline] = await Promise.all([computeDebtLedger(context), readBaseline()])
		const { counters, sites } = ledger
		const diagnostics: Diagnostic[] = []
		const file = relative(context.repoRoot, BASELINE_PATH)

		for (const [name, count] of Object.entries(counters) as Array<[keyof DebtCounters, number]>) {
			const recorded = baseline[name]

			if (typeof recorded !== "number") {
				diagnostics.push({
					severity: DiagnosticSeverity.Error,
					message: `${name} is ${count} and has no baseline entry — record one with \`mwops health baseline debt\``,
					file,
					details: listSites(sites[name]),
					line: null,
				})
			} else if (count > recorded) {
				diagnostics.push({
					severity: DiagnosticSeverity.Error,
					message: `Repository debt grew: ${name} ${recorded} → ${count}`,
					file,
					details: listSites(sites[name]),
					line: null,
				})
			} else if (count < recorded) {
				diagnostics.push({
					severity: DiagnosticSeverity.Warning,
					message: `${name} fell ${recorded} → ${count}; ratchet the baseline with \`mwops health baseline debt\``,
					file,
					line: null,
					details: null,
				})
			}
		}

		return diagnostics
	},
}
