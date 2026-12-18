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

# @mailwoman/activity-lexicon

Mapeie frases de busca cotidianas como `"pick up a prescription"` para conceitos de atividade estáveis como `obtain_medication`, completos com escopo de localidade e proveniência verificável. Cada entrada é distribuída auditada em relação ao seu registro de origem, mantendo o reconhecimento previsível entre regiões.

## Instalação

```sh
npm install @mailwoman/activity-lexicon
```

## Início rápido

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## APIs incluídas

- `readActivityLexicon()` carrega e audita o léxico empacotado, recusando entradas que não possuam um atestado verificável.
- `normalizeActivityPhrase(phrase)` aplica normalização NFKC, colapso de espaços em branco e conversão para minúsculas para consultas consistentes.
- `resolveActivityPhraseLocale(entry, locale)` compara as restrições de localidade de uma entrada com uma tag BCP 47.
- `auditActivityLexicon(lexicon)` valida arquivos de léxico personalizados ou estendidos antes de carregá-los em tempo de execução.

Este pacote cobre apenas o reconhecimento de frases. Quais tipos de estabelecimento oferecem uma atividade em cada país fica em [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model), e os substantivos de locais ficam em [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
