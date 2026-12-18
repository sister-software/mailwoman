<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/ancestrie

Sele um trie de preenchimento automático de tokens ranqueado e toda a sua hierarquia pai-filho em um único arquivo binário compacto. Uma única busca por prefixo retorna continuações ranqueadas, aliases, payloads e a linhagem completa de contenção no Node ou no navegador, sem dependências em tempo de execução e sem servidor.

## Instalação

```sh
npm install @mailwoman/ancestrie
```

## Início rápido

Construa e sele um artefato binário em qualquer ambiente — o builder não possui importações do Node:

```ts
import { Ancestrie, AncestrieBuilder, autocomplete } from "@mailwoman/ancestrie"

const normalizeToken = (t: string) => t.toLowerCase()
const builder = new AncestrieBuilder({ normalizeToken })

builder.add({ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.99 })
builder.add({ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.95 })
builder.add({ tokens: ["new", "york"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })
builder.add({ tokens: ["nyc"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })

const bytes = builder.seal({ metadata: { builtAt: new Date().toISOString() } })
const trie = Ancestrie.from(bytes)

const { suggestions } = autocomplete(trie, ["new", "yor"], { dedupe: true, normalizeToken })
// suggestions[0]: { id: 11, rank: 0.9, chain: [10, 100], payload: { kind: "city" }, … }
```

## Consultas de hierarquia

No momento da selagem, `AncestrieBuilder` atribui rótulos de intervalo em pré-ordem e pós-ordem sobre o pai primário de cada entrada (`parentIDs[0]`), preservando literalmente a lista completa `parentIDs`. Verificações de contenção rodam em O(1) e varreduras de descendentes leem uma faixa contígua:

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## Destaques

- **Pronto para navegador e edge** — carregue diretamente de `fetch(...).then((r) => r.arrayBuffer())` via `DataView`.
- **Agnóstico ao domínio** — traga seus próprios tokens, IDs, payloads JSON e função `normalizeToken`.
- **Builds determinísticas** — `seal()` produz binários `ANCT` idênticos byte a byte independentemente da ordem de inserção.
- **Expansão equilibrada** — `autocomplete()` lida com tokens completos e um último token parcial em uma única passagem, limitando a expansão por ramo para que subárvores densas nunca sufoquem irmãos mais bem ranqueados.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
