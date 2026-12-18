<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/zoning

Interroga i piani di zonizzazione adottati dagli enti locali irlandesi a qualsiasi coordinata. Questo pacchetto fornisce un lettore SQLite indicizzato con H3 e una pipeline di compilazione locale per `zoning-ireland.db`, restituendo il codice di zona statutario letterale di ciascun ente, la tabella di raccordo nazionale Generalised Zoning Type, i metadati del piano e la finestra di validità.

## Installazione

```sh
npm install @mailwoman/zoning
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## Funzionalità

- **Letture basate solo sulla presenza (`designated` vs. `unknown`):** Restituisce `designated` quando uno o più poligoni di piani adottati contengono il punto, oppure `unknown` in caso contrario. Un poligono mancante non afferma mai che il terreno non sia zonizzato. Solo un poligono esplicitamente non zonizzato imposta `unzoned: true`.
- **Codici locali letterali e raccordi per poligono:** Conserva il `localCode` statutario di ciascun ente locale insieme al codice generico nazionale `IE-GZT` (`crosswalk`), poiché uno stesso codice locale può corrispondere a più tipi generici su poligoni diversi.
- **Metadati completi del piano e sovrapposizioni:** Restituisce ogni poligono sovrapposto quando un Local Area Plan si sovrappone a un Development Plan, insieme a `plan.level` (`DP`, `LAP`, `SDZ`), `validFrom`, `validTo` e `currentPlan`.
- **Copertura in tutta l'Irlanda:** Rappresenta 30 dei 31 enti locali della Repubblica d'Irlanda dall'esportazione nazionale di MyPlan.ie (Donegal County Council non è incluso nell'esportazione pubblicata).

## Compilazione del database

Compila e verifica `zoning-ireland.db` localmente con la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## Licenza e attribuzione dei dati

Questo pacchetto npm distribuisce esclusivamente codice. I database `zoning-ireland.db` compilati sono **solo per compilazione locale** (`tier: build-local`, `license: NOASSERTION`) e non vengono ridistribuiti poiché gli avvisi pubblicati su MyPlan.ie e `data.gov.ie` fanno riferimento a copyright di terze parti (`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`).

Il Department of Housing, Local Government and Heritage dichiara che i dati Generalised Zoning Types non costituiscono definizioni legali della zonizzazione statutaria degli enti locali. Verifica sempre i limiti vincolanti di zonizzazione direttamente presso l'ente locale competente.

## Licenza

Doppia licenza ai sensi di `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
