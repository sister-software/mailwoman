---
name: wof-build
description: Unified WOF SQLite pipeline. Chains build-unified-wof, build-importance, FST build, and stats report. Use when rebuilding WOF data artifacts after a GeoJSON repo update or importance score refresh.
---

## Purpose

End-to-end WOF data rebuild pipeline. Eliminates manual multi-step orchestration
that was error-prone in the v0.5.2/v0.5.3 sessions (forgot importance step, stale FST, etc.).

## Prerequisites

- WOF GeoJSON repos cloned to `$MAILWOMAN_DATA_ROOT/src/wof-repos/<name>` by `mailwoman gazetteer inspect sync`, which
  clones each from its `mailwoman` fork and refreshes the clones already there. Leave every clone there to that command:
  the admin ingest globs the whole directory, so a hand-made copy changes what a build reads.
- WOF admin SQLite at `$MAILWOMAN_DATA_ROOT/db/wof/whosonfirst-data-admin-us-latest.db` (or `$WOF_ADMIN_DB`)
- Compiled workspace: `yarn compile`

## Audit the postcode clones before a rebuild

Run the postcode audit before any rebuild that reads the postcode clones, and keep its report with the build's record:

```sh
node --env-file=.env packages/mailwoman/out/cli/main.js gazetteer doctor --postcodes \
  --out "$MAILWOMAN_DATA_ROOT/audits/$(date -u +%F)-wof-postcode-audit.json"
```

The command reads every current record of each `whosonfirst-data-postalcode-<cc>` clone and prints four counts per
clone: a name the postcode package refuses for that country, a geometry at 0, 0, a GeoPlanet record that the GeoNames
export doesn't hold, and a postcode current in more than one country. It exits 0 and refuses zero builds. On
2026-11-22 it took 8 to 15 minutes over 8 clones, most of it in the Great Britain clone.

Compare the counts with the previous report. A count that rose since then is a change in the clones to read before the
build. A current record with a geometry at 0, 0 still reaches the gazetteer: `fillPostcodeCentroids` in
`packages/gazetteer/tools/pipeline/postcode/centroid-fills.ts` gives it its parent locality's point. Every fill skips
a record with `is_current` 0, and the candidate build leaves out a record with `is_deprecated` set, whatever point it
holds. A postcode that only ceased keeps its row.

A deprecation in a clone reaches `candidate.db` only after the postcode database is rebuilt, and then the candidate
table.

## The canonical gazetteer

The canonical gazetteer is the WOF SQLite database that `mailwoman gazetteer build admin` assembles
from the repositories pinned in `data/gazetteer/wof-build-manifest.json`. Never download or use a
prebuilt geocode.earth `whosonfirst-data-*-latest.db` dump in its place. The two assign different WOF
ids to the same place, so eval ground truth sampled from one and resolved against the other never
matches. When the custom schema lacks a field, extend the build. US postcodes are a separate
`postalcode-us.db`, built with `--placetypes postalcode`, and the resolver attaches both databases.

## Pipeline steps

### 1. Build unified SQLite from GeoJSON repos (optional, ~45s)

Only needed when GeoJSON repos have been updated. Skip if the existing unified DB is current.

```sh
node packages/mailwoman/out/cli/main.js wof prepare $MAILWOMAN_DATA_ROOT/src/wof-repos/ \
  --unified-db $MAILWOMAN_DATA_ROOT/db/wof/whosonfirst-data-admin-us-unified.db
```

### 2. Build Wikipedia importance scores (~15s)

Downloads wikimedia-importance.csv.gz, joins WOF concordances, and writes the importance database: a
sealed copy of the admin DB with `place_importance` added and the admin file's md5 and size stamped into
`importance_source`. It lands beside the admin DB as `<admin name>-importance-<admin md5, 12 hex>.db`.
The admin DB itself is untouched.

```sh
node packages/mailwoman/out/cli/main.js gazetteer importance --admin $MAILWOMAN_DATA_ROOT/db/wof/admin-global-priority.db
```

Run it after every admin swap. The candidate build (below) refuses an admin DB with no importance
database stamped with its md5.

**This step must precede step 3. Check whether it has ever run against the live admin DB:** while
`admin-global-priority.db` has `place_population` and no `place_importance`, the FST builder
takes its documented fallback and every shipped FST's `importance` is population-scaled. In that
state a rebuild reproduces importance values bit-identically across admin swaps, and the
`place_population` row counts match the provenance field both builds record as `importanceMatches`.
See #1142.

### 3. Build the per-locale FST gazetteers (~4 min, mostly the shared ambiguity scan)

Use the CLI rather than a hand-rolled `node -e`. It applies the degenerate-surface curation, runs the
surface-ambiguity scan once across all locales, and stamps the source DB's md5 into each artifact's
provenance trailer (see step 5).

```sh
node packages/mailwoman/out/cli/main.js gazetteer build fst \
  --output $MAILWOMAN_DATA_ROOT/db/wof/fst-staging-$(date -u +%F)
```

Builds `fst-{en-us,fr-fr,en-gb,de-de}.bin` — the `FST_LOCALES` set. Output goes to a STAGING dir and
the swap into `fst-per-locale/` is operator-approved: an FST changes decoder behavior, so it moves
after the battery rather than as a side effect of a build.

**Every per-locale FST has a builder; `fst-global-priority.bin` is retired.** The CJK three
(`fst-{ja-jp,zh-cn,ko-kr}.bin`) are `FST_LOCALES` entries like the Latin six and build with the same
command (#1493); `fst-global-priority.bin` is retired (RELEASING.md), so the freshness check in step 5
names only artifacts a command can regenerate.

### 4. Build the `place_bbox` R*Tree and FTS index, plus the polygon sidecar

After building or swapping `admin-global-priority.db` and `candidate.db`, build the `place_bbox` R*Tree
(used by `WOFReverseGeocoder`, `placesIntersecting`, and `mailwoman_places_in_bbox`) and rebuild the
`wof-polygons.db` sidecar so its `layer_manifest` stamps the live admin and candidate MD5s:

```sh
node packages/mailwoman/out/cli/main.js gazetteer build fts $MAILWOMAN_DATA_ROOT/db/wof/admin-global-priority.db
node packages/mailwoman/out/cli/main.js gazetteer build polygons \
  --admin $MAILWOMAN_DATA_ROOT/db/wof/admin-global-priority.db \
  --candidate $MAILWOMAN_DATA_ROOT/db/wof/candidate.db \
  --out $MAILWOMAN_DATA_ROOT/db/wof/wof-polygons.db
```

### 5. Build slim WOF DB for browser (~20s)

```sh
node resolver-wof-sqlite/out/build-slim-cli.js \
  --in $MAILWOMAN_DATA_ROOT/db/wof/whosonfirst-data-admin-us-latest.db \
  --in $MAILWOMAN_DATA_ROOT/db/wof/whosonfirst-data-postalcode-us-latest.db \
  --out docs/static/mailwoman/wof-hot.db \
  --top 1000
```

### 5. Verify

The FST freshness section of `gazetteer verify` answers "which artifacts were built from this
database" — the question that, while unanswerable, once left every FST pointing at a gazetteer
that no longer existed after an admin swap:

```sh
node packages/mailwoman/out/cli/main.js gazetteer verify --no-reverse-panel
```

It compares each artifact's stamped `sourceDBMD5` against the DB on disk. The section is ADVISORY —
it never changes the exit code, because a stale FST is no evidence about whether the database is sound,
and a dev tree with an old bias list must still run. The same check runs from the weights linkers
(`neural-weights-{en-us,en-gb,fr-fr}/scripts/link-dev-weights.ts`), so `yarn test` surfaces the drift
too.

```sh
# Query smoke on a staged artifact
node --input-type=module -e "
import { readFile } from 'node:fs/promises'
import { deserializeFST } from '@mailwoman/resolver-wof-sqlite/fst-serialize'
import { peekFSTStampFields } from '@mailwoman/resolver-wof-sqlite/fst-freshness'
const path = process.env.FST
console.log('stamp:', JSON.stringify((await peekFSTStampFields(path))?.provenance))
const matcher = deserializeFST(await readFile(path))
console.log('States:', matcher.stateCount, 'Places:', matcher.placeCount)
const r = matcher.query('new york')
console.log('New York:', r.accepting.length, 'interpretations')
for (const p of r.accepting.slice(0, 3)) console.log(' ', p.placetype, p.name, 'imp:', p.importance.toFixed(3))
"
```

**Watch `importanceMatches` in the stamp.** The builder falls back to `place_population` when the DB
has no `place_importance` table, and no admin DB has ever contained one (#1142) — so the FST's
`importance` field is population-scaled rather than Wikipedia importance, and the provenance field counts
population rows rather than importance matches. Step 2 exists to fix that. Until it runs against the
live DB, that's what the number means.

## The candidate database rebuild

The admin build adds GeoNames places and names to the admin DB. The candidate build reads that admin DB as built
and adds the postcode databases and the importance column:

```sh
node packages/mailwoman/out/cli/main.js gazetteer build candidate \
  --admin admin-global-priority.db \
  --out <candidate db>
```

Don't pass `--importance`. The build finds the importance database from step 2 by the admin DB's md5
and checks its `importance_source` stamp. With no matching importance database, or with one stamped
with another admin DB or with no stamp, it stops and prints both paths. `--skip-importance` builds an
empty column on purpose. The candidate manifest's `source_vintage` records
`importance=<path> importance-md5=<md5>`, or `importance=none`.

Rebuild the importance database and then the candidate after every admin swap, because the
candidate's rows and ids come from the admin DB.

## The admin DB augment

An augment copies the frozen live admin DB, backfills a country list from Overture divisions through
`ingestOvertureDivisions`, re-freezes the copy, and runs `VACUUM`. Three rules govern the augment:

- An alias reaches the candidate table only through `place_search.alt_names`. Rebuild the FTS with
  `buildPlaceSearchFts(db, {drop: true})`, and write each Latin common name into `names`.
- An Overture division has no population. Apply the GeoNames population to each ingested row, or
  a small namesake outranks the real city.
- `ingestOvertureDivisions` numbers ids from `OVERTURE_ID_BASE + 0` on every run. An incremental
  augment passes `idBase = max(spr.id) + 1`, or the run replaces the rows a prior run inserted.

## Expected output

Measured against `admin-global-priority.db` md5 `1e963a54`:

| Artifact      | Size    | States  | Places  | Insertions | Excluded |
| ------------- | ------- | ------- | ------- | ---------- | -------- |
| fst-en-us.bin | 21.8 MB | 160,246 | 236,257 | 274,245    | 3,383    |
| fst-fr-fr.bin | 9.4 MB  | 63,664  | 101,601 | 105,711    | 270      |
| fst-en-gb.bin | 3.9 MB  | 32,604  | 41,821  | 43,913     | 174      |
| fst-de-de.bin | 8.1 MB  | 66,048  | 84,701  | 85,534     | 333      |
| wof-hot.db    | ~35 MB  | —       | —       | —          | —        |

A rebuild that reproduces those five numbers per locale is a no-op except for parent chains and the
stamp — the counts held exactly across the admin swap that added macrohood records, because `macrohood`/`microhood` are
not in the builder's `DEFAULT_PLACETYPES`. The ingest still reaches the artifact, but only as ancestry:
2,602 US / 67 GB / 19 FR `neighbourhood` chains grew from one hop to the full walk once their macrohood
parents existed to walk through.

## When to run

- After updating WOF GeoJSON repos
- After refreshing wikimedia-importance scores
- Before a model release (ensures demo assets are current)
- After changing the FST builder or serialization format
- **After any `admin-global-priority.db` swap** — that's what invalidates every FST, and step 5's
  freshness check is what tells you it happened
