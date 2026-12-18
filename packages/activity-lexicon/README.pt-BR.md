<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
