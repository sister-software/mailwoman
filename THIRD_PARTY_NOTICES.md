# Third-Party Notices

Mailwoman is distributed under [AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)
(with a commercial license available — contact `hello@sister.software`). It builds upon the
third-party code and data listed below.

The list is split by where each dependency reaches you:

- **Code** and **Data bundled in the published packages** travel inside the npm tarballs and
  are redistributed to everyone who installs Mailwoman.
- **Used only when developing Mailwoman in this repository** covers sources that build the
  model, corpus, evals, and documentation site. None of these are redistributed in any
  published npm package — they apply only when working in the repo.

---

## Code

### Pelias Parser — MIT

Mailwoman originated as a TypeScript fork of [Pelias Parser](https://github.com/pelias/parser).
The portion still derived from it is three modules in `@mailwoman/core`, which remain under the
MIT license: `lib/tokenization/Graph.ts` from `tokenization/Graph.js`, `lib/tokenization/Span.ts`
from `tokenization/Span.js`, and `lib/tokenization/normalizer.ts` from
`tokenization/normalizer.js`. Each carries the derivation in its file header. The rule-based
classifiers and the `ExclusiveCartesianSolver`, also derived from Pelias, were removed in v7.0.0
(the last standalone release is `@mailwoman/classifiers@6.x`).

The MIT license requires that its copyright notice and permission notice accompany copies of the
software it covers. `@mailwoman/core` ships its own `THIRD_PARTY_NOTICES.md`, which reproduces
both in full; that is the copy a consumer of the package receives. The same text:

> The MIT License (MIT)
>
> Copyright (c) 2019 Pelias Contributors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software
> and associated documentation files (the "Software"), to deal in the Software without
> restriction, including without limitation the rights to use, copy, modify, merge, publish,
> distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
> Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
> BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### Google SentencePiece — Apache-2.0, and darts-clone — BSD 2-clause

`@mailwoman/mtf` ports parts of Google [SentencePiece](https://github.com/google/sentencepiece)
v0.2.2 (Copyright 2016 Google Inc., Apache-2.0) and of darts-clone (Copyright (c) 2008-2011
Susumu Yata, BSD 2-clause) to Rust.
`packages/mtf/THIRD_PARTY_NOTICES.md` lists each ported file and its upstream source, and
`packages/mtf/third-party/` holds both license texts.

### deflate64 — MIT

`@mailwoman/platform-node` ships the [deflate64](https://github.com/anatawa12/deflate64-rs) crate, version
0.1.12, compiled to WASM as `wasm/deflate64.wasm`, to inflate zip members compressed with method 9. `packages/platform-node/THIRD_PARTY_NOTICES.md` reproduces its MIT notice.

### Arnis — Apache-2.0

The `hrt-facade` crate (`packages/hrt/crates/hrt-facade`) ports the building style decisions of
[Arnis](https://github.com/louis-e/arnis) by Louis Erbkamm, at commit `d8e8b662`, under the
[Apache License, Version 2.0](https://github.com/louis-e/arnis/blob/main/LICENSE): the category,
era, region, climate, wall and roof material, window rhythm and ground floor rules of
`src/element_processing/buildings.rs`, `src/element_processing/rooftops.rs`, `src/osm_parser.rs`,
`src/block_palette.rs`, `src/block_definitions.rs`, `src/colors.rs`, `src/climate.rs` and
`src/deterministic_rng.rs`. The tables those rules read were transcribed into the JSON files under
`packages/structures/data/facade/`, and each file's `$comment` records the Arnis constant it came
from. Each ported module's header records its source file and the changes made.

Section 4 of the license requires that the attribution notices in Arnis's `NOTICE` file be kept
intact. That file states:

> Arnis
> Copyright (c) 2022-2026 Louis Erbkamm (louis-e)
>
> This product is developed and maintained by Louis Erbkamm (louis-e). It is free and open source
> software, licensed under the Apache License, Version 2.0. See the LICENSE file for the full
> terms.
>
> The only official sources for Arnis are: https://github.com/louis-e/arnis and
> https://arnismc.com

The crate builds the `hrt` tiler and is not published to npm. The colors it decides reach the
Earth map's building tiles.

## Data bundled in the published packages

These ship inside `@mailwoman/core` (under `data/`), with the upstream license text vendored
beside each dataset.

### libpostal dictionaries — MIT

Address-component dictionaries from [libpostal](https://github.com/openvenues/libpostal)
(© 2015 openvenues), under `dictionaries/data/libpostal/` and
`dictionaries/data/internal/dictionaries/libpostal/`. License: `dictionaries/data/libpostal/LICENSE`.

### Google libaddressinput (chromium-i18n) — Apache-2.0

Per-country address metadata from Google's
[libaddressinput](https://github.com/google/libaddressinput), fetched from
`chromium-i18n.appspot.com/ssl-address`, under `dictionaries/data/chromium-i18n/ssl-address/`.
License: `dictionaries/data/chromium-i18n/LICENSE`.

### Who's On First — community/various

Reference dictionaries derived from [Who's On First](https://whosonfirst.org/), under
`dictionaries/data/internal/dictionaries/whosonfirst/`. WOF data draws on several sources with their own
licenses; see the [Who's On First licenses](https://www.whosonfirst.org/docs/licenses/), archived as
retrieved at `packages/corpus/data/licenses/whosonfirst-licenses.md`.

### World Bank Country Classifications — CC BY 4.0

`@mailwoman/registry` bundles World Bank income-group country classifications from the
[World Bank Countries API](https://api.worldbank.org/v2/country?format=json&per_page=400) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (see the
[World Bank Datasets Terms and Conditions](https://www.worldbank.org/ext/en/legal/terms-conditions/datasets)):

> Attribution: The World Bank: World Bank Country and Lending Groups (Countries API).

`@mailwoman/registry` also compiles pinned open snapshots from [Wikidata](https://www.wikidata.org/)
(CC0-1.0), [OurAirports](https://ourairports.com/) `airports.csv` (Public Domain), and the
[IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry)
(CC0-1.0).

## The model

`@mailwoman/neural-weights-en-us` and `@mailwoman/neural-weights-fr-fr` ship an ONNX model
trained from scratch by Sister Software (AGPL-3.0). The training corpus is derived from the
open data listed below (Who's On First, OpenAddresses, GeoNames); the model weights are a
first-party artifact and the corpus provenance is tracked per row.

## Used only when developing Mailwoman in this repository

The following are used to build the corpus, gazetteer databases, evaluations, and the
documentation site. They are **not** redistributed in any published npm package.

### ONNX — Apache-2.0

`packages/trainer/crates/trainer-export/proto/onnx.proto` is `onnx/onnx.proto` from the
[onnx](https://github.com/onnx/onnx) 1.22.0 wheel (© ONNX Project Contributors), under the
[Apache License 2.0](https://github.com/onnx/onnx/blob/main/LICENSE), with its documentation comments
removed. The Rust exporter generates its message types from it. No published package ships it.

### oxlint-plugin-comment-reflow — MIT

`config/oxlint/comment-reflow/` is a fork of
[oxlint-plugin-comment-reflow](https://github.com/diegohaz/oxlint-plugin-comment-reflow)
(© Diego Haz), under the
[MIT license](https://github.com/diegohaz/oxlint-plugin-comment-reflow/blob/main/LICENSE).
Comment eligibility, paragraph detection, and markup preservation are upstream's; the line
breaker (`chooseBreaks`) and the width options around it are ours. It runs as
`mailwoman/comment-reflow` and never leaves the repository.

### GeoNames — CC-BY 4.0

[GeoNames](https://www.geonames.org/) postal and centroid data is used to build gazetteer
postcode databases and the training corpus, under
[CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/).

GeoNames is also the source of populated places and administrative divisions in the admin gazetteer
database. The admin build adds GeoNames places that Who's On First lacks, and the
`mailwoman/whosonfirst-data-admin-*` forks hold locality and division records whose name, point and
`gn:id` come from GeoNames. Each such fork record cites its GeoNames row in `mailwoman:sources`.

### Ordnance Survey Code-Point Open — Open Government Licence v3.0

[Code-Point Open](https://osdatahub.os.uk/downloads/open/CodePointOpen) is the source of the GB
unit-postcode gazetteer database (`postalcode-gb-codepoint-<date>.db`, built by
`mailwoman gazetteer build postcode-codepoint`). All three lines of the following block are
required by OS, and each names a different rightsholder — Ordnance Survey for the geography,
Royal Mail for the postcodes, National Statistics for the administrative codes:

> Contains OS data © Crown copyright and database right 2026.
> Contains Royal Mail data © Royal Mail copyright and database right 2026.
> Contains National Statistics data © Crown copyright and database right 2026.

Licensed under the
[Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
The same block, plus the source md5 and OS's own `Doc/licence.txt` verbatim, is baked into the
database's `meta` table so a consumer reads the obligation at open rather than trusting a runbook.

Coverage is England, Scotland and Wales. Northern Ireland (`BT`), the Isle of Man and the
Channel Islands are **not** in this product — that geography is administered separately and is
outside OS OpenData.

### OpenAddresses — various

[OpenAddresses](https://openaddresses.io/) address points are used in the training corpus and
evaluations. Per-source licenses differ; many require attribution and share-alike.

### OpenStreetMap — ODbL

[OpenStreetMap](https://www.openstreetmap.org/) data (via Who's On First and Overture) is
licensed under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/).

### Overture Maps Places — CDLA-Permissive-2.0, Apache-2.0, and CC0-1.0

[Overture Maps Places](https://docs.overturemaps.org/attribution/#places) venue rows are read by
`hrt commercial-analyze` to derive commercial corridor ground polygons and building commercial
tint indices (without redistributing raw POI records). Upstream providers include Meta, Microsoft,
PinMeTo, Krick, RenderSEO, DAC, BrightQuery, Birdeye, Uberall, and OpenTravel Alliance under
[CDLA-Permissive-2.0](https://cdla.dev/permissive-2-0/), AllThePlaces under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), and Foursquare under the
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0):

> Data from Foursquare. Copyright 2024 Foursquare Labs, Inc. All rights reserved. Available under
> Apache 2.0. Foursquare data was transformed to the Overture schema. Changed: 2026-03-18.
> NOTICE.txt.

The retrieved attribution excerpts are recorded at
`packages/structures/data/licenses/international-overture-places.md`.

### Köppen-Geiger Climate Maps (Beck et al., 2023) — CC BY 4.0

`packages/structures/data/facade/koppen.grid` bundles the 0.1-degree 1991–2020 Köppen-Geiger climate
classification from Beck et al. (2023), _High-resolution (1 km) Köppen-Geiger maps for 1901–2099
based on constrained CMIP6 projections_, _Scientific Data_ 10, 724
([doi:10.1038/s41597-023-02549-6](https://doi.org/10.1038/s41597-023-02549-6)), published by
[GloH2O](https://www.gloh2o.org/koppen/) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and packed into ZSTD-compressed tiles by
Arnis (Apache-2.0). `hrt-facade` samples the grid per building to select climate-appropriate roofs
and wall materials.

### Meta & World Resources Institute Global Canopy Height Maps (1 m) — CC BY 4.0

Individual treetop positions and canopy heights in `trees.pmtiles` and forest density modulation in
`land-texture.v1.pmtiles` derive from the
[Meta and World Resources Institute (WRI) High Resolution Canopy Height Maps](https://registry.opendata.aws/dataforgood-fb-forests/)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/):

> Meta and World Resources Institute (WRI) - 2024. High Resolution Canopy Height Maps (CHM). Source
> imagery for CHM © 2016 Maxar. Treetops derived by Mailwoman.

### ESA WorldCover 10 m 2021 v200 — CC BY 4.0

Vector landcover polygons (`nature.pmtiles`) and `z0–z11` biome albedo tiles (`land-texture.v1.pmtiles`)
derive from [ESA WorldCover 10 m 2021 v200](https://esa-worldcover.org/en/data-access) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/):

> © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA
> WorldCover consortium.

### Copernicus DEM GLO-30 — Copernicus Open License

Slope-driven bare-rock albedo tinting in `land-texture.v1.pmtiles` reads
[Copernicus DEM GLO-30](https://registry.opendata.aws/copernicus-dem/):

> © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the
> European Union and ESA; all rights reserved.

### NASA Blue Marble Next Generation — U.S. Public Domain

Low-frequency regional chromaticity priors in `land-texture.v1.pmtiles` read `z8` tiles from
[NASA Earth Observatory Blue Marble Next Generation](https://earthobservatory.nasa.gov/features/BlueMarble)
via NASA GIBS WMTS (U.S. Public Domain).

### MapLibre GL JS — BSD-3-Clause

The documentation site renders maps with
[MapLibre GL JS](https://maplibre.org/), under the
[BSD 3-Clause License](https://github.com/maplibre/maplibre-gl-js/blob/main/LICENSE.txt).

### Protomaps

The documentation site renders vector tiles via [Protomaps](https://protomaps.com/). The
PMTiles format is public-domain; Earth-scale tilesets derive from OpenStreetMap and carry its
attribution. See [Protomaps legal](https://protomaps.com/legal).

### MDN Web Docs — CC-BY-SA 2.5

Some documentation examples derive from [MDN](https://developer.mozilla.org/) by Mozilla
Contributors, under [CC-BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/).

### TypeDoc

API documentation is generated with [TypeDoc](https://typedoc.org) and the
[TypeDoc Markdown plugin](https://github.com/tgreyuk/typedoc-plugin-markdown).

---

## A special thanks to

- The folks at OpenStreetMap, for building and maintaining the world's largest open map.
- Julian Simioni of [Geocode Earth](https://geocode.earth), for guidance and kindness in all
  things geospatial.
- The maintainers of [code-server](https://github.com/coder/code-server).
- And [everyone who has contributed to Mailwoman](https://github.com/sister-software/mailwoman/graphs/contributors).
