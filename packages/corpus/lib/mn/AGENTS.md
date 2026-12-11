# AGENTS.md — corpus sources for Mongolia

## How this repository treats Mongolia address data

No license election has been recorded for Mongolia (`MN`) or for any national ISO 19160-1 or K-Address register in Mongolia. This repository has adopted no factual-data reading for Mongolia. Rows are elected only on the publisher's own grant reviewed under `../../AGENTS.md` ("License election"). Do not add `MN` rows to `packages/corpus/data/license-decisions.json` or build `shipped` layers from unverified national registers until primary Mongolian publisher terms are archived and reviewed.

The existing `mn-business-register-1` entry in `packages/corpus/data/address-source-register.json` (State Register of Legal Entities) remains `unchecked` until address fields, bulk access, and reuse terms are inspected.

## Separation from South Korea's domestic export restriction

Mongolia conducts a funded K-Address implementation with South Korea's Ministry of the Interior and Safety (MOIS) scheduled through 2029. South Korea's Road Name Address Act Article 25(10) (`도로명주소법 제25조 제10항`, tracked under `LicenseRef-KR-Juso-Coordinates-Domestic-Only` and `LicenseObligation.DataResidency` in `../kr/AGENTS.md`) governs South Korean domestic spatial products only. That domestic export restriction doesn't attach to Mongolian address registers. Mongolia's national copyright, public-sector data, and hosting rules govern Mongolian registers independently.

## Sovereign `build-local` ingestion and addressing regimes

In-country operators and Mongolian agencies may parse local ISO 19160-1 and K-Address CSV or GeoJSON extracts through `packages/corpus/lib/k-address/` at layer tier `build-local` or `private` without bundling non-open coordinates into `shipped` artifacts and with zero dependency on South Korean Juso files.

Mongolia operates a dual addressing regime documented in the UPU S42 Standardized Address Format Description (`mngEn.pdf`, approved `2018-9`, sha256 `86e32fc2990e1aefd3f527fbbcec32f944316dc0d78c7ddf0ea172c49081f30a`) and UPU Postal Addressing Systems description (`mngEn.pdf`, `2019-1`, sha256 `9749e7e064f29f7d508d733cdf2c92340c4496e244e4d31d4c7fb56ff681e2a8`): legacy microdistrict (`хороолол` / `khoroolol`), sub-district (`хороо` / `khoroo`, `баг` / `bagh`), district (`дүүрэг` / `duureg`, `сум` / `sum`), and aimag addressing in Cyrillic (`Cyrl`) and Latin (`Latn`) alongside ISO 19160-1 road-name and building-number addressing (`Chingis avenue 23`, `Ulaanbaatar 17040-0046`). Mongolia uses five-digit base postcodes and nine-digit hyphenated postcodes (`14190-0007`) printed after the locality or aimag.

The shared rules for reading a publisher's terms sit in `packages/corpus/AGENTS.md` under "License election". This file states only the country's legal position on address data.
