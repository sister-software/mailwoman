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

# @mailwoman/neural-weights-zh-cn

Couche de données uniquement pour les poids en chinois simplifié (`zh-CN`) de [Mailwoman](https://mailwoman.post). Elle ajoute les données d'autocomplétion chinoises tout en partageant le modèle ONNX au niveau des caractères (`model.onnx`) et le vocabulaire de caractères (`char-vocab.json`, sans tokenizer SentencePiece) depuis `@mailwoman/neural-weights-cjk` via `mailwoman.baseWeights`.

## Installation

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-zh-cn
```

## Utilisation

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "zh-CN" })
const { tree } = await parser.parse("北京市朝阳区建国门外大街1号")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "北京市朝阳区建国门外大街1号" --locale zh-CN
```

## Contenu de ce paquet

- **Index d'autocomplétion chinois :** `fst-zh-cn.bin` pour la recherche rapide par préfixe de toponymes chinois.
- **Métadonnées et provenance :** `model-card.json`, `PROVENANCE.json` et `LICENSE.md`.

## Attribution

Cette couche de poids décode via le graphe de modèle au niveau des caractères `@mailwoman/neural-weights-cjk`. Consultez `LICENSE.md`, `PROVENANCE.json` et `@mailwoman/neural-weights-cjk` pour les attributions complètes des sources.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
