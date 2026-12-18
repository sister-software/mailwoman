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

# @mailwoman/recognizer

Un motore dichiarativo di grammatiche in WebAssembly che riconosce formati geografici strutturati nel testo libero. Rileva coordinate, codici a griglia, identificatori di luoghi, percorsi stradali, campi strutturali e intento di query tramite automi compilati e payload tipizzati e validati.

Importa solo le famiglie di grammatiche necessarie alla tua applicazione per mantenere il bundle leggero. Il riconoscimento funziona in modo sincrono fin dalla prima chiamata senza configurazione e si risolve automaticamente in import `.wasm` statici su Cloudflare Workers (`workerd`).

## Installazione

```sh
npm install @mailwoman/recognizer
```

## Avvio rapido

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## Famiglie di grammatiche

Ogni famiglia dispone di un proprio sottopercorso di esportazione con automi compilati e dichiarazioni di payload TypeScript:

| Sottopercorso                       | Riconosce                                                                                                                               |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | Coppie decimali, coppie DMS, coppie etichettate, URI `geo:` e segmenti di coordinate cartografiche                                      |
| `@mailwoman/recognizer/spatial`     | Open Location Codes (Plus Codes), DIGIPIN, Japan Ouranos Spatial ID v1.2 e oggetti GeoJSON                                              |
| `@mailwoman/recognizer/identifiers` | Indici di celle H3, geohash con prefisso, Who's On First IDs, Census GEOIDs e riferimenti GNIS                                          |
| `@mailwoman/recognizer/route`       | Designatori autostradali e stradali specifici per paese in nove sistemi di indirizzamento                                               |
| `@mailwoman/recognizer/structure`   | Classi di caratteri, composizione degli alfabeti, classi di token, segmenti e abbreviazioni regionali                                   |
| `@mailwoman/recognizer/intent`      | Congiunzioni spaziali (`coffee near me`), qualificatori di luogo, uscite stradali e intento di fattibilità (TypeScript puro senza WASM) |

## Inizializzazione e tracciamento

- **Predefinito senza configurazione:** Importare `@mailwoman/recognizer` non esegue alcun lavoro WebAssembly. La prima chiamata a `recognize()` istanzia il motore integrato in modo sincrono.
- **Precaricamento esplicito (`init`):** Chiama `await init()` per precaricare il binario in modo asincrono o fornire un `WebAssembly.Module` personalizzato negli ambienti che limitano la compilazione sincrona.
- **Diagnostica e controlli di prefisso:** Passa `{ trace: true }` a `recognize()` per ispezionare i passaggi dell'automa e i rifiuti di validazione, oppure chiama `prefixStatus()` per verificare corrispondenze parziali.

## Pacchetti correlati

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — famiglia di grammatiche internazionali per codici postali e `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — matematica delle coordinate e decodificatori a griglia basati su questi riconoscimenti
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dalla AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
