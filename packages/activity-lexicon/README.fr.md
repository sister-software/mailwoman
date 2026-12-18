<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/activity-lexicon

Associez des expressions de recherche courantes comme `"pick up a prescription"` à des concepts d'activité stables comme `obtain_medication`, avec portée régionale et provenance vérifiable. Chaque entrée est livrée auditée par rapport à son enregistrement source, afin que la reconnaissance reste prévisible d'une région à l'autre.

## Installation

```sh
npm install @mailwoman/activity-lexicon
```

## Démarrage rapide

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## API incluses

- `readActivityLexicon()` charge et audite le lexique intégré, en refusant les entrées dépourvues d'une attestation vérifiable.
- `normalizeActivityPhrase(phrase)` applique la normalisation NFKC, la réduction des espaces et la mise en minuscules pour des recherches cohérentes.
- `resolveActivityPhraseLocale(entry, locale)` fait correspondre les restrictions de paramètres régionaux d'une entrée à une étiquette BCP 47.
- `auditActivityLexicon(lexicon)` valide les fichiers de lexique personnalisés ou étendus avant leur chargement à l'exécution.

Ce paquet couvre uniquement la reconnaissance d'expressions. La correspondance entre les types d'établissements et les activités qu'ils permettent dans chaque pays se trouve dans [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model), et les noms de lieux se trouvent dans [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations AGPL de partage du code source — voir [mailwoman.post/license](https://mailwoman.post/license).
