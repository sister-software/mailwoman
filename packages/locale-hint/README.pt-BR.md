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
