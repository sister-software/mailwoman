# Workspace conventions, structure, and role words

This document holds the repository layout, module-construction, and naming rules routed from `AGENTS.md`. Read it before adding a workspace, moving modules, writing a class, or naming a new directory or exported type.

## Test layout and exports

A test sits in the same directory as the module it covers: `packages/core/lib/decoder/build-tree.ts` is tested by
`packages/core/lib/decoder/build-tree.test.ts`. The suffix selects the suite: `<name>.test.ts` runs in the fast suite,
`<name>.integration.test.ts` in the slow suite, and `<name>.full.test.ts` in the full-data suite. A test
may import its module by relative path, by the package's `#` imports, or by the public export. The
`test-layout` repository check reports a test in a directory that holds no module. Knip counts a
test's import as a use, so the `test-only-exports` check reports an export that only tests import,
and the `debt` counter keeps that count from growing. Mark an export meant for outside users `@public`.

## Source roots and TypeScript configuration

A directory's role decides its source root, whether or not shipped code imports it. `lib/` holds only
the library. `sdk/` holds data acquisition: fetching, downloading and extracting source data. `tools/`
holds build, evaluation and maintenance code. `cli/` holds a command-line program, entered at
`cli/main.ts`. Library code never imports the other three roots. The `no-library-to-role-directory`
dependency rule enforces this, and the `no-serve-package-to-build-tooling` rule keeps request-path
packages away from every workspace's `sdk/` and `tools/`. The tooling workspaces listed in
`TOOLING_PACKAGES` in `dependency-cruiser.config.mjs` keep their tooling under `lib/`.

Each compiling workspace sets `rootDir` to `./lib`; TypeScript therefore emits `lib/x.ts` as
`out/x.js`. Each extra root is its own project reference with a `tsconfig.json` that emits
`<root>/x.ts` as `out/<root>/x.js` and references `..`. Project references are acyclic, so the
compiler also refuses a library import of an extra root. Every build `tsconfig.json` excludes
`**/*.test.ts`, and every published `files` list negates it, so a colocated test reaches neither
`out/` nor a tarball. Test configurations widen `rootDir` because shared helpers under `test/` sit
outside `lib/`. The ten `neural-weights-*` data packages and `sentencepiece-wasm` compile no
TypeScript.

Every workspace except `@mailwoman/core` exports `.`, `./package.json`, `./env` when it has one, and one
`./*` pattern per source root: `./*` maps to `{types: ./out/*.d.ts, node: ./lib/*.ts, default:
./out/*.js}`, and `./sdk/*`, `./tools/*` and `./cli/*` map the same way under their root. The `imports`
map mirrors it with `#*` and `#<root>/*`. A directory module is a sibling file, `<dir>.ts`, rather than
`<dir>/index.ts`; the one index file is a package's root entry. The `workspace-exports`,
`workspace-files` and `nested-index` repository checks enforce these shapes, and each has a fix.
Move modules with `mwops health move`, which proves every rewritten specifier by TypeScript resolution
before writing.

A package's `lib/` root holds its entry file `index.ts`, its `env.ts` and `paths.ts` where the workspace
convention requires those subpaths, and the sibling file of each directory. Every other module lives in
a directory whose title states its role: the artifact it reads, as `candidate/` does, or the step it
performs, as `ranking/` does. A new module goes into the directory of its role, and a role with no
directory yet gets one. A directory holds one role. When its description would need "and", it is two
directories. A hyphen inside a known name stays in the directory's title: a component tag such as
`house-number/` or `street-prefix/`, and a name such as `sub-venue/`. The `prefix-directories` check
holds those names in one set and reads each as one segment, so it never asks for `sub/venue/`, and
`house-number-forms.ts` still belongs under `house-number/`.

## Shared helpers and duplicate shapes

Use the established shared implementation before adding a local helper. `mailwoman/prefer-home` and
the `private-name-shadows-export` repository check report repeated implementation shapes and private
names that collide with exports. Before moving code into a shared package, count the runtime
dependencies and shipped bytes the move adds to each importing package; `nuts-lookup`,
`timezone-lookup`, and the GBT test retain documented local implementations to avoid large
dependency graphs. That count covers runtime imports. A declaration several packages need has one
home and is imported with `import type`, which adds no runtime dependency. The
`duplicate-exported-shape` repository check reports an exported interface or type alias whose body
another workspace also exports. When two platforms must agree on behavior, share the function rather
than copying its constants. Search for the concept rather than a name already chosen: `mwdev_symbol`
with `describes` matches a sentence against every exported declaration's docstring, and with `query`
returns the declaration site, signature and export status in one call. Fall back to LSP
`workspaceSymbol` anchored on the file being edited and on the package where such a helper would live,
then to a repository-wide grep for the type or artifact rather than the verb. A `@see {@linkcode name}`
tag that doesn't resolve means route reads to the existing helper. At the end of a sprint whose lanes
ran as separate subagents, triage the sprint's commits for re-typed helpers below jscpd's 80-token floor.

## Country rules and country sets

A rule about one country lives in per-country data or under a per-country directory, never as a
hard-coded branch in a shared module. The codex holds per-country tables, and an adapter or recipe for
one country sits under `packages/<workspace>/lib/<cc>/`. A shared module that must branch on a country
writes `// country-branch: <reason>` on the line above, stating why the rule is one country's and which
planetary source would replace it. The `country-branches` repository check reports every other
comparison against a country literal. Before writing a branch for US, GB or another well-covered locale,
look for the source that covers every country: Who's On First admin names and abbreviations, the
Overture places file, the codex country tables. A finding about a few countries is a hypothesis about
a global distribution. Before adding a row to a per-country table such as
`COUNTRY_PLACETYPE_OVERRIDES` in `packages/codex/lib/labels/placetype-map.ts`, compute the same statistic for
every country and print the distribution. When the countries that looked anomalous sit inside a
populated mode, the rule is wrong rather than the countries. A census drawn from where the data is
densest encodes that region's structure as the norm.

A collection of countries is a `CountrySet` from `@mailwoman/codex/country/sets`, built by a constructor
that reads one source table: `worldCountries()`, `countriesOfScript()`, `countriesOfAddressSystem()`,
`countriesOfWeightsFamily()`, `dependentTerritories()`, or `countriesDeclaredBy()` for a list a config
declares. A signature states the set it needs. The `country-literal-sets` repository check reports a
hand-typed list of codes held by a binding such as `CJK_COUNTRIES`, and a cast to `CountrySet`. A list
that records a per-country fact keeps a `country-branch:` reason. `docs/engineering/reference/country-sets.mdx`
describes the module.

## Functions, classes and construction

Most of this repository is exported functions over typed data. The rules below say when another form applies and
how a long-lived object comes into being.

1. Write a plain exported function over typed data unless rule 2 or rule 3 applies.
2. Write a class when its instances own a resource handle or mutable state with a lifetime. The class keeps state in
   `#` fields and declares `Symbol.dispose` or `Symbol.asyncDispose`. An error type is a class.
3. When an interface has several stateless implementations, each is a `create*` function that returns an object typed
   as the interface. A class may sit behind such a function when callers need only the interface.
4. A class that opens something asynchronously has a private constructor and one `static async create`. A public
   constructor never returns an instance that needs a second call before use.
5. A class extends `Error`, a platform class, or a base that owns a resource, such as `SQLiteLookup` or `APIClient`.
   Reuse code by composing objects, and keep inheritance for those three cases.
6. A library module keeps zero handle in mutable module-level state. A handle belongs to a registry
   service or to an object the caller owns. A module-level cache of a pure computation states its reason on the line
   above.
7. A resource that more than one consumer of an engine reads is defined on the service registry with its `needs`.
   A value computed asynchronously from another service and read by several services is defined the same way, so it
   is computed once per scope. A plain setting is an option and takes zero token. A request-scoped object is built by
   a function. A definition omits `release` when its instance is itself disposable, because `async-init` disposes
   such an instance.
8. A role has one interface, declared in the package that owns the role. A `*Like` type is for a foreign shape the
   package can't import.
9. A long-running function reports progress through an `onX` callback option. When several listeners need the same
   notification, the object exposes `subscribe(listener)` and returns a disposable.

A class name's suffix states its role. A `*Client` extends `APIClient`, a `*Provider` implements an interface whose
name ends in `Provider`, and a `*Resolver` implements `Resolver`. A class that reads one database or binary artifact
by key is a `*Lookup`. The `role-suffixes` repository check reads each exported class's `extends` and `implements`
clauses and reports a suffix whose role they don't declare.

Four practices from larger class-based codebases stay out: decorator injection, a shared `Disposable` base class, an
`I` prefix on interfaces, and the `private` keyword in place of `#`. `erasableSyntaxOnly` rejects a decorator.

## Role words

Each word below has one sense in a new name, a directory title and prose. A census on 2026-11-23 found 19 of these
words in several senses each across exported declarations. An existing name in another sense keeps its spelling
until a change renames it, and a wire identifier or an external name keeps it for good.

- **service**: an object the service registry builds once per scope from a definition with `needs`. A remote
  endpoint is "a web service" or its own title, such as the Census geocoder.
- **registry**: the service registry. A keyed in-memory table is "a table", and a government's list of records is
  "a register".
- **provider**: an interchangeable implementation of an interface whose title ends in `Provider`. A broadband
  company is a provider in the BDC data's own vocabulary, and those field names stay as published.
- **resolver**: an implementation of `Resolver`, which maps a parsed tree to places. A reader of one database or
  binary artifact by key is a **lookup**.
- **client**: a class that extends `APIClient`, `DatabaseClient` or `GitClient`. The browser side of an application
  is "the page".
- **adapter**: a corpus adapter. It reads one publication into rows.
- **stage**: an object `{ id, run }` that `runStage` in `@mailwoman/core/pipeline` runs. The **request context** is
  what every stage of one request reads: the abort signal, the trace sink, the timing and the faults.
- **pipeline**: the stages of one request, in order. A build that produces database files is "a build".
- **session**: a `GeocodeSession`, built by `createGeocodeSession`.
- **engine**: what a caller runs to parse or geocode, built by the modules under `packages/mailwoman/lib/engine/`.
- **layer**: a spatial data layer with a manifest. A map's drawing layer is "a tile layer".
- **source**: the publication a row or a file came from. A map's tile endpoint is "a tile source".
- **scope**: a geographic restriction on a geocode, such as the country scope. A child of the service registry is
  "a child registry", and the files a pull request changes are "the change".
- **recipe**: a corpus recipe. **overlay** is always written with its kind: "the corpus overlay" or "the weights overlay".
- **artifact**: a built file with an identity. A **manifest** records an artifact's identity and inputs.
- **label**: a `ComponentTag`. A module whose subject is one label sits under `labels/<label>/`, and a step applied
  to a label sits under its step. `codex/lib/country/` is the registry of countries as jurisdictions, and a `poi/`
  directory reads the point-of-interest database, a data layer. The label for a place of business is `venue`.
- **fold**: to map text to a canonical form for comparison while every word stays the same word: case, width,
  diacritics, whitespace and script variants. A function that expands `blvd` to `boulevard` is "normalize". A
  function that joins rows, tables or categories is "merge". The rule set a database's keys were built under is its "key rules", as in
  `STREET_KEY_RULES`. `foldVersion` in the PIX1 and PCN1 headers and the candidate key table inside built databases
  are wire identifiers and keep their spelling.
