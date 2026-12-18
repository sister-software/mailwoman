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
