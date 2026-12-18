<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/license

Wertet aus, welche Vorgänge Lizenzen für Geodaten von Drittanbietern erlauben, fasst Verpflichtungen aus SPDX-Ausdrücken zusammen und verarbeitet Mailwoman-Plattform-Lizenz-Tokens, Trainingsberechtigungen und Modell-Herkunftsmanifeste — mit `zod` als einziger Laufzeitabhängigkeit.

## Installation

```sh
npm install @mailwoman/license
```

## Schnellstart

```ts
import { LicenseAction } from "@mailwoman/license/actions"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { evaluateLicense } from "@mailwoman/license/tree"

summarizeLicense("ODbL-1.0 AND CC-BY-4.0").obligations
// ["attribution", "share_alike"]

const verdict = evaluateLicense(
	{ action: LicenseAction.Ingest, offering: null, sources: [{ source: "example", licenseID: "example-license" }] },
	{ licenses: [] }
)
// { verdict: "unknown", sources: [{ problems: ['license "example-license" is not declared in the register'], … }], … }
```

## Wichtige Module

Übergeben Sie Ihr eigenes Quellenregister und Ihre eigenen Lizenzentscheidungen an den Evaluator. Unterpfade trennen Regeln für Datenrechte von der Produktlizenzierung:

- **Datenrechte und SPDX** — `decision`, `operations`, `actions`, `tree`, `obligations`, `expression`, `record`, `policy`, `admission`, `reservation`, `refusals`, `mixed` und `quote` (einschließlich `quoteRow()` zur sicheren Schwärzung von Zeilen in Protokollen und Dokumentationen).
- **Produktlizenzdaten** — `product/token`, `product/trust`, `product/entitlement`, `product/provenance`, `product/agreement`, `product/plans`, `product/expiry` und `product/dates` definieren den `mwl1`-Plattformschlüssel, die `mwt1`-Trainingsberechtigung, das Vertrauensregister sowie die `TRAINING.json`-Herkunftsschemata.

Lizenzzusammenfassungen sind eine technische Hilfestellung und stellen keine Rechtsberatung dar.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Verpflichtungen zur Offenlegung des Quellcodes — siehe [mailwoman.post/license](https://mailwoman.post/license).
