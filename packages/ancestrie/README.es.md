<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/ancestrie

Sella un trie de autocompletado de tokens ordenado por rango junto con toda su jerarquía padre-hijo en un único archivo binario compacto. Un solo recorrido por prefijo devuelve continuaciones ordenadas, alias, cargas útiles y el linaje completo de contención en Node o en el navegador, sin dependencias en tiempo de ejecución y sin servidor.

## Instalación

```sh
npm install @mailwoman/ancestrie
```

## Inicio rápido

Construye y sella un artefacto binario en cualquier entorno — el constructor no tiene importaciones de Node:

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

## Consultas de jerarquía

Al sellar, `AncestrieBuilder` asigna etiquetas de intervalo en preorden y postorden sobre el padre principal de cada entrada (`parentIDs[0]`), conservando literalmente la lista completa de `parentIDs`. Las comprobaciones de contención se ejecutan en O(1) y los recorridos de descendientes leen un rango contiguo:

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## Aspectos destacados

- **Listo para navegador y edge** — cárgalo directamente desde `fetch(...).then((r) => r.arrayBuffer())` mediante `DataView`.
- **Agnóstico al dominio** — aporta tus propios tokens, IDs, cargas útiles JSON y tu función `normalizeToken`.
- **Compilaciones deterministas** — `seal()` genera binarios `ANCT` idénticos byte a byte sin importar el orden de inserción.
- **Expansión equilibrada** — `autocomplete()` procesa tokens completos y un último token parcial en una sola pasada, limitando la expansión por rama para que los subárboles densos nunca desplacen a hermanos con mayor rango.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación del código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
