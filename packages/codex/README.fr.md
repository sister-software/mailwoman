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

# @mailwoman/codex

Formateur d'adresses postales par pays, validateur de mise en forme, générateur de clés canoniques et bibliothèque de référence postale. Couvre 197 pays sans appel réseau ni base de données, et fonctionne dans Node, les navigateurs et les edge workers.

## Installation

```sh
npm install @mailwoman/codex
```

## Démarrage rapide

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## Formater, valider et rapprocher

- **`formatAddress(components, country, options?)`** (`@mailwoman/codex/address/format`) génère des lignes d'enveloppe par défaut ou réunit les lignes selon la convention monoligne de chaque pays lorsque `singleLine: true` est défini. Les composants manquants ne laissent jamais de séparateurs orphelins, et un pays inconnu renvoie `""`.
- **`formatAddressRow(components, country, options?)`** (`@mailwoman/codex/address/format`) renvoie la chaîne formatée accompagnée des composants placés, des éventuelles étiquettes `unplaced` omises par la mise en forme du pays et de l'ordre d'écriture retenu.
- **`validateRequiredComponents(components, country, options?)`** (`@mailwoman/codex/address/validate`) vérifie qu'un ensemble de composants remplit chaque champ obligatoire de la mise en forme postale enregistrée pour un pays.
- **`canonicalKey(components, options?)`** (`@mailwoman/codex/address/key`) produit une clé de rapprochement déterministe, en minuscules et sans diacritiques pour le couplage d'enregistrements.
- **`renderAddress(layout, components)`** (`@mailwoman/codex/address/render`) renvoie des segments `AddressPiece[]` étiquetés pour la mise en surbrillance ou des rendus d'interface personnalisés.

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## Tables de référence par pays

L'export racine expose les tables postales normatives et des types marqués pour les principaux systèmes d'adressage (`us`, `fr`, `gb`, `de`, `ca`, `au`, `jp`, `nz`) :

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| Espace de noms | Contenu                                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------------------------- |
| `us`           | Suffixes de voie USPS Pub 28, points cardinaux, désignateurs d'unité, adresses militaires, types de ZIP, codes d'État |
| `fr`           | Utilitaires de code postal La Poste, règles CEDEX, tables de département et de région, types de voie                  |
| `gb`           | Utilitaires de code postal Royal Mail, nations constitutives, conventions de villes postales                          |
| `de`           | Utilitaires de Postleitzahl Deutsche Post, codes de Bundesland, suffixes de voie                                      |
| `ca`           | Utilitaires de code postal Postes Canada, codes de province, vérifications FSA urbaines et rurales                    |
| `au`           | Utilitaires de code postal Australia Post et abréviations d'État                                                      |
| `jp`           | Tables de préfectures japonaises et utilitaires d'adresse                                                             |
| `nz`           | Utilitaires de code postal et de région pour la Nouvelle-Zélande                                                      |

Les squelettes de lignes d'adresse proviennent de [libaddressinput](https://github.com/google/libaddressinput) de Google (Apache-2.0) et des modèles UPU S42.

## Voir aussi

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — analyser des adresses en texte libre en composants structurés
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — validation syntaxique des codes postaux, détection d'intervalles et niveaux de granularité
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — résoudre des arbres analysés à l'aide d'un répertoire géographique
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
