<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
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

Ordnen Sie alltägliche Suchphrasen wie `"pick up a prescription"` stabilen Aktivitätskonzepten wie `obtain_medication` zu, komplett mit Locale-Geltungsbereich und überprüfbarer Herkunft. Jeder Eintrag wird anhand seines Quelldatensatzes geprüft ausgeliefert, sodass die Erkennung über Regionen hinweg vorhersagbar bleibt.

## Installation

```sh
npm install @mailwoman/activity-lexicon
```

## Schnellstart

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## Enthaltene APIs

- `readActivityLexicon()` lädt und prüft das gebündelte Lexikon und weist Einträge ohne überprüfbare Beglaubigung zurück.
- `normalizeActivityPhrase(phrase)` wendet NFKC-Normalisierung, Zusammenfassung von Leerzeichen und Kleinschreibung für konsistente Nachschlagevorgänge an.
- `resolveActivityPhraseLocale(entry, locale)` gleicht die Locale-Einschränkungen eines Eintrags mit einem BCP-47-Tag ab.
- `auditActivityLexicon(lexicon)` validiert benutzerdefinierte oder erweiterte Lexikondateien vor dem Laden zur Laufzeit.

Dieses Paket deckt ausschließlich die Phrasenerkennung ab. Welche Einrichtungstypen in welchem Land eine Aktivität ermöglichen, befindet sich in [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model), und Ortsnomen befinden sich in [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Offenlegung des Quellcodes — siehe [mailwoman.post/license](https://mailwoman.post/license).
