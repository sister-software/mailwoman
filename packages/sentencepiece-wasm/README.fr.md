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
