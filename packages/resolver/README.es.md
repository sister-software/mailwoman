<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFSQLitePlaceLookup({ databasePath: "/path/to/admin.db" })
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
