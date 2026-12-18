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

# @mailwoman/neural-weights-cjk

Poids neuronaux de base au niveau des caractères pour l'analyseur d'adresses [Mailwoman](https://mailwoman.post), couvrant les écritures japonaise, coréenne, chinoise traditionnelle (Taïwan) et chinoise simplifiée dans un seul modèle. Ce paquet composé uniquement de données utilise un vocabulaire direct de caractères Unicode sans tokenizer SentencePiece et sert de paquet de poids de base pour `@mailwoman/neural-weights-ja-jp` et `@mailwoman/neural-weights-zh-cn`.

## Installation

Le modèle global par défaut `@mailwoman/neural-weights-en-us` à architecture byte-stem prend déjà en charge nativement les écritures CJK sur le moteur d'exécution Rust intégré sans `onnxruntime-node`. Installez cet ancien paquet de poids au niveau des caractères avec la dépendance peer optionnelle `onnxruntime-node` uniquement lorsque vous ciblez explicitement le graphe autonome de caractères CJK :

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
```

## Utilisation

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## Contenu de ce paquet

- **Modèle ONNX au niveau des caractères :** `model.onnx`, partagé pour l'analyse du japonais, du coréen et du chinois sans entrées de canaux externes.
- **Vocabulaire de caractères :** `char-vocab.json`, associant directement les points de code Unicode sans tokenizer SentencePiece.
- **Métadonnées et provenance :** `model-card.json`, `PROVENANCE.json` et `LICENSE.md`.

## Attribution

Les données d'entraînement de ce modèle intègrent des registres publics d'adresses et de circonscriptions administratives :

- **Japon :** Données d'adresses © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/), noms administratifs issus de Who's On First (https://whosonfirst.org/docs/licenses/) et données de numéros d'entreprises provenant du National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト).
- **Corée du Sud :** Données d'adresses par nom de rue (도로명주소, 주소DB) et données locales d'autorisations (지방행정인허가데이터) du Ministry of the Interior and Safety (행정안전부), sous licence Korea Open Government License Type 1 (공공누리 제1유형).
- **Taïwan :** Données d'adresses © Overture Maps Foundation contributors issues d'OpenAddresses sous la Open Government Data License, Taiwan, v1.0 (政府資料開放授權條款－第1版) : New Taipei City Government Civil Affairs Bureau, Taichung City Government Civil Affairs Bureau, Kaohsiung City Government Civil Affairs Bureau, Taipei City Government Civil Affairs Bureau, Taoyuan City Government Civil Affairs Bureau, Tainan City Government Civil Affairs Bureau, Changhua County Government Civil Affairs Office, Pingtung County Government, Yunlin County Government, Hsinchu County Civil Affairs Office, Miaoli Civil Affairs Office, Hsinchu City Civil Affairs Office, Keelung City Government Civil Affairs Bureau, Penghu County Government et Kinmen County Civil Affairs Office. Les données du registre des sociétés proviennent du Ministry of Economic Affairs, Administration for Commerce Development (經濟部商業發展署).

Consultez `LICENSE.md` et `PROVENANCE.json` dans ce paquet pour tous les détails sur les sources.

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
