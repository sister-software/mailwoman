# SIGSPATIAL 2026 MESSY STREETS Gold Tier evaluation

Ran at: `2026-12-19T23:07:12.523Z`  
Mailwoman: `13.1.0` (`bd355dc29987`), model `neural-weights-en-us@13.1.0` (`model.onnx`), gazetteer `candidate-global-2026-12-18a.db`  
Upstream benchmark: `EdGaere/MessyStreets@4a015b2da2bb` (`gold.jsonl` SHA-256 `0cd96c9651e8ecb437dfd56b6c90fabc2e9e062497d3051f34a32fe37a00258b`), workers: `8`

All values below report **mean ± 2 SEM** across the 10 runs of 100 observations per resolution (3,000 scored observations, 959 distinct verbatim Web Data Commons inputs), matching `error_bars.py` in `EdGaere/MessyStreets`. Mailwoman ran bare, hintless top-1 forward geocodes (`countryScope: "none"`). Baseline geocoder rows come directly from `artifact/data/expected/table4.json` in the upstream release (June 2026 measurements); rows marked `(ext)` were evaluated in the upstream artifact and trimmed from the four-page camera-ready Table 4.

## Table 4 comparison (mean ± 2 SEM, %)

| Engine                   | CRR (%)     | GH1 ±2500 km (%) | GH4 ±20 km (%) | GH6 ±0.6 km (%) |
| ------------------------ | ----------- | ---------------- | -------------- | --------------- |
| Google Maps API v3       | 100.0 ± 0.0 | 100.0 ± 0.0      | 98.6 ± 0.7     | 88.3 ± 2.0      |
| MapQuest API             | 100.0 ± 0.0 | 98.5 ± 0.5       | 97.1 ± 0.5     | 84.0 ± 1.5      |
| **mailwoman-plus-osm**   | 99.9 ± 0.2  | 99.3 ± 0.4       | 92.3 ± 1.5     | 69.3 ± 4.0      |
| **mailwoman-permissive** | 99.9 ± 0.2  | 99.3 ± 0.4       | 90.8 ± 2.0     | 63.5 ± 4.1      |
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
| mailwoman-permissive | 959      | 958      | 1         | 53.1%    | 75.7%   | 90.0%   | 97.0%    | 75 m       | 4.92 km | 33.3 s (28.8 qps) |
| mailwoman-plus-osm   | 959      | 958      | 1         | 59.0%    | 80.5%   | 91.9%   | 97.2%    | 54 m       | 3.51 km | 36.7 s (26.1 qps) |

## GH6 miss breakdown (distinct inputs)

| Arm                  | Abstain | Wrong GH1 | Wrong GH4 | Wrong GH6 (right GH4) | Top resolution tiers                                                         |
| -------------------- | ------- | --------- | --------- | --------------------- | ---------------------------------------------------------------------------- |
| mailwoman-permissive | 1       | 6         | 82        | 263                   | address_point: 439, admin: 194, postcode: 149, street: 104, interpolated: 68 |
| mailwoman-plus-osm   | 1       | 6         | 67        | 221                   | address_point: 486, street: 165, admin: 144, postcode: 90, interpolated: 68  |

### Largest GH6 misses: `mailwoman-permissive` (showing 20)

| Input                                                                                            | Category  | Expected GH6 | Observed GH6 | Distance   | Tier     | Source |
| ------------------------------------------------------------------------------------------------ | --------- | ------------ | ------------ | ---------- | -------- | ------ |
| Av. Dr. Arturo Frondizi - Parque Industrial Pilar Pilar Buenos Aires (GBA) 1629 Argentina (País) | abstain   | 69yh4k       | —            | —          | admin    | —      |
| Av. Pedro Luro 10420 Mar Del Plata 7600 AR                                                       | wrong_gh1 | 69r009       | 9ynjez       | 8855.29 km | admin    | —      |
| Södra Blasieholmshamnen 6 Stockholm 111 48 SE                                                    | wrong_gh1 | u6sce2       | wydrw6       | 7410.51 km | postcode | —      |
| Carrera 12a #78-40 Bogotá, 110221 CO 110221 CO                                                   | wrong_gh1 | d2g6dc       | 9wuvy5       | 4962.36 km | admin    | —      |
| Calle 10 N 42-28 Global Medellín 50021 Colômbia                                                  | wrong_gh1 | d34726       | 6ummhn       | 4153.02 km | admin    | —      |
| Россия, г. Липецк, Товарный пр-д, д.3, каб.1 Липецк Липецкая Область 348000 Россия               | wrong_gh1 | uck57g       | y56b0n       | 3297.94 km | admin    | —      |
| 츄오구기타5죠니시3쵸메아피아 B1F 삿포로시 홋카이도 060-0005 JP                                   | wrong_gh4 | xpst08       | xn6mw6       | 809.71 km  | admin    | —      |
| Rua Tucumã, 199 São Paulo Jardim Europa 01455-010 Brasil                                         | wrong_gh4 | 6gycce       | 6g3fg3       | 760.38 km  | admin    | —      |
| SKN Complex, Dindigul Main Road, SBI Colony Batlagundu Dindigul 624202 India                     | wrong_gh4 | t9z3ce       | tdth3q       | 623.28 km  | admin    | —      |
| Humboldtstraße 58 Hamburg, Germany 20083 Germany                                                 | wrong_gh4 | u1x0u0       | u2838v       | 618.64 km  | postcode | —      |
| 16 SOI BANGBON 5 SOI 3, BANGBON NUEA, BANGBON BANGKOK 10150 TH                                   | wrong_gh4 | w4rmeg       | w6ded3       | 499.72 km  | admin    | —      |
| WYNYARD STATION SYDNEY NSW 2000 AU                                                               | wrong_gh4 | r3gx2f       | r60pps       | 456.01 km  | admin    | —      |
| 中央区中山手通4丁目1−11 神戸市 兵庫県 650-0004 JP                                                | wrong_gh4 | xn0jk5       | xn76ut       | 430.99 km  | admin    | —      |
| Rue de la Riaille Saint-Marcel-d'Ardèche Sur les bords du Rhône 07700 FR                         | wrong_gh1 | spgk1j       | u037kb       | 359.38 km  | admin    | —      |
| 27650 Wild Bloom Bexar County Texas 78260 United States                                          | wrong_gh4 | 9v3cn8       | 9vhx9z       | 354.97 km  | admin    | —      |
| Port of Spetses Spetses Town Saronic Islands 18050 Greece                                        | wrong_gh4 | sw8knb       | srp3rx       | 289.28 km  | admin    | —      |
| г. Барнаул, ул. Балтийская, 81 Барнаул Алтайский край 656067 Россия                              | wrong_gh4 | vc7rrv       | vc9kdx       | 225.16 km  | admin    | —      |
| 1703, HDS Tower, Cluster F, JLT Dubai P.O. Box 72484 United Arab Emirates                        | wrong_gh4 | thrnwu       | thnzhu       | 153.02 km  | admin    | —      |
| Rúa Cidade de Vigo nº 10- Entrpl- C Lugo Lugo 27002 España                                       | wrong_gh4 | ez3xxr       | ezdsey       | 141.51 km  | admin    | —      |
| Felix Mariano Lluberes 8, Gascue Santo Domingo 00001 Dominican Republic                          | wrong_gh4 | d7q313       | d7mssy       | 119.19 km  | admin    | —      |

### Largest GH6 misses: `mailwoman-plus-osm` (showing 20)

| Input                                                                                            | Category  | Expected GH6 | Observed GH6 | Distance   | Tier     | Source |
| ------------------------------------------------------------------------------------------------ | --------- | ------------ | ------------ | ---------- | -------- | ------ |
| Av. Dr. Arturo Frondizi - Parque Industrial Pilar Pilar Buenos Aires (GBA) 1629 Argentina (País) | abstain   | 69yh4k       | —            | —          | admin    | —      |
| Av. Pedro Luro 10420 Mar Del Plata 7600 AR                                                       | wrong_gh1 | 69r009       | 9ynjez       | 8855.29 km | admin    | —      |
| Södra Blasieholmshamnen 6 Stockholm 111 48 SE                                                    | wrong_gh1 | u6sce2       | wydrw6       | 7410.51 km | postcode | —      |
| Carrera 12a #78-40 Bogotá, 110221 CO 110221 CO                                                   | wrong_gh1 | d2g6dc       | 9wuvy5       | 4962.36 km | admin    | —      |
| Calle 10 N 42-28 Global Medellín 50021 Colômbia                                                  | wrong_gh1 | d34726       | 6ummhn       | 4153.02 km | admin    | —      |
| Россия, г. Липецк, Товарный пр-д, д.3, каб.1 Липецк Липецкая Область 348000 Россия               | wrong_gh1 | uck57g       | y56b0n       | 3297.94 km | admin    | —      |
| 츄오구기타5죠니시3쵸메아피아 B1F 삿포로시 홋카이도 060-0005 JP                                   | wrong_gh4 | xpst08       | xn6mw6       | 809.71 km  | admin    | —      |
| Rua Tucumã, 199 São Paulo Jardim Europa 01455-010 Brasil                                         | wrong_gh4 | 6gycce       | 6g3fg3       | 760.38 km  | admin    | —      |
| SKN Complex, Dindigul Main Road, SBI Colony Batlagundu Dindigul 624202 India                     | wrong_gh4 | t9z3ce       | tdth3q       | 623.28 km  | admin    | —      |
| 16 SOI BANGBON 5 SOI 3, BANGBON NUEA, BANGBON BANGKOK 10150 TH                                   | wrong_gh4 | w4rmeg       | w6ded3       | 499.72 km  | admin    | —      |
| WYNYARD STATION SYDNEY NSW 2000 AU                                                               | wrong_gh4 | r3gx2f       | r60pps       | 456.01 km  | admin    | —      |
| 中央区中山手通4丁目1−11 神戸市 兵庫県 650-0004 JP                                                | wrong_gh4 | xn0jk5       | xn76ut       | 430.99 km  | admin    | —      |
| Rue de la Riaille Saint-Marcel-d'Ardèche Sur les bords du Rhône 07700 FR                         | wrong_gh1 | spgk1j       | u037kb       | 359.38 km  | admin    | —      |
| 27650 Wild Bloom Bexar County Texas 78260 United States                                          | wrong_gh4 | 9v3cn8       | 9vhx9z       | 354.97 km  | admin    | —      |
| Port of Spetses Spetses Town Saronic Islands 18050 Greece                                        | wrong_gh4 | sw8knb       | srp3rx       | 289.28 km  | admin    | —      |
| г. Барнаул, ул. Балтийская, 81 Барнаул Алтайский край 656067 Россия                              | wrong_gh4 | vc7rrv       | vc9kdx       | 225.16 km  | admin    | —      |
| 1703, HDS Tower, Cluster F, JLT Dubai P.O. Box 72484 United Arab Emirates                        | wrong_gh4 | thrnwu       | thnzhu       | 153.02 km  | admin    | —      |
| Rúa Cidade de Vigo nº 10- Entrpl- C Lugo Lugo 27002 España                                       | wrong_gh4 | ez3xxr       | ezdsey       | 141.51 km  | admin    | —      |
| Felix Mariano Lluberes 8, Gascue Santo Domingo 00001 Dominican Republic                          | wrong_gh4 | d7q313       | d7mssy       | 119.19 km  | admin    | —      |
| Shelbourne Road, Pembroke West A ED, Dublin 4, Leinster Dublin Co.Dublin D04 CX95 Ireland        | wrong_gh4 | gc7x6j       | gc73ss       | 114.10 km  | admin    | —      |
