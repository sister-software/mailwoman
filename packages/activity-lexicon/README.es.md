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

# @mailwoman/activity-lexicon

Asigne frases de búsqueda cotidianas como `"pick up a prescription"` a conceptos de actividad estables como `obtain_medication`, con alcance regional y procedencia verificable. Cada entrada se distribuye auditada frente a su registro de origen, de modo que el reconocimiento sigue siendo predecible en todas las regiones.

## Instalación

```sh
npm install @mailwoman/activity-lexicon
```

## Inicio rápido

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## APIs incluidas

- `readActivityLexicon()` carga y audita el léxico incluido, rechazando las entradas que carezcan de una atestación verificable.
- `normalizeActivityPhrase(phrase)` aplica normalización NFKC, compactación de espacios en blanco y conversión a minúsculas para búsquedas consistentes.
- `resolveActivityPhraseLocale(entry, locale)` compara las restricciones de configuración regional de una entrada con una etiqueta BCP 47.
- `auditActivityLexicon(lexicon)` valida archivos de léxico personalizados o ampliados antes de cargarlos en tiempo de ejecución.

Este paquete cubre únicamente el reconocimiento de frases. Qué tipos de establecimientos permiten una actividad en cada país reside en [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model), y los sustantivos de lugares residen en [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
