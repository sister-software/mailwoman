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

# @mailwoman/ancestrie

Sigilla un trie di completamento automatico di token classificato e l'intera gerarchia padre-figlio in un unico file binario compatto. Un solo attraversamento per prefisso restituisce continuazioni ordinate, alias, payload e l'intera discendenza di contenimento in Node o nel browser, con zero dipendenze a runtime e senza server.

## Installazione

```sh
npm install @mailwoman/ancestrie
```

## Avvio rapido

Costruisci e sigilla un artefatto binario ovunque — il builder non ha import di Node:

```ts
import { Ancestrie, AncestrieBuilder, autocomplete } from "@mailwoman/ancestrie"

const normalizeToken = (t: string) => t.toLowerCase()
const builder = new AncestrieBuilder({ normalizeToken })

builder.add({ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.99 })
builder.add({ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.95 })
builder.add({ tokens: ["new", "york"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })
builder.add({ tokens: ["nyc"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })

const bytes = builder.seal({ metadata: { builtAt: new Date().toISOString() } })
const trie = Ancestrie.from(bytes)

const { suggestions } = autocomplete(trie, ["new", "yor"], { dedupe: true, normalizeToken })
// suggestions[0]: { id: 11, rank: 0.9, chain: [10, 100], payload: { kind: "city" }, … }
```

## Query sulla gerarchia

Al momento della sigillatura, `AncestrieBuilder` assegna etichette di intervallo in pre-ordine e post-ordine sul genitore primario di ciascuna voce (`parentIDs[0]`), conservando inalterato l'intero elenco `parentIDs`. I controlli di contenimento vengono eseguiti in O(1) e le scansioni dei discendenti leggono un intervallo contiguo:

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## Punti di forza

- **Pronto per browser ed edge** — caricabile direttamente da `fetch(...).then((r) => r.arrayBuffer())` tramite `DataView`.
- **Indipendente dal dominio** — porta i tuoi token, ID, payload JSON e la funzione `normalizeToken`.
- **Build deterministiche** — `seal()` produce binari `ANCT` identici byte per byte indipendentemente dall'ordine di inserimento.
- **Espansione bilanciata** — `autocomplete()` gestisce token completi e un ultimo token parziale in un solo passaggio, limitando l'espansione per ramo affinché i sottoalberi densi non oscurino mai i fratelli con rango più alto.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dall'AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
