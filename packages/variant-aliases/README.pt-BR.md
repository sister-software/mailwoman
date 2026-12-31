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

# @mailwoman/variant-aliases

Mapeia gírias regionais e nomes locais de marcas para categorias canônicas de serviços e nomes de exibição de marcas usando o locale do chamador. Transforma `servo` em `fuel` na Austrália, `マクド` em `McDonald's` no Japão e `PFK` em `KFC` no Quebec com zero dependências externas no momento da consulta.

## Instalação

```sh
npm install @mailwoman/variant-aliases
```

## Início rápido

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

Um alias de serviço resolve para uma categoria como `fuel`. Um alias de marca resolve para um nome de exibição como `McDonald's`.

## Correspondência de locale

`lookupVariantAliases` remove espaços em branco nas extremidades, converte a entrada para minúsculas e compara a frase inteira com a tabela de aliases empacotada. Ela nunca extrai substrings de uma consulta mais longa nem aplica correspondência difusa.

| Relação de locale              | Confiança           |
| ------------------------------ | ------------------- |
| Tag de locale exata            | `1`                 |
| Subtag de idioma compartilhada | `0.5`               |
| Idioma diferente               | Sem correspondência |

A comparação de locale diferencia maiúsculas de minúsculas, portanto passe tags BCP 47 com capitalização consistente, como `en-AU` ou `fr-CA`. Por exemplo, `servo` consultado com `en-US` ainda corresponde à entrada `en-AU` por fallback de idioma com confiança `0.5`.

## API

- `lookupVariantAliases(text, locale)` retorna os aliases correspondentes ordenados da maior para a menor confiança.
- `resolveLocaleScope(locales, locale)` avalia diretamente a correspondência de escopo de locale. Uma lista de locales `null` não tem restrições, enquanto uma entrada com escopo sem locale detectado retorna `null`.
- `getAllAliases()` retorna todos os registros de aliases empacotados somente leitura.
- `VARIANT_ALIAS_VERSION` identifica a versão da tabela empacotada.

Para consulta completa de taxonomia de categorias e marcas, veja [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
