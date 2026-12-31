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

# @mailwoman/resolver

Resuelve los segmentos analizados de un `AddressTree` a lugares reales, coordenadas y jerarquía administrativa. `@mailwoman/resolver` se encarga de la clasificación de candidatos, las comprobaciones de coherencia geográfica y el orden de especificidad, manteniéndose independiente de cualquier base de datos o transporte concreto.

## Instalación

```sh
npm install @mailwoman/resolver
```

## Inicio rápido

Combina `createWOFResolver` con cualquier `ResolverBackend`, como [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) en Node o [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) en el navegador:

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFCandidateTableLookup({ databasePath: "/path/to/candidate.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree` devuelve un nuevo `AddressTree` en el que los nodos coincidentes incluyen `lat`, `lon`, un `placeID` con prefijo de fuente (como `wof:85940195`) y metadatos del resolvedor. Los segmentos sin coincidencia permanecen intactos.

## Diseño independiente del backend

`createWOFResolver` acepta cualquier objeto que cumpla con `ResolverBackend` de `@mailwoman/core/resolver`. Usa `RemoteResolver` de `@mailwoman/resolver` para delegar la resolución del árbol por HTTP cuando no haya un nomenclátor local disponible.

Se mantienen dos invariantes en todos los backends:

- **Las coordenadas ausentes permanecen ausentes.** Los registros del nomenclátor sin ubicación (`0, 0`) nunca asignan `lat` ni `lon`, de modo que `node.lat != null` siempre indica una posición real.
- **Los segmentos sin resolver permanecen sin resolver.** El resolvedor nunca inventa un centroide ni descarta un segmento analizado cuya búsqueda falle.

## Coherencia y clasificación

La resolución independiente por segmento produce discordancias geográficas entre homónimos. El resolvedor ejecuta pasadas sobre todo el árbol para mantener respuestas coherentes:

| Subruta                                          | Rol                                                                         |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | Recorrido descendente del árbol con `createWOFResolver`                     |
| `@mailwoman/resolver/admin/winner`               | `adminLadderForNodes` y `resolvedSpecificity` para elegir el lugar ganador  |
| `@mailwoman/resolver/admin/containment`          | Particionar candidatos por contención administrativa                        |
| `@mailwoman/resolver/postcode/country-coherence` | Verificar que la forma del código postal coincida con el país inferido      |
| `@mailwoman/resolver/postcode/shape-coherence`   | Excluir segmentos de código postal inverosímiles según la sintaxis del país |
| `@mailwoman/resolver/span-rescore`               | Usar vecinos resueltos como evidencia para segmentos ambiguos               |
| `@mailwoman/resolver/street/evidence`            | Clasificar localidades a partir de coincidencias a nivel de calle           |
| `@mailwoman/resolver/plausibility`               | Detectar coordenadas resueltas fuera del país esperado                      |
| `@mailwoman/resolver/remote-resolver`            | Cliente HTTP `RemoteResolver`                                               |

La especificidad de los códigos postales se adapta al sistema postal de cada país: los códigos postales de nivel unitario (como los códigos unitarios de GB, el PC6 neerlandés y los LDU urbanos canadienses) y los códigos postales alemanes finos se clasifican por delante de las localidades, mientras que los códigos postales de área más amplios quedan por debajo.

## Relacionados

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — backend SQLite de Who's On First para Node.js
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — backend de Who's On First para navegador sobre WebAssembly y rangos HTTP
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — tipos `AddressTree` y `ResolverBackend`
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
