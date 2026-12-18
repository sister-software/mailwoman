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

# @mailwoman/sqlite

Um cliente tipado do [Kysely](https://kysely.dev/) sobre o módulo nativo `node:sqlite` do Node.js, combinado com um ciclo de vida atômico de construção e selagem para artefatos de banco de dados somente leitura.

## Instalação

```sh
npm install @mailwoman/sqlite
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { DatabaseClient } from "@mailwoman/sqlite/client"

interface PlacesDatabase {
	places: { id: number; name: string }
}

using db = DatabaseClient.temp<PlacesDatabase>()

await db.schema
	.createTable("places")
	.addColumn("id", "integer", (col) => col.primaryKey())
	.addColumn("name", "text", (col) => col.notNull())
	.execute()

await db.insertInto("places").values({ id: 1, name: "Paris" }).execute()
const place = await db.selectFrom("places").selectAll().where("id", "=", 1).executeTakeFirst()
console.log(place?.name) // "Paris"
```

Passe um caminho de arquivo para `new DatabaseClient<PlacesDatabase>(path)` para um banco de dados persistente, ou use `DatabaseClient.temp()` para uma conexão em memória.

## Abrir artefatos construídos

Abra artefatos de banco de dados somente leitura com `openBuiltClient`:

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient` abre em modo somente leitura por padrão. Passe `{ write: true }` ao gravar em um arquivo temporário de staging ainda não selado. Artefatos selados rejeitam gravações com `SealedArtifactError`. Sempre gerencie o cliente retornado com `using`, pois `Symbol.dispose` fecha a conexão de forma síncrona.

## Construir e selar atomicamente

Use `buildSealedArtifact()` de `@mailwoman/sqlite/sealed/build` para construir bancos de dados substitutos sem expor arquivos gravados pela metade:

1. Insira os registros em um banco de dados temporário de staging ao lado do destino.
2. Execute o callback `finish` para criar índices, gravar metadados e verificar os registros.
3. Execute vacuum, faça o checkpoint do write-ahead log, defina as permissões como `0444` e substitua atomicamente o arquivo finalizado no local de destino.

## Primitivas diretas do SQLite

Além dos construtores tipados de consultas e esquemas do Kysely, `DatabaseClient` expõe `exec()` para pragmas e tabelas virtuais, `prepare()` para instruções preparadas síncronas e `function()` para registrar funções SQLite personalizadas. Subcaminhos adicionais oferecem gravações em lote (`./batched`), introspecção de esquema (`./introspection`) e a classe base `SQLiteLookup` (`./lookup`).

## Relacionados

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — consultas SQLite do Who's On First construídas sobre este cliente
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Com licença dupla sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
