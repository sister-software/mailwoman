<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/activity-lexicon

`"pick up a prescription"` のような日常的な検索フレーズを、`obtain_medication` のような安定したアクティビティ概念に、ロケール適用範囲および検証可能な来歴とあわせて対応付けます。すべてのエントリは出典レコードに対して監査済みで出荷されるため、地域をまたいでも認識結果の予測可能性が保たれます。

## インストール

```sh
npm install @mailwoman/activity-lexicon
```

## クイックスタート

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## 含まれる API

- `readActivityLexicon()` は同梱のレキシコンを読み込んで監査し、検証可能な証明を欠くエントリを拒否します。
- `normalizeActivityPhrase(phrase)` は一貫した検索のため、NFKC 正規化、空白の集約、小文字化を適用します。
- `resolveActivityPhraseLocale(entry, locale)` はエントリのロケール制限を BCP 47 タグと照合します。
- `auditActivityLexicon(lexicon)` はカスタムまたは拡張レキシコンファイルを実行時に読み込む前に検証します。

このパッケージはフレーズ認識のみを扱います。各国でどの施設種別がどのアクティビティに対応するかは [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model) に、施設名詞は [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy) に収められています。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
