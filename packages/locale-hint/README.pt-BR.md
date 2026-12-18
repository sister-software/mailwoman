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

# @mailwoman/locale-hint

Detecção rápida e sem dicionários de localidade para consultas de endereços. Derive um `LocaleHint` classificado a partir da composição de sistemas de escrita, formatos de código postal e preferências do chamador, sem carregar dicionários de topônimos.

## Instalação

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## Início rápido

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## Como funciona a precedência

`detectLocale(shape, opts?)` é executada de forma síncrona e retorna um `LocaleHint` contendo o `locale` selecionado, `confidence`, `alternatives` classificadas, proporções de `script` detectadas e `source`:

1. **Dica explícita do chamador (`opts.hint`):** Sempre vence com `source: "caller"` e confiança `1`, enquanto ainda preenche `alternatives` a partir da estrutura da entrada.
2. **Localidade do ambiente (`opts.environmentLocale`):** Vence com `source: "environment"` quando nenhuma dica explícita é informada.
3. **Detecção estrutural:** Pontua escritas não latinas (`scoreByScript`) e formatos distintos de código postal (`scoreByPostcode`).
4. **Fallback da máquina (`opts.machinePreferences`):** Aplica-se apenas quando nenhuma evidência de escrita ou código postal correspondeu.

## Exportações

- `detectLocale(shape, opts?)` — detector síncrono principal que retorna `LocaleHint`
- `scoreByScript(shape)` — pontuador de candidatos de localidade baseado em sistema de escrita
- `scoreByPostcode(shape)` — pontuador de candidatos de localidade baseado em formato de código postal
- `scoreFallback(shape)` — pontuador padrão de candidatos de fallback

## Relacionados

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` produz a entrada `QueryShape`
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classifica o tipo de consulta a partir da entrada normalizada e de `QueryShape`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — tipo `LocaleHint` e coordenador do pipeline
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
