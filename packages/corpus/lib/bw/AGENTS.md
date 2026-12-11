# AGENTS.md — corpus sources for Botswana

## How this repository treats Botswana address data

No license election has been recorded for Botswana (`BW`) or for any national road-name or plot register in Botswana. This repository has adopted no factual-data reading for Botswana. Rows are elected only on the publisher's own grant reviewed under `../../AGENTS.md` ("License election"). Do not add `BW` rows to `packages/corpus/data/license-decisions.json` or build `shipped` layers from unverified national registers until primary Botswana publisher terms are archived and reviewed.

The existing `bw-business-register-1` entry in `packages/corpus/data/address-source-register.json` (Companies and Intellectual Property Authority company register) remains `unchecked` until address fields, bulk access, and reuse terms are inspected.

## Separation from South Korea's domestic export restriction

Botswana signed a K-Address cooperation MOU with South Korea's Ministry of the Interior and Safety (MOIS) on 2026-12-07. South Korea's Road Name Address Act Article 25(10) (`도로명주소법 제25조 제10항`, tracked under `LicenseRef-KR-Juso-Coordinates-Domestic-Only` and `LicenseObligation.DataResidency` in `../kr/AGENTS.md`) governs South Korean domestic spatial products only. That domestic export restriction doesn't attach to Botswana's own address registers. Botswana's national copyright, public-sector data, and hosting rules govern Botswana registers independently.

## Sovereign `build-local` ingestion and addressing regimes

In-country operators and Botswana agencies may parse local ISO 19160-1 and K-Address CSV or GeoJSON extracts through `packages/corpus/lib/k-address/` at layer tier `build-local` or `private` without bundling non-open coordinates into `shipped` artifacts and with zero dependency on South Korean Juso files.

Botswana operates a dual addressing regime documented in the UPU S42 Standardized Address Format Description (`bwaEn.pdf`, approved `2014-11`, sha256 `a70cb45bee8574bbe50dee7ae03f24ac4da4140dc49e802579678b0b6a26479c`) and UPU Postal Addressing Systems description (`bwaEn.pdf`, `2004-9`, sha256 `6409e4792a773e2bfabe6ccd9927e2816420e380873632788a6b9b4868f3e666`): legacy plot-number-first and ward addressing (`Plot 74770`, `Portion 1`, `Gaborone`) alongside ISO 19160-1 road-name and building-number addressing (`7 Zanzibar Street, Block 9, Gaborone`). Botswana operates no postcode.

The shared rules for reading a publisher's terms sit in `packages/corpus/AGENTS.md` under "License election". This file states only the country's legal position on address data.
