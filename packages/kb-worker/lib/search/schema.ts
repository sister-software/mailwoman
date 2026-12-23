// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The search index schema shared by the Docusaurus index writer and runtime readers.
 *
 * The FTS5 virtual tables are external-content tables over `records` and `terms`, so text is stored once.
 * `porter unicode61` folds English plurals; `terms` stores unstemmed `unicode61` surface words so
 * trigram typo correction matches real surface words like `normalize` and `geocoding` within 1-2 edits.
 */

/**
 * The tables a search query reads.
 *
 * The FTS5 virtual tables are queried with raw `MATCH` statements and have no Kysely entry.
 */
export interface SearchIndexDatabase {
	records: {
		url: string
		anchor: string
		hierarchy: string
		headings: string
		content: string
		level: number
		position: number
	}
	terms: { term: string; documents: number }
	build: { commit_sha: string; built_at: string; records: number }
}

const CJK_LOCALE = /^(?:ja|zh|ko)(?:-|$)/i

/**
 * Returns the FTS5 tokenizer for a docs locale.
 *
 * English uses the Porter stemmer.
 * Other Latin locales use `unicode61`, and CJK locales use `trigram`.
 */
// country-branch: English is the default Docusaurus docs locale and uses SQLite's Porter stemmer.
function ftsTokenizerForLocale(locale = "en"): string {
	// country-branch: English docs indexes stem plural and inflected words with SQLite's Porter stemmer.
	if (locale === "en" || locale.startsWith("en-")) return "porter unicode61"

	if (CJK_LOCALE.test(locale)) return "trigram"

	return "unicode61"
}

/**
 * Creates the tables and FTS5 virtual tables for a given locale, all empty.
 *
 * `detail=column` keeps per-column term counts for `bm25` ranking while omitting term positions.
 * CJK trigram queries compile into phrase queries and therefore require `detail=full`.
 */
// country-branch: English is the default Docusaurus docs locale when callers omit a locale.
export function schemaSQLForLocale(locale = "en"): string {
	const tokenizer = ftsTokenizerForLocale(locale)
	const detail = CJK_LOCALE.test(locale) ? "full" : "column"

	return `
CREATE TABLE records (
  url       TEXT NOT NULL,
  anchor    TEXT NOT NULL,
  hierarchy TEXT NOT NULL,
  headings  TEXT NOT NULL,
  content   TEXT NOT NULL,
  level     INTEGER NOT NULL,
  position  INTEGER NOT NULL
);
CREATE VIRTUAL TABLE records_fts USING fts5(
  headings, content, content='records', content_rowid='rowid', tokenize='${tokenizer}',
  detail=${detail}
);
CREATE TABLE terms (term TEXT PRIMARY KEY, documents INTEGER NOT NULL);
CREATE VIRTUAL TABLE terms_trigram USING fts5(term, content='terms', content_rowid='rowid', tokenize='trigram');
CREATE TABLE build (commit_sha TEXT NOT NULL, built_at TEXT NOT NULL, records INTEGER NOT NULL);
`
}

/**
 * Fills both FTS tables and the surface-word vocabulary after `records` holds every row.
 *
 * A temporary unstemmed `unicode61` FTS5 table yields each surface word with its document count
 * so typo correction compares user typos against surface words rather than Porter stems.
 */
export const FILL_SQL = `
INSERT INTO records_fts (rowid, headings, content) SELECT rowid, headings, content FROM records;
CREATE VIRTUAL TABLE temp.surface_fts USING fts5(headings, content, tokenize='unicode61');
INSERT INTO temp.surface_fts (rowid, headings, content) SELECT rowid, headings, content FROM records;
CREATE VIRTUAL TABLE temp.vocab USING fts5vocab(temp, surface_fts, row);
INSERT INTO terms (term, documents) SELECT term, doc FROM temp.vocab WHERE length(term) >= 3;
DROP TABLE temp.vocab;
DROP TABLE temp.surface_fts;
INSERT INTO terms_trigram (rowid, term) SELECT rowid, term FROM terms;
INSERT INTO records_fts (records_fts) VALUES ('optimize');
INSERT INTO terms_trigram (terms_trigram) VALUES ('optimize');
`
