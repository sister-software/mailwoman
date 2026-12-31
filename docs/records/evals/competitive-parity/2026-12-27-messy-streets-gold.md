# SIGSPATIAL 2026 MESSY STREETS Gold Tier evaluation

Ran at: `2026-12-27T21:18:02.549Z`  
Mailwoman: `13.1.0` (`e8d40959b1d7`), model `neural-weights-en-us@14.0.0` (`model.onnx`), gazetteer `candidate-global-2026-12-21a.db`  
Upstream benchmark: `EdGaere/MessyStreets@4a015b2da2bb` (`gold.jsonl` SHA-256 `0cd96c9651e8ecb437dfd56b6c90fabc2e9e062497d3051f34a32fe37a00258b`), workers: `8`

All values below report **mean ± 2 SEM** across the 10 runs of 100 observations per resolution (3,000 scored observations, 959 distinct verbatim Web Data Commons inputs), matching `error_bars.py` in `EdGaere/MessyStreets`. Mailwoman ran bare, hintless top-1 forward geocodes (`countryScope: "none"`). Baseline geocoder rows come directly from `artifact/data/expected/table4.json` in the upstream release (June 2026 measurements); rows marked `(ext)` were evaluated in the upstream artifact and trimmed from the four-page camera-ready Table 4.

## Table 4 comparison (mean ± 2 SEM, %)

| Engine                   | CRR (%)     | GH1 ±2500 km (%) | GH4 ±20 km (%) | GH6 ±0.6 km (%) |
| ------------------------ | ----------- | ---------------- | -------------- | --------------- |
| Google Maps API v3       | 100.0 ± 0.0 | 100.0 ± 0.0      | 98.6 ± 0.7     | 88.3 ± 2.0      |
| **mailwoman-plus-osm**   | 100.0 ± 0.0 | 99.7 ± 0.3       | 92.7 ± 1.3     | 70.9 ± 2.9      |
| **mailwoman-permissive** | 100.0 ± 0.0 | 99.7 ± 0.3       | 91.6 ± 1.7     | 65.9 ± 3.0      |
| MapQuest API             | 100.0 ± 0.0 | 98.5 ± 0.5       | 97.1 ± 0.5     | 84.0 ± 1.5      |
| ArcGIS API               | 99.8 ± 0.3  | 99.8 ± 0.3       | 97.9 ± 1.3     | 85.3 ± 2.8      |
| Geoapify API (ext)       | 99.7 ± 0.4  | 99.2 ± 0.5       | 96.3 ± 1.2     | 79.1 ± 3.7      |
| Here API v7 (ext)        | 99.1 ± 0.6  | 99.0 ± 0.5       | 97.6 ± 0.5     | 85.1 ± 2.0      |
| Mapbox API (ext)         | 99.1 ± 0.5  | 98.6 ± 0.7       | 95.1 ± 1.5     | 81.0 ± 2.9      |
| OpenCage API             | 98.4 ± 1.0  | 97.4 ± 1.0       | 90.2 ± 1.8     | 68.2 ± 2.9      |
| Azure Maps API (ext)     | 97.2 ± 0.8  | 97.1 ± 0.9       | 94.8 ± 1.5     | 81.3 ± 3.7      |
| Pelias API               | 96.6 ± 1.8  | 94.1 ± 2.5       | 85.9 ± 3.3     | 67.8 ± 4.4      |
| TomTom API (ext)         | 94.0 ± 1.3  | 93.9 ± 1.4       | 91.8 ± 1.7     | 79.4 ± 3.6      |
| Komoot Photon API        | 88.1 ± 1.0  | 88.0 ± 1.1       | 84.9 ± 1.1     | 62.8 ± 2.5      |
| Nominatim API            | 68.2 ± 4.3  | 68.2 ± 4.3       | 66.6 ± 4.7     | 55.6 ± 3.6      |

## Mailwoman distinct-input distance and latency diagnostics

| Arm                  | Distinct | Answered | Abstained | <= 100 m | <= 1 km | <= 5 km | <= 25 km | Median err | p90 err | Wall / QPS        |
| -------------------- | -------- | -------- | --------- | -------- | ------- | ------- | -------- | ---------- | ------- | ----------------- |
| mailwoman-permissive | 959      | 959      | 0         | 55.6%    | 77.7%   | 90.8%   | 97.8%    | 64 m       | 4.34 km | 25.6 s (37.5 qps) |
| mailwoman-plus-osm   | 959      | 959      | 0         | 60.7%    | 81.8%   | 92.5%   | 97.8%    | 48 m       | 3.36 km | 25.2 s (38.1 qps) |

## GH6 miss breakdown (distinct inputs)

| Arm                  | Abstain | Wrong GH1 | Wrong GH4 | Wrong GH6 (right GH4) | Top resolution tiers                                                         |
| -------------------- | ------- | --------- | --------- | --------------------- | ---------------------------------------------------------------------------- |
| mailwoman-permissive | 0       | 3         | 78        | 249                   | address_point: 482, postcode: 171, admin: 155, street: 89, interpolated: 58  |
| mailwoman-plus-osm   | 0       | 3         | 67        | 211                   | address_point: 529, street: 144, admin: 115, postcode: 109, interpolated: 58 |

### Largest GH6 misses: `mailwoman-permissive` (showing 20)

| Input                                                                                             | Category  | Expected GH6 | Observed GH6 | Distance   | Tier          | Source |
| ------------------------------------------------------------------------------------------------- | --------- | ------------ | ------------ | ---------- | ------------- | ------ |
| Δωρίδος 2 & Λεωφόρος Ειρήνης 14 Ταύρος Αττική 177 78 Greece                                       | wrong_gh1 | swbb50       | dr2dcg       | 8158.07 km | admin         | —      |
| 16 SOI BANGBON 5 SOI 3, BANGBON NUEA, BANGBON BANGKOK 10150 TH                                    | wrong_gh1 | w4rmeg       | qqguym       | 2315.06 km | postcode      | —      |
| Rua Tucumã, 199 São Paulo Jardim Europa 01455-010 Brasil                                          | wrong_gh4 | 6gycce       | 6vuu0s       | 1330.28 km | admin         | —      |
| rua francisco percinoto, Martinópolis - SP São Paulo 19505-000 BR                                 | wrong_gh4 | 6u5du6       | 6vuu0s       | 1133.00 km | admin         | —      |
| 츄오구기타5죠니시3쵸메아피아 B1F 삿포로시 홋카이도 060-0005 JP                                    | wrong_gh4 | xpst08       | xn6mw6       | 809.71 km  | admin         | —      |
| Humboldtstraße 58 Hamburg, Germany 20083 Germany                                                  | wrong_gh4 | u1x0u0       | u2838v       | 618.64 km  | postcode      | —      |
| 144 rue de la République Fontenay-le-Comte 85200 FR                                               | wrong_gh1 | gbr2mf       | spgddg       | 529.81 km  | address_point | ban:fr |
| 27650 Wild Bloom Bexar County Texas 78260 United States                                           | wrong_gh4 | 9v3cn8       | 9vhx9z       | 354.97 km  | admin         | —      |
| Rua Serafim Valandro, 493 - Centro, Santa Maria-RS Santa Maria Rio Grande do Sul 97010-480 Brasil | wrong_gh4 | 6f9xpk       | 6f6cjk       | 316.56 km  | admin         | —      |
| Port of Spetses Spetses Town Saronic Islands 18050 Greece                                         | wrong_gh4 | sw8knb       | srp3rx       | 289.28 km  | admin         | —      |
| Berlamino de Mendonça Foz do Iguaçu Paraná 85851100 Brasil                                        | wrong_gh4 | 6g3ntv       | 6geh2d       | 282.47 km  | admin         | —      |
| г. Барнаул, ул. Балтийская, 81 Барнаул Алтайский край 656067 Россия                               | wrong_gh4 | vc7rrv       | vc9kdx       | 225.16 km  | admin         | —      |
| Rúa Cidade de Vigo nº 10- Entrpl- C Lugo Lugo 27002 España                                        | wrong_gh4 | ez3xxr       | ezdssh       | 141.33 km  | postcode      | —      |
| Felix Mariano Lluberes 8, Gascue Santo Domingo 00001 Dominican Republic                           | wrong_gh4 | d7q313       | d7mssy       | 119.19 km  | admin         | —      |
| Shelbourne Road, Pembroke West A ED, Dublin 4, Leinster Dublin Co.Dublin D04 CX95 Ireland         | wrong_gh4 | gc7x6j       | gc6myw       | 108.13 km  | admin         | —      |
| улица Колесанова 11 Иваново Иваново 153008 RU                                                     | wrong_gh4 | ufjhhv       | ucvrxg       | 93.89 km   | postcode      | —      |
| Van Loonstraat 122 Leeuwarden Fryslân 8932 Nederland                                              | wrong_gh4 | u1knee       | u17fvp       | 73.54 km   | admin         | —      |
| 26 Đ. Đậu Yên, Trung Đô, Thành phố Vinh Nghệ An 43130 VN                                          | wrong_gh4 | w774jh       | w76g7f       | 48.67 km   | admin         | —      |
| Via Del Gelseto Sn Tursi Matera 75028 IT                                                          | wrong_gh4 | sr5syy       | sr5z3g       | 48.34 km   | admin         | —      |
| Alfarheimgata 4 Tynset Hedmark 2500 NO                                                            | wrong_gh4 | u5pdm1       | u5p7e0       | 33.44 km   | admin         | —      |

### Largest GH6 misses: `mailwoman-plus-osm` (showing 20)

| Input                                                                                             | Category  | Expected GH6 | Observed GH6 | Distance   | Tier          | Source           |
| ------------------------------------------------------------------------------------------------- | --------- | ------------ | ------------ | ---------- | ------------- | ---------------- |
| Δωρίδος 2 & Λεωφόρος Ειρήνης 14 Ταύρος Αττική 177 78 Greece                                       | wrong_gh1 | swbb50       | dr2dcg       | 8158.07 km | admin         | —                |
| 16 SOI BANGBON 5 SOI 3, BANGBON NUEA, BANGBON BANGKOK 10150 TH                                    | wrong_gh1 | w4rmeg       | qqguym       | 2315.06 km | postcode      | —                |
| Rua Tucumã, 199 São Paulo Jardim Europa 01455-010 Brasil                                          | wrong_gh4 | 6gycce       | 6vuu0s       | 1330.28 km | admin         | —                |
| rua francisco percinoto, Martinópolis - SP São Paulo 19505-000 BR                                 | wrong_gh4 | 6u5du6       | 6vuu0s       | 1133.00 km | admin         | —                |
| 츄오구기타5죠니시3쵸메아피아 B1F 삿포로시 홋카이도 060-0005 JP                                    | wrong_gh4 | xpst08       | xn6mw6       | 809.71 km  | admin         | —                |
| 144 rue de la République Fontenay-le-Comte 85200 FR                                               | wrong_gh1 | gbr2mf       | spgddg       | 529.81 km  | address_point | ban:fr           |
| 27650 Wild Bloom Bexar County Texas 78260 United States                                           | wrong_gh4 | 9v3cn8       | 9vhx9z       | 354.97 km  | admin         | —                |
| Rua Serafim Valandro, 493 - Centro, Santa Maria-RS Santa Maria Rio Grande do Sul 97010-480 Brasil | wrong_gh4 | 6f9xpk       | 6f6cjk       | 316.56 km  | admin         | —                |
| Port of Spetses Spetses Town Saronic Islands 18050 Greece                                         | wrong_gh4 | sw8knb       | srp3rx       | 289.28 km  | admin         | —                |
| Berlamino de Mendonça Foz do Iguaçu Paraná 85851100 Brasil                                        | wrong_gh4 | 6g3ntv       | 6geh2d       | 282.47 km  | admin         | —                |
| г. Барнаул, ул. Балтийская, 81 Барнаул Алтайский край 656067 Россия                               | wrong_gh4 | vc7rrv       | vc9kdx       | 225.16 km  | admin         | —                |
| Rúa Cidade de Vigo nº 10- Entrpl- C Lugo Lugo 27002 España                                        | wrong_gh4 | ez3xxr       | ezdssh       | 141.33 km  | postcode      | —                |
| Felix Mariano Lluberes 8, Gascue Santo Domingo 00001 Dominican Republic                           | wrong_gh4 | d7q313       | d7mssy       | 119.19 km  | admin         | —                |
| Shelbourne Road, Pembroke West A ED, Dublin 4, Leinster Dublin Co.Dublin D04 CX95 Ireland         | wrong_gh4 | gc7x6j       | gc6myw       | 108.13 km  | admin         | —                |
| улица Колесанова 11 Иваново Иваново 153008 RU                                                     | wrong_gh4 | ufjhhv       | ucvrxg       | 93.89 km   | postcode      | —                |
| Van Loonstraat 122 Leeuwarden Fryslân 8932 Nederland                                              | wrong_gh4 | u1knee       | u17fvp       | 73.54 km   | admin         | —                |
| Koblenzer Straße 28 Hachenburg 57627 DE                                                           | wrong_gh4 | u1j81y       | u0vnk6       | 55.47 km   | address_point | openstreetmap:de |
| 26 Đ. Đậu Yên, Trung Đô, Thành phố Vinh Nghệ An 43130 VN                                          | wrong_gh4 | w774jh       | w76g7f       | 48.67 km   | admin         | —                |
| Via Del Gelseto Sn Tursi Matera 75028 IT                                                          | wrong_gh4 | sr5syy       | sr5z3g       | 48.34 km   | admin         | —                |
| Alfarheimgata 4 Tynset Hedmark 2500 NO                                                            | wrong_gh4 | u5pdm1       | u5p7e0       | 33.44 km   | admin         | —                |
