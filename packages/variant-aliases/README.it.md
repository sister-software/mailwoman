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

# @mailwoman/variant-aliases

Associa gergo regionale e nomi locali di marchi a categorie canoniche di servizi e nomi visualizzati dei marchi in base al locale del chiamante. Trasforma `servo` in `fuel` in Australia, `マクド` in `McDonald's` in Giappone e `PFK` in `KFC` in Québec senza alcuna dipendenza esterna in fase di ricerca.

## Installazione

```sh
npm install @mailwoman/variant-aliases
```

## Guida rapida

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

Un alias di servizio si risolve in una categoria come `fuel`. Un alias di marchio si risolve in un nome visualizzato come `McDonald's`.

## Corrispondenza del locale

`lookupVariantAliases` rimuove gli spazi circostanti, converte l'input in minuscolo e confronta l'intera espressione con la tabella di alias inclusa. Non estrae mai sottostringhe da una query più lunga né applica corrispondenza fuzzy.

| Relazione di locale          | Confidenza             |
| ---------------------------- | ---------------------- |
| Tag di locale esatto         | `1`                    |
| Sottotag di lingua condiviso | `0.5`                  |
| Lingua diversa               | Nessuna corrispondenza |

Il confronto del locale distingue tra maiuscole e minuscole, quindi passa tag BCP 47 con maiuscole e minuscole coerenti come `en-AU` o `fr-CA`. Ad esempio, `servo` cercato con `en-US` trova comunque la voce `en-AU` tramite fallback sulla lingua con confidenza `0.5`.

## API

- `lookupVariantAliases(text, locale)` restituisce gli alias corrispondenti ordinati dalla confidenza più alta alla più bassa.
- `resolveLocaleScope(locales, locale)` valuta direttamente la corrispondenza dell'ambito del locale. Un elenco di locale `null` non ha restrizioni, mentre una voce con ambito senza locale rilevato restituisce `null`.
- `getAllAliases()` restituisce tutti i record di alias inclusi in sola lettura.
- `VARIANT_ALIAS_VERSION` identifica la versione della tabella inclusa.

Per la ricerca completa della tassonomia di categorie e marchi, vedi [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente della AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
