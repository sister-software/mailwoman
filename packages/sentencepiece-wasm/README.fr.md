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

# @mailwoman/sentencepiece-wasm

Google SentencePiece v0.2.2 compilé vers WebAssembly avec décalages d'octets UTF-8 natifs et zéro dépendance à l'exécution. Déployez le chargeur ESM et le binaire `.wasm` partout où Node.js ou les navigateurs fonctionnent.

Pour un runtime Rust vers WebAssembly plus petit (~80 Ko) et plus rapide compatible avec les modèles unigrammes SentencePiece, consultez [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf).

## Installation

```sh
npm install @mailwoman/sentencepiece-wasm
```

## Démarrage rapide

```ts
import createSentencePiece from "@mailwoman/sentencepiece-wasm"

const sp = await createSentencePiece()
const processor = new sp.SentencePieceProcessor()

try {
	const status = processor.loadFromSerializedProto(modelBytes)
	if (status) throw new Error(status)

	const result = processor.encodeWithOffsets("1600 Amphitheatre Parkway")
	if (result.error) throw new Error(result.error)

	console.log(result.pieces, result.ids, result.begins, result.ends)
} finally {
	processor.delete()
}
```

Passez les octets `Uint8Array` bruts d'un fichier `tokenizer.model` à `loadFromSerializedProto`. Réutilisez une même instance chargée de `SentencePieceProcessor` entre les appels et appelez `delete()` lorsque vous avez terminé afin de libérer la mémoire du tas WebAssembly.

## Décalages et décodage

- **Décalages d'octets UTF-8 :** `encodeWithOffsets` retourne `pieces`, `ids`, `begins` et `ends`. Les décalages mesurent les octets UTF-8 dans la chaîne d'entrée plutôt que les unités de code UTF-16.
- **Signalement des erreurs :** `loadFromSerializedProto` retourne `""` en cas de succès ou un message d'erreur en cas d'échec. `encodeWithOffsets` signale les erreurs d'encodage dans `result.error`.
- **Décoder des identifiants :** Passez un `IntVector` à `decodeIDs` puis supprimez le vecteur ensuite :

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

Le chargeur résout `sentencepiece.wasm` à côté de `sentencepiece.mjs` via `import.meta.url`. Les bundlers peuvent également référencer `@mailwoman/sentencepiece-wasm/sentencepiece.wasm` directement.

## Voir aussi

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — tokenizer de sous-mots compact de Rust vers WebAssembly
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — classificateur neuronal d'adresses Mailwoman
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license). Le projet amont Google SentencePiece v0.2.2 est sous licence Apache-2.0 (voir `LICENSE.sentencepiece` dans le paquet publié).
