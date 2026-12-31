<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/license

Valuta quali operazioni sono consentite dalle licenze dei dati geospaziali di terze parti, riepiloga gli obblighi delle espressioni SPDX e gestisce i token di licenza della piattaforma Mailwoman, le concessioni di addestramento e i manifest di provenienza dei modelli — con `zod` come unica dipendenza di runtime.

## Installazione

```sh
npm install @mailwoman/license
```

## Avvio rapido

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

## Moduli principali

Passa il tuo registro delle fonti e le tue decisioni di licenza al valutatore. I sottopercorsi separano le regole sui diritti dei dati dalle licenze di prodotto:

- **Diritti sui dati e SPDX** — `decision`, `operations`, `actions`, `tree`, `obligations`, `expression`, `record`, `policy`, `admission`, `reservation`, `refusals`, `mixed` e `quote` (incluso `quoteRow()` per l'oscuramento sicuro delle righe nei log e nella documentazione).
- **Dati di licenza del prodotto** — `product/token`, `product/trust`, `product/entitlement`, `product/provenance`, `product/agreement`, `product/plans`, `product/expiry` e `product/dates` definiscono la chiave di piattaforma `mwl1`, la concessione di addestramento `mwt1`, il registro di fiducia e gli schemi di provenienza `TRAINING.json`.

I riepiloghi delle licenze sono un ausilio tecnico e non costituiscono consulenza legale.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dalla AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
