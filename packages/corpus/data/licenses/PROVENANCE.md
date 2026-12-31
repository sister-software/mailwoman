# `corpus/data/licenses/` — retrieved license texts

This directory holds the copies that license decisions are read from. `ElectedLicense.retrievedCopy` in the source
register points to a file here, so a later reviewer checks the same text instead of the page as it reads that day.

A publisher's page changes over time. A license is versioned but the page that publishes it is not, so a decision
recorded against the page cannot be rechecked once the page changes. Each file here holds the text as retrieved, with
the URL and the retrieval date at its head, and is never edited after that. A correction requires a new retrieval.

These files elect no license. They are the texts a license reading would use, and every license decision in
`address-source-register.json` still reads `unchecked`.

## What is here

| file                                 | publisher                                            | retrieved  | how                                                                                 |
| ------------------------------------ | ---------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| `licence-ouverte-2.0.md`             | Etalab, for the French government                    | 2026-09-21 | `etalab/licence-ouverte`, `LO.md`                                                   |
| `sirene-publication.md`              | INSEE, via data.gouv.fr                              | 2026-09-21 | the dataset page                                                                    |
| `whosonfirst-licenses.md`            | Who's On First, originally Mapzen                    | 2026-09-21 | the docs page and the repo `LICENSE.md`                                             |
| `geonames-publication.md`            | GeoNames                                             | 2026-09-21 | the export readme and the about page                                                |
| `cdla-permissive-2.0.md`             | The Linux Foundation, stewarding the agreement       | 2026-09-21 | the SPDX license list, plain text                                                   |
| `nlod-2.0.md`                        | the responsible Norwegian ministry                   | 2026-09-21 | the SPDX license list, plain text                                                   |
| `national-address-database.md`       | United States Department of Transportation           | 2026-09-21 | the database's own disclaimer page                                                  |
| `es-sanidad-aviso-legal.md`          | Ministerio de Sanidad                                | 2026-11-14 | the ministry's legal notice page                                                    |
| `it-miur-iodl-2.0.md`                | Ministero dell'Istruzione e del Merito               | 2026-11-14 | the catalogue page and the IODL text                                                |
| `au-acnc-cc-by-3.0-au.md`            | Australian Charities and Not-for-profits Commission  | 2026-11-14 | the data.gov.au record and the legal code                                           |
| `nz-charities-cc-by-3.0-nz.md`       | Charities Services, Department of Internal Affairs   | 2026-11-14 | the open-data page, in a browser, and the legal code                                |
| `at-bev-adressregister-cc-by-4.0.md` | Bundesamt für Eich- und Vermessungswesen (BEV)       | 2026-12-02 | the BEV Adressregister download page and free-products index                        |
| `dk-dmikg-cc-by-4.0.md`              | DMI, Kort og Grunddata (formerly Klimadatastyrelsen) | 2026-12-02 | the DMIKG terms page, address register page, and INSPIRE ATOM feed                  |
| `jp-mlit-isj-pdl-1.0.md`             | MLIT Japan and Digital Agency                        | 2026-12-02 | the ISJ index, MLIT site terms (`agreement.html`), and Digital Agency PDL 1.0 text  |
| `ca-statcan-open-licence.md`         | Statistics Canada                                    | 2026-12-02 | the Statistics Canada Open Licence page (`terms-conditions/open-licence`)           |
| `ca-qc-mrnf-cc-by-4.0.md`            | Ministère des Ressources naturelles et des Forêts    | 2026-12-02 | the Données Québec CKAN `adresses-quebec` record and portal license page            |
| `ca-yukon-ogl-2.0.md`                | Government of Yukon (GeoYukon)                       | 2026-12-02 | GeoYukon `Civic_Address_Point.shp.xml` citation and operator verification of v2.0   |
| `br-ibge-cnefe-open-data.md`         | Instituto Brasileiro de Geografia e Estatística      | 2026-12-02 | IBGE CNEFE 2022 provenance note and operator provisional registration               |
| `in-godl-india-2017.md`              | Ministry of Electronics and Information Technology   | 2026-12-18 | Gazette of India Notification No. 8 (2)/2013-EG-I (`Gazette_Notification_OGDL.pdf`) |

`es-sanidad-aviso-legal.md`, `it-miur-iodl-2.0.md`, `au-acnc-cc-by-3.0-au.md` and `nz-charities-cc-by-3.0-nz.md` are the terms of the evaluation-only sources (`lib/evaluation/sources.ts`), whose decisions refuse `train`. The 2026-12-02 entries are primary publisher receipts and operator-verified registrations for national Overture address registers.

The first filename keeps the publisher's own spelling, because it is the name of the grant.

Five of the seven files are here although no register source points to them. The four runtime bundles' rights records
cite those terms, and an operator acts on them today. A file that covers a bundle instead of a register source is the
ordinary case. The terms for a source that no operator can ingest can wait, but the terms for a database that somebody
downloads this week cannot.

The National Address Database is the strongest reason for putting bundles first. Its rows are 85,482,142 of the `us` bundle's
125,276,536, or 68.2%. The bundle's record mentioned neither the database nor the Department of Transportation
until a census of the shipped databases' own `source` column found them.

Three of the five retrievals changed a record instead of only supporting one. The Who's On First page lists Ordnance
Survey of Northern Ireland and Ordnance Survey Ireland and never mentions Royal Mail, so half of the `candidate`
bundle's open question concerned a body absent from the text. CDLA-Permissive-2.0 §3.1 states that the agreement
imposes no restriction or obligation on Results, and §5.4 defines Results to include machine learning models. The
`poi` bundle's conditions therefore separate what redistributing the database requires from what the model must include.
The National Address Database's page states both that the data has no copyright under 17 U.S.C. § 105 and that it
is not intended for use as a mailing list under state statutes. A record that kept only the first statement would lose
the second.

A quotation of a grant written in British English sits in a fenced block instead of a blockquote, so that the
publisher's own spelling survives a prose sweep. `nlod-2.0.md` is an example.

## What could not be retrieved, and what that means

A failed automated fetch leaves a text unretrieved, and it does not indicate a prohibition. The register records
that failure separately from a license restriction. A register that listed only decisions would show a source with
no archived terms and a source whose terms refuse use in the same way.

| target                          | attempt                                                                                                                                                                                                 | result                                                                                                                                                                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AusTender copyright page        | `www.tenders.gov.au/Content/Copyright`, retried 2026-09-21                                                                                                                                              | HTTP 403 to an automated fetch                                                                                                                                                                                                                          |
| Open Government Licence – Yukon | `open.yukon.ca/open-government-licence-yukon` and `yukon.ca/en/open-government-licence-yukon`, fetched 2026-12-02                                                                                       | HTTP 403 Cloudflare anti-bot challenge to automated fetches; GeoYukon `Civic_Address_Point.shp.xml` (HTTP 200) names the licence URL, and operator verification on 2026-12-02 confirmed Version 2.0 (`ca-yukon-ogl-2.0.md`)                             |
| IBGE CNEFE open-data terms      | `www.ibge.gov.br/estatisticas/sociais/populacao/38734-cadastro-nacional-de-enderecos-para-fins-estatisticos.html` and `dados.gov.br/dados/api/publico/conjuntos-dados?titulo=CNEFE`, fetched 2026-12-02 | HTTP 403 Cloudflare anti-bot challenge on `www.ibge.gov.br`, HTTP 401 on `dados.gov.br`; `ftp.ibge.gov.br` states public access without a license file; provisionally registered by operator authorization on 2026-12-02 (`br-ibge-cnefe-open-data.md`) |

That page needs a person with a browser or an authenticated retrieval. The result makes no statement about what those
terms grant.

**One earlier entry is withdrawn.** NLOD 2.0 was recorded here as returning HTTP 406 from
`data.norge.no/nlod/en/2.0`. The same URL returned HTTP 200 on 2026-09-21, and the SPDX license list
serves the same text as plain text, so the text is retrieved and archived as `nlod-2.0.md`. A single
failed fetch describes one attempt, and the earlier entry was wrong to record it as a property of the
endpoint. Retry before recording a failure in a durable record.
