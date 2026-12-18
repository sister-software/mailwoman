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

# @mailwoman/address-id

Transforma qualquer endereço normalizado e geocodificado em uma chave primária estável e endereçada por conteúdo na qual você pode aplicar `GROUP BY` ou `JOIN ON` diretamente. Dois registros para o mesmo lugar produzem a mesma chave sem registro central, gerador de sequências ou etapa difusa.

## Instalação

```sh
npm install @mailwoman/address-id
```

## Início rápido

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## Formato da chave

As chaves têm a forma `<cc>[-<region>].<H3-cell>.<hash>` (ou `<state>.<H3-cell>.<hash>` quando `country` é omitido):

- **Prefixo de escopo** — código de país ISO 3166-1 alfa-2 com subdivisão opcional (`fr`, `us-tx`, `jp-13`), ordenado para varreduras por intervalo.
- **Célula H3** — hexágono de resolução 9 (~174 m de aresta) que absorve pequenas oscilações de coordenadas entre geocodificadores.
- **Hash de conteúdo** — prefixo SHA-256 de 64 bits sobre o endereço canonizado por [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize), de modo que diferenças de capitalização e pontuação geram o mesmo hash.

Combine `createPostalAddressID` com [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) quando você também precisar de correspondência difusa em registros com erros de digitação ou parciais.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
