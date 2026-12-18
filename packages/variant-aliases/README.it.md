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
