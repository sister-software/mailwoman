# AGENTS.md — corpus sources for Tanzania

## How this repository treats Tanzania address data

No license election has been recorded for Tanzania (`TZ`) or for any national ISO 19160-1 or K-Address register in Tanzania. This repository has adopted no factual-data reading for Tanzania. Rows are elected only on the publisher's own grant reviewed under `../../AGENTS.md` ("License election"). Do not add `TZ` rows to `packages/corpus/data/license-decisions.json` or build `shipped` layers from unverified national registers until primary Tanzanian publisher terms are archived and reviewed.

The existing `tz-business-register-1` entry in `packages/corpus/data/address-source-register.json` (Business Registrations and Licensing register) remains `unchecked` until address fields, bulk access, and reuse terms are inspected.

## Separation from South Korea's domestic export restriction

Tanzania holds a K-Address cooperation agreement with South Korea's Ministry of the Interior and Safety (MOIS). South Korea's Road Name Address Act Article 25(10) (`도로명주소법 제25조 제10항`, tracked under `LicenseRef-KR-Juso-Coordinates-Domestic-Only` and `LicenseObligation.DataResidency` in `../kr/AGENTS.md`) governs South Korean domestic spatial products only. That domestic export restriction doesn't attach to Tanzanian address registers. Tanzania's national copyright, public-sector data, and hosting rules govern Tanzanian registers independently.

## Sovereign `build-local` ingestion and addressing regimes

In-country operators and Tanzanian agencies may parse local ISO 19160-1 and K-Address CSV or GeoJSON extracts through `packages/corpus/lib/k-address/` at layer tier `build-local` or `private` without bundling non-open coordinates into `shipped` artifacts and with zero dependency on South Korean Juso files.

Tanzania operates a dual addressing regime documented in the UPU S42 Standardized Address Format Description (`tzaEn.pdf`, approved `2013-4`, reviewed `2017-5`, sha256 `b1aff63b6cb605436c8099bdc91eff1404d080fa479a01741e3d4607acc0e475`) and UPU Postal Addressing Systems description (`tzaEn.pdf`, `2013-6`, sha256 `aa6220c9b4af3ca2f16cc1868b92db37532a6b52985a37ffb438d49971b7bbd1`): legacy informal-settlement, hamlet, village, ward (`kata`), district (`wilaya`), and region (`mkoa`) addressing (`15 Shiri`, `Kimashuku Village`, `25204 Machame Kusini`, `HAI`, `KILIMANJARO`) alongside ISO 19160-1 road-name and house-number addressing (`22 Samora Avenue`, `11101 Kivukoni`, `DAR ES SALAAM`). Tanzania uses five-digit postcodes printed before the ward.

The shared rules for reading a publisher's terms sit in `packages/corpus/AGENTS.md` under "License election". This file states only the country's legal position on address data.
