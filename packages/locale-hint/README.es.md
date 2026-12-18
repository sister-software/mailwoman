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

# @mailwoman/locale-hint

Detección de configuración regional rápida y sin diccionarios para consultas de direcciones. Deriva un `LocaleHint` clasificado a partir de la composición de escrituras, los formatos de código postal y las preferencias del llamador sin cargar diccionarios de topónimos.

## Instalación

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## Inicio rápido

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## Cómo funciona la precedencia

`detectLocale(shape, opts?)` se ejecuta de forma síncrona y devuelve un `LocaleHint` que contiene `locale` seleccionado, `confidence`, `alternatives` ordenadas, proporciones de `script` detectadas y `source`:

1. **Indicación explícita del llamador (`opts.hint`):** Siempre prevalece con `source: "caller"` y confianza `1`, mientras sigue poblando `alternatives` a partir de la estructura de la entrada.
2. **Configuración regional del entorno (`opts.environmentLocale`):** Prevalece con `source: "environment"` cuando no se pasa ninguna indicación explícita.
3. **Detección estructural:** Puntúa escrituras no latinas (`scoreByScript`) y formas distintivas de código postal (`scoreByPostcode`).
4. **Respaldo del equipo (`opts.machinePreferences`):** Se aplica solo cuando no coincide ninguna evidencia de escritura ni de código postal.

## Exportaciones

- `detectLocale(shape, opts?)` — detector síncrono principal que devuelve `LocaleHint`
- `scoreByScript(shape)` — evaluador de candidatos de configuración regional basado en escritura
- `scoreByPostcode(shape)` — evaluador de candidatos de configuración regional basado en formato de código postal
- `scoreFallback(shape)` — evaluador predeterminado de candidatos de respaldo

## Relacionado

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` produce la entrada `QueryShape`
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — clasifica el tipo de consulta a partir de la entrada normalizada y `QueryShape`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — tipo `LocaleHint` y coordinador del pipeline
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
