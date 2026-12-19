# SIGSPATIAL 2026 MESSY STREETS Gold Tier evaluation

Ran at: `2026-12-18T23:48:18.940Z`  
Mailwoman: `13.0.0` (`acccdf6f55da`), model `neural-weights-en-us@12.6.0` (`model.onnx`), gazetteer `candidate-global-2026-12-18a.db`  
Upstream benchmark: `EdGaere/MessyStreets@4a015b2da2bb` (`gold.jsonl` SHA-256 `0cd96c9651e8ecb437dfd56b6c90fabc2e9e062497d3051f34a32fe37a00258b`), workers: `8`

All values below report **mean ± 2 SEM** across the 10 runs of 100 observations per resolution (3,000 scored observations, 959 distinct verbatim Web Data Commons inputs), matching `error_bars.py` in `EdGaere/MessyStreets`. Mailwoman ran bare, hintless top-1 forward geocodes (`countryScope: "none"`). Baseline geocoder rows come directly from `artifact/data/expected/table4.json` in the upstream release (June 2026 measurements); rows marked `(ext)` were evaluated in the upstream artifact and trimmed from the four-page camera-ready Table 4.

## Table 4 comparison (mean ± 2 SEM, %)

| Engine                   | CRR (%)     | GH1 ±2500 km (%) | GH4 ±20 km (%) | GH6 ±0.6 km (%) |
| ------------------------ | ----------- | ---------------- | -------------- | --------------- |
| Google Maps API v3       | 100.0 ± 0.0 | 100.0 ± 0.0      | 98.6 ± 0.7     | 88.3 ± 2.0      |
| MapQuest API             | 100.0 ± 0.0 | 98.5 ± 0.5       | 97.1 ± 0.5     | 84.0 ± 1.5      |
| ArcGIS API               | 99.8 ± 0.3  | 99.8 ± 0.3       | 97.9 ± 1.3     | 85.3 ± 2.8      |
| **mailwoman-plus-osm**   | 99.8 ± 0.3  | 99.2 ± 0.3       | 92.6 ± 1.3     | 69.6 ± 3.2      |
| Geoapify API (ext)       | 99.7 ± 0.4  | 99.2 ± 0.5       | 96.3 ± 1.2     | 79.1 ± 3.7      |
| **mailwoman-permissive** | 99.7 ± 0.3  | 99.1 ± 0.4       | 90.8 ± 2.2     | 63.8 ± 3.2      |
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
| mailwoman-permissive | 959      | 956      | 3         | 53.1%    | 75.6%   | 89.9%   | 96.8%    | 73 m       | 4.71 km | 21.4 s (44.7 qps) |
| mailwoman-plus-osm   | 959      | 957      | 2         | 58.9%    | 80.9%   | 92.0%   | 97.2%    | 54 m       | 3.50 km | 21.9 s (43.8 qps) |

## GH6 miss breakdown (distinct inputs)

| Arm                  | Abstain | Wrong GH1 | Wrong GH4 | Wrong GH6 (right GH4) | Top resolution tiers                                                        |
| -------------------- | ------- | --------- | --------- | --------------------- | --------------------------------------------------------------------------- |
| mailwoman-permissive | 3       | 6         | 81        | 259                   | address_point: 446, admin: 189, postcode: 157, street: 94, interpolated: 69 |
| mailwoman-plus-osm   | 2       | 6         | 64        | 220                   | address_point: 493, street: 156, admin: 139, postcode: 98, interpolated: 69 |

### Largest GH6 misses: `mailwoman-permissive` (showing 20)

| Input                                                                                                  | Category  | Expected GH6 | Observed GH6 | Distance   | Tier     | Source |
| ------------------------------------------------------------------------------------------------------ | --------- | ------------ | ------------ | ---------- | -------- | ------ |
| Henryka Sienkiewicza 55A Białystok 15-002 PL                                                           | abstain   | u92qr1       | —            | —          | admin    | —      |
| Marynarki Wojennej, 39A Stare Pole Pomorskie 82-220 PL                                                 | abstain   | u3tet0       | —            | —          | admin    | —      |
| Plac Wolności 4 Bielawa Dolnośląskie 58-260 PL                                                         | abstain   | u35b64       | —            | —          | admin    | —      |
| Av. Pedro Luro 10420 Mar Del Plata 7600 AR                                                             | wrong_gh1 | 69r009       | 9ynjez       | 8855.29 km | admin    | —      |
| Carrera 12a #78-40 Bogotá, 110221 CO 110221 CO                                                         | wrong_gh1 | d2g6dc       | 9wuvy5       | 4962.36 km | admin    | —      |
| Calle 10 N 42-28 Global Medellín 50021 Colômbia                                                        | wrong_gh1 | d34726       | 6ummhn       | 4153.02 km | admin    | —      |
| Centrumlaan 1 NINOVE 9400 BE                                                                           | wrong_gh4 | u14c5m       | u2zssv       | 1273.89 km | admin    | —      |
| Wittichstraße 3 Darmstadt Hessen • 64295 DE                                                            | wrong_gh4 | u0y5sm       | u67zcr       | 1142.73 km | admin    | —      |
| Camperveer 1 Kamperland Zeeland 4493 NL                                                                | wrong_gh4 | u14t7f       | u2d1yv       | 853.24 km  | postcode | —      |
| 츄오구기타5죠니시3쵸메아피아 B1F 삿포로시 홋카이도 060-0005 JP                                         | wrong_gh4 | xpst08       | xn6mw6       | 809.71 km  | admin    | —      |
| Rua Tucumã, 199 São Paulo Jardim Europa 01455-010 Brasil                                               | wrong_gh4 | 6gycce       | 6g3fg3       | 760.38 km  | admin    | —      |
| IX/6897, Malhotra Gali, Near Mahavir Chowk, Gandhi Nagar, Delhi Gandhi Nagar Market Delhi 110031 India | wrong_gh4 | ttngn1       | ts5sjj       | 759.69 km  | admin    | —      |
| Piazza Polvica, 9 Tramonti Salerno 84010 IT                                                            | wrong_gh1 | sr4rt0       | u21p7n       | 642.06 km  | admin    | —      |
| Humboldtstraße 58 Hamburg, Germany 20083 Germany                                                       | wrong_gh4 | u1x0u0       | u2838v       | 618.64 km  | postcode | —      |
| Carrer de la Ciutat de Granada Barcelona 8005 ES                                                       | wrong_gh1 | sp3ed0       | ezjs16       | 498.23 km  | admin    | —      |
| Rue de la Riaille Saint-Marcel-d'Ardèche Sur les bords du Rhône 07700 FR                               | wrong_gh1 | spgk1j       | u037kb       | 359.38 km  | admin    | —      |
| 27650 Wild Bloom Bexar County Texas 78260 United States                                                | wrong_gh4 | 9v3cn8       | 9vhx9z       | 354.97 km  | admin    | —      |
| Port of Spetses Spetses Town Saronic Islands 18050 Greece                                              | wrong_gh4 | sw8knb       | srp3rx       | 289.28 km  | admin    | —      |
| Berlamino de Mendonça Foz do Iguaçu Paraná 85851100 Brasil                                             | wrong_gh4 | 6g3ntv       | 6geh2d       | 282.47 km  | admin    | —      |
| г. Барнаул, ул. Балтийская, 81 Барнаул Алтайский край 656067 Россия                                    | wrong_gh4 | vc7rrv       | vc9kdx       | 225.16 km  | admin    | —      |

### Largest GH6 misses: `mailwoman-plus-osm` (showing 20)

| Input                                                                                                                                                              | Category  | Expected GH6 | Observed GH6 | Distance   | Tier     | Source |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | ------------ | ------------ | ---------- | -------- | ------ |
| Marynarki Wojennej, 39A Stare Pole Pomorskie 82-220 PL                                                                                                             | abstain   | u3tet0       | —            | —          | admin    | —      |
| Plac Wolności 4 Bielawa Dolnośląskie 58-260 PL                                                                                                                     | abstain   | u35b64       | —            | —          | admin    | —      |
| Av. Pedro Luro 10420 Mar Del Plata 7600 AR                                                                                                                         | wrong_gh1 | 69r009       | 9ynjez       | 8855.29 km | admin    | —      |
| Carrera 12a #78-40 Bogotá, 110221 CO 110221 CO                                                                                                                     | wrong_gh1 | d2g6dc       | 9wuvy5       | 4962.36 km | admin    | —      |
| Calle 10 N 42-28 Global Medellín 50021 Colômbia                                                                                                                    | wrong_gh1 | d34726       | 6ummhn       | 4153.02 km | admin    | —      |
| Centrumlaan 1 NINOVE 9400 BE                                                                                                                                       | wrong_gh4 | u14c5m       | u2zssv       | 1273.89 km | admin    | —      |
| Camperveer 1 Kamperland Zeeland 4493 NL                                                                                                                            | wrong_gh4 | u14t7f       | u2d1yv       | 853.24 km  | postcode | —      |
| 츄오구기타5죠니시3쵸메아피아 B1F 삿포로시 홋카이도 060-0005 JP                                                                                                     | wrong_gh4 | xpst08       | xn6mw6       | 809.71 km  | admin    | —      |
| Rua Tucumã, 199 São Paulo Jardim Europa 01455-010 Brasil                                                                                                           | wrong_gh4 | 6gycce       | 6g3fg3       | 760.38 km  | admin    | —      |
| IX/6897, Malhotra Gali, Near Mahavir Chowk, Gandhi Nagar, Delhi Gandhi Nagar Market Delhi 110031 India                                                             | wrong_gh4 | ttngn1       | ts5sjj       | 759.69 km  | admin    | —      |
| Piazza Polvica, 9 Tramonti Salerno 84010 IT                                                                                                                        | wrong_gh1 | sr4rt0       | u21p7n       | 642.06 km  | admin    | —      |
| Carrer de la Ciutat de Granada Barcelona 8005 ES                                                                                                                   | wrong_gh1 | sp3ed0       | ezjs16       | 498.23 km  | admin    | —      |
| Rue de la Riaille Saint-Marcel-d'Ardèche Sur les bords du Rhône 07700 FR                                                                                           | wrong_gh1 | spgk1j       | u037kb       | 359.38 km  | admin    | —      |
| 27650 Wild Bloom Bexar County Texas 78260 United States                                                                                                            | wrong_gh4 | 9v3cn8       | 9vhx9z       | 354.97 km  | admin    | —      |
| Port of Spetses Spetses Town Saronic Islands 18050 Greece                                                                                                          | wrong_gh4 | sw8knb       | srp3rx       | 289.28 km  | admin    | —      |
| Berlamino de Mendonça Foz do Iguaçu Paraná 85851100 Brasil                                                                                                         | wrong_gh4 | 6g3ntv       | 6geh2d       | 282.47 km  | admin    | —      |
| г. Барнаул, ул. Балтийская, 81 Барнаул Алтайский край 656067 Россия                                                                                                | wrong_gh4 | vc7rrv       | vc9kdx       | 225.16 km  | admin    | —      |
| Relook Hotel, Plot No – 2, New Digha Sea Side Picnic Spot, Mini Holiday Home Sector, New Digha Purba Medinipur, Digha, West Bengal 721463. Digha West Bengal India | wrong_gh4 | tgy4zp       | tunkqk       | 186.32 km  | admin    | —      |
| 1703, HDS Tower, Cluster F, JLT Dubai P.O. Box 72484 United Arab Emirates                                                                                          | wrong_gh4 | thrnwu       | thnzhu       | 153.02 km  | admin    | —      |
| Rúa Cidade de Vigo nº 10- Entrpl- C Lugo Lugo 27002 España                                                                                                         | wrong_gh4 | ez3xxr       | ezdssh       | 141.33 km  | postcode | —      |
