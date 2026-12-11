# AGENTS.md — corpus sources for Kyrgyzstan

## How this repository treats Kyrgyzstan address data

No license election has been recorded for Kyrgyzstan (`KG`) or for any national ISO 19160-1 or K-Address register in Kyrgyzstan. This repository has adopted no factual-data reading for Kyrgyzstan. Rows are elected only on the publisher's own grant reviewed under `../../AGENTS.md` ("License election"). Do not add `KG` rows to `packages/corpus/data/license-decisions.json` or build `shipped` layers from unverified national registers until primary Kyrgyz publisher terms are archived and reviewed.

The existing `kg-business-register-1` (State/business registration authority) and `kg-procurement-grants-1` (Zakupki public procurement portal) entries in `packages/corpus/data/address-source-register.json` remain `unchecked` until address fields, bulk access, and reuse terms are inspected.

## Separation from South Korea's domestic export restriction

Kyrgyzstan holds a K-Address cooperation agreement with South Korea's Ministry of the Interior and Safety (MOIS). South Korea's Road Name Address Act Article 25(10) (`도로명주소법 제25조 제10항`, tracked under `LicenseRef-KR-Juso-Coordinates-Domestic-Only` and `LicenseObligation.DataResidency` in `../kr/AGENTS.md`) governs South Korean domestic spatial products only. That domestic export restriction doesn't attach to Kyrgyz address registers. Kyrgyzstan's national copyright, public-sector data, and hosting rules govern Kyrgyz registers independently.

## Sovereign `build-local` ingestion and addressing regimes

In-country operators and Kyrgyz agencies may parse local ISO 19160-1 and K-Address CSV or GeoJSON extracts through `packages/corpus/lib/k-address/` at layer tier `build-local` or `private` without bundling non-open coordinates into `shipped` artifacts and with zero dependency on South Korean Juso files.

Kyrgyzstan operates a dual addressing regime documented in the UPU Postal Addressing Systems description (`kgzEn.pdf`, `2019-3`, sha256 `3bbe1f5f962162e0f42d6ab65f66ad6327e468aeec167be351a2b9d16d655ddd`): legacy microdistrict (`микрорайон` / `кичи район`), street (`көчө` / `улица`), building, apartment, and oblast addressing in Kyrgyz and Russian Cyrillic (`Cyrl`) alongside ISO 19160-1 road-name and building-number addressing (`193, Avenue Chuy, apt. 28`, `720001 BISHKEK`). Kyrgyzstan uses six-digit postcodes printed before the locality.

The shared rules for reading a publisher's terms sit in `packages/corpus/AGENTS.md` under "License election". This file states only the country's legal position on address data.
