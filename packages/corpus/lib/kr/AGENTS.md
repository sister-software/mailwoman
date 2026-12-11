# AGENTS.md — corpus sources for South Korea

## How this repository elects address data

The Copyright Act of the Republic of Korea, Articles 93 to 98, gives a database producer exclusive rights over reproduction and distribution of all or a substantial part of a database for five years.

The road-name address database is such a database, so it is elected on the ministry's own statement on data.go.kr.

This repository has adopted no factual-data reading for South Korea. Its rows are elected only on the publisher's own grant, read as `../../AGENTS.md` "License election" describes.

## Coordinate export restriction and domestic residency

South Korea's Road Name Address Act Article 25(10) (`도로명주소법 제25조 제10항`) prohibits taking a road-name address base map (`주소정보기본도`) or guide map (`주소정보안내도`) containing disclosure-restricted spatial information out of the Republic of Korea without permission from the Minister of the Interior and Safety. Provision of the ministry's entrance-coordinate summary (`도로명주소 위치정보요약DB`) and electronic address map (`도로명주소 전자지도`) also requires a separate application and purpose-of-use review under Enforcement Decree Article 46 (`시행령 제46조`, `시행규칙 제53조`, `별지 제32호서식`).

Because of those restrictions, coordinate products and OpenAddresses `kr/*` (`entrc_<region>.txt`) extracts are refused for corpus ingest and public distribution (`kr-property-building-2` in `packages/corpus/data/address-source-register.json`). Only the unrestricted, text-only address databases (`도로명주소 주소DB`, product ID `8`, `data.go.kr/data/15050417/fileData.do`, and `영문도로명주소DB`, product ID `2`, `data.go.kr/data/15050414/fileData.do`, carrying zero coordinates and labeled `이용허락범위 제한 없음` on `data.go.kr`, archived at `internal/records/evidence/rights/kr-juso-text-2026-12-11/`) may be fetched by `packages/corpus/lib/kr/tools/fetch/juso.ts` and read by `packages/corpus/lib/kr/adapters/juso/`. Both readers (`label-rows.ts`, `english-rows.ts`) and the coordinate-free text-only builder (`packages/corpus/lib/kr/corpus/text-corpus.ts`) enforce `assertCoordinateFreeJusoArchive` and `assertCoordinateFreeJusoRow` (`coordinate-check.ts`) to reject any `entrc_*.txt`, `korea-feb2017.zip`, spatial map file, or coordinate-valued row before parsing. Any layer built from Korean coordinate products must record `LicenseRef-KR-Juso-Coordinates-Domestic-Only` (`LicenseObligation.DataResidency`), stay at tier `build-local` or `private`, and never ship at tier `shipped`. See `docs/superpowers/plans/counsel-dossier.md` §4 for the full chain-of-custody record.

The shared rules for reading a publisher's terms are in `packages/corpus/AGENTS.md` under "License election". This file states only the country's legal position on address data. Those rules defer to it.
