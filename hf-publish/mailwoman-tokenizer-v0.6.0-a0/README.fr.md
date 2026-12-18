---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - ja
  - ko
  - zh
  - ar
  - ru
  - th
library_name: sentencepiece
tags:
  - deprecated
  - tokenizer
  - sentencepiece
  - multi-script
  - address-parsing
  - mailwoman
---

<p align="center">
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# Mailwoman SentencePiece Tokenizer v0.6.0-a0 (Obsolète)

> **Obsolète** : Ce tokeniseur SentencePiece autonome était utilisé par les premières versions `v0.5.x` de Mailwoman (mai 2026) et n'est conservé ici qu'à des fins de reproductibilité historique.
>
> - Les versions latines et mondiales actuelles (`v12.0.0`) utilisent un **tronc CNN d'octets** multi-échelle sur des fenêtres d'unités de code UTF-8 et ne nécessitent aucun tokeniseur SentencePiece : voir [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us).
> - Les versions CJK actuelles (`v0.0.3`) utilisent un vocabulaire figé de 4,451 caractères (`char-vocab.json`) : voir [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk).
> - Essayez les modèles actuels dans votre navigateur : [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman).

Tokeniseur SentencePiece multi-écritures entraîné pour l'analyse d'adresses dans la lignée v0.5. A atteint **0% de repli sur les octets (byte-fallback)** sur les écritures CJK, coréenne, thaïe et arabe (en baisse par rapport à 36–75% sur les tokeniseurs précédents).

- **Source** : https://github.com/sister-software/mailwoman
- **Licence** : `AGPL-3.0-only OR LicenseRef-Commercial`

## Données utilisées pour l'entraînement

2.19 millions d'enregistrements de toponymes issus de Who's On First dans 7 pays :

| Groupe d'écriture                  | Lignes  |
| ---------------------------------- | ------- |
| Latin (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| Chinois (zho)                      | 500,000 |
| Cyrillique (rus/ukr/bul/srp)       | 468,111 |
| Arabe (ara/fas/urd)                | 285,109 |
| Japonais (jpn)                     | 183,219 |
| Coréen (kor)                       | 94,414  |
| Autres (tha/hin/ben/heb/ell)       | 160,407 |

## Format

| Champ                         | Valeur                                                 |
| ----------------------------- | ------------------------------------------------------ |
| Algorithme                    | SentencePiece unigram                                  |
| Taille du vocabulaire         | 48,000                                                 |
| Couverture des caractères     | 0.9999                                                 |
| Byte-fallback                 | activé                                                 |
| Séparation des chiffres       | false                                                  |
| Symboles définis par l'usager | 64 (abréviations d'États américains + formats postaux) |
| Taille du modèle              | 1.0 MB                                                 |

## Taux de byte-fallback

Mesurés sur 12 exemples complexes d'adresses multi-écritures :

| Écriture   | Ancien (v0.5.0-a1) | Ce tokeniseur (v0.6.0-a0) |
| ---------- | ------------------ | ------------------------- |
| Chinois    | 50–75%             | **0%**                    |
| Japonais   | 58–60%             | **0%**                    |
| Coréen     | 41%                | **0%**                    |
| Thaï       | 30%                | **0%**                    |
| Arabe      | 0%                 | 0%                        |
| Latin      | 0%                 | 0%                        |
| **Agrégé** | **36.6%**          | **0.0%**                  |

## Utilisation

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## Fichiers

| Fichier           | Description                                                              |
| ----------------- | ------------------------------------------------------------------------ |
| `tokenizer.model` | Binaire SentencePiece (à charger avec `spm.SentencePieceProcessor.load`) |
| `tokenizer.vocab` | Liste du vocabulaire en texte brut (une unité par ligne, avec score)     |
| `model_card.json` | Métadonnées sur la provenance d'entraînement (SHA-256, lignes, etc.)     |
