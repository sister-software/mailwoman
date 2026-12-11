# AGENTS.md — corpus sources for Uzbekistan

## How this repository treats Uzbekistan address data

No license election has been recorded for Uzbekistan (`UZ`) or for any national ISO 19160-1 or K-Address register in Uzbekistan. This repository has adopted no factual-data reading for Uzbekistan. Rows are elected only on the publisher's own grant reviewed under `../../AGENTS.md` ("License election"). Do not add `UZ` rows to `packages/corpus/data/license-decisions.json` or build `shipped` layers from unverified national registers until primary Uzbek publisher terms are archived and reviewed.

The existing `uz-business-register-1` entry in `packages/corpus/data/address-source-register.json` (Unified State Register of Enterprises and Organizations) remains `unchecked` until address fields, bulk access, and reuse terms are inspected.

## Separation from South Korea's domestic export restriction

Uzbekistan holds a K-Address cooperation agreement with South Korea's Ministry of the Interior and Safety (MOIS). South Korea's Road Name Address Act Article 25(10) (`도로명주소법 제25조 제10항`, tracked under `LicenseRef-KR-Juso-Coordinates-Domestic-Only` and `LicenseObligation.DataResidency` in `../kr/AGENTS.md`) governs South Korean domestic spatial products only. That domestic export restriction doesn't attach to Uzbek address registers. Uzbekistan's national copyright, public-sector data, and hosting rules govern Uzbek registers independently.

## Sovereign `build-local` ingestion and addressing regimes

In-country operators and Uzbek agencies may parse local ISO 19160-1 and K-Address CSV or GeoJSON extracts through `packages/corpus/lib/k-address/` at layer tier `build-local` or `private` without bundling non-open coordinates into `shipped` artifacts and with zero dependency on South Korean Juso files.

Uzbekistan operates a dual addressing regime documented in the UPU S42 Standardized Address Format Description (`uzbEn.pdf`, approved `2015-4`, reviewed `2018-9`, sha256 `968d2ecfeccf2d4c03159ec709d4108f49eada91e674ca6d97636077196c5979`) and UPU Postal Addressing Systems description (`uzbEn.pdf`, `2019-7`, sha256 `0a38a376f135d444bb1bd70906ac7ec176d5d757ffcf6f48e40353350e801fdd`): legacy mahalla, qishloq (`кишлак`), tuman (`район`), and viloyat (`область`) addressing alongside ISO 19160-1 road-name and building-number addressing in parallel Uzbek Latin (`Amir Temur shohko'chasi, 18 uy, 35 xonadon`, `100047, Toshkent shahri`) and Russian Cyrillic (`пр-т Амира Темура, д.18, кв. 35`, `100047, г. Ташкент`) scripts. Uzbekistan uses six-digit postcodes printed before the locality.

The shared rules for reading a publisher's terms sit in `packages/corpus/AGENTS.md` under "License election". This file states only the country's legal position on address data.
