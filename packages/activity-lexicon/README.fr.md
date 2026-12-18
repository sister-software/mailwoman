<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
