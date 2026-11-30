/*
 * @adonisjs/lucid-slugify
 *
 * (c) AdonisJS
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import type { LucidModel, LucidRow, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'

import debug from '../debug.js'
import { E_UNSUPPORTED_DB_DIALECT } from '../errors.js'
import type { SlugifyStrategyContract } from '../types.js'

/**
 * The DbIncrementStrategy creates unique slugs by querying the similar
 * existing slugs inside the database and appends a counter to them.
 * For example: If there is already a slug called "hello-world", then
 * another slug with the value will become "hello-world-1" and so on.
 */
export class DbIncrementStrategy implements SlugifyStrategyContract {
  #config: { separator: string; scopeFields?: string[] }

  maxLengthBuffer: number = 3

  constructor(config: { separator?: string; scopeFields?: string[] }) {
    this.#config = { separator: '-', ...config }
  }

  /**
   * Returns the counter from the rows fetched from the database by extracting
   * the counter from the slug value. We do it in JavaScript since certain
   * database dialects do not support Regular expressions.
   */
  #getCounter(slug: string, columnName: string, rows: Record<string, string>[]): number {
    /**
     * Extract counter from rows as an array of counters
     */
    const slugCounter = rows.reduce<number[]>((result, row) => {
      const tokens = row[columnName].toLowerCase().split(`${slug}${this.#config.separator}`)
      if (tokens.length === 2) {
        const counter = Number(tokens[1])
        if (!Number.isNaN(counter)) {
          result = result.concat(counter)
        }
      }
      return result
    }, [])

    return slugCounter.length ? Math.max(...slugCounter) : 0
  }

  /**
   * Returns the position of the first character of the counter inside a
   * matching slug, as a 1-based index for the SQL "SUBSTRING" function.
   * The counter starts after "<slug><separator>", so the digits at the
   * end of the slug itself are not read as a counter. The length is
   * counted in characters (code points), as the databases count them.
   */
  #getCounterPosition(slug: string): number {
    return [...`${slug}${this.#config.separator}`].length + 1
  }

  /**
   * Makes the unique slug for the SQLite database
   */
  async #getSlugForSqlite(
    query: ModelQueryBuilderContract<LucidModel, LucidModel>,
    columnName: string,
    slugValue: string
  ): Promise<string> {
    const result = await query
      .select(columnName)
      .where((matches) => {
        matches
          .whereRaw('lower(??) = ?', [columnName, slugValue])
          .orWhereRaw('lower(??) like ?', [columnName, `${slugValue}${this.#config.separator}%`])
      })
      .pojo<Record<string, string>>()
      .exec()

    debug('sqlite: rows match slug "%s": %O', slugValue, result)

    if (!result.length) {
      return slugValue
    }

    const counter = this.#getCounter(slugValue, columnName, result)
    return `${slugValue}${this.#config.separator}${counter + 1}`
  }

  /**
   * Returns a unique slug for MYSQL >= 8.0 (aka 5.7)
   */
  async #getSlugForOldMysql(
    query: ModelQueryBuilderContract<LucidModel, LucidModel>,
    columnName: string,
    slugValue: string
  ) {
    const result = await query
      .select(columnName)
      .where((matches) => {
        matches
          .where(columnName, slugValue)
          .orWhereRaw(`?? REGEXP ?`, [
            columnName,
            `^${slugValue}(${this.#config.separator}[0-9]*)?$`,
          ])
      })
      .pojo<Record<string, string>>()
      .exec()

    debug('mysql 5.7: rows match slug "%s": %O', slugValue, result)
    if (!result.length) {
      return slugValue
    }

    const counter = this.#getCounter(slugValue, columnName, result)
    return `${slugValue}${this.#config.separator}${counter + 1}`
  }

  /**
   * Returns a unique slug for MYSQL >= 8.0
   */
  async #getSlugForMysql(
    query: ModelQueryBuilderContract<LucidModel, LucidModel>,
    client: QueryClientContract,
    columnName: string,
    slugValue: string
  ) {
    const result = await query
      .select(
        client.raw(
          `COALESCE(CAST(NULLIF(SUBSTRING(??, ?), '') AS UNSIGNED), 0) as lucid_slugify_counter`,
          [columnName, this.#getCounterPosition(slugValue)]
        )
      )
      .whereRaw(`?? REGEXP ?`, [columnName, `^${slugValue}(${this.#config.separator}[0-9]*)?$`])
      .orderBy('lucid_slugify_counter', 'desc')
      .limit(1)
      .pojo<{ lucid_slugify_counter: number | string }>()
      .exec()

    debug('mysql: matching slug counters "%s": %O', slugValue, result)

    if (!result.length) {
      return slugValue
    }

    const counter = Number(result[0].lucid_slugify_counter)
    return `${slugValue}${this.#config.separator}${counter + 1}`
  }

  /**
   * Returns a unique slug for MSSQL.
   */
  async #getSlugForMssql(
    query: ModelQueryBuilderContract<LucidModel, LucidModel>,
    columnName: string,
    slugValue: string
  ) {
    const result = await query
      .select(columnName)
      .where((matches) => {
        matches
          .where(columnName, slugValue)
          .orWhere(columnName, 'like', `${slugValue}${this.#config.separator}%`)
      })
      .pojo<Record<string, string>>()
      .exec()

    debug('mssql 5.7: rows match slug "%s": %O', slugValue, result)
    if (!result.length) {
      return slugValue
    }

    const counter = this.#getCounter(slugValue, columnName, result)
    return `${slugValue}${this.#config.separator}${counter + 1}`
  }

  /**
   * Makes slug for PostgreSQL and RedShift both. Redshift is not tested and
   * assumed to be compatible with PostgreSQL.
   */
  async #getSlugForPg(
    query: ModelQueryBuilderContract<LucidModel, LucidModel>,
    client: QueryClientContract,
    columnName: string,
    slugValue: string
  ): Promise<string> {
    const result = await query
      .select(
        client.raw(
          `COALESCE(NULLIF(SUBSTRING(?? FROM ?::INTEGER), '')::INTEGER, 0) as lucid_slugify_counter`,
          [columnName, this.#getCounterPosition(slugValue)]
        )
      )
      .whereRaw(`?? ~* ?`, [columnName, `^${slugValue}(${this.#config.separator}[0-9]*)?$`])
      .orderBy('lucid_slugify_counter', 'desc')
      .limit(1)
      .pojo<{ lucid_slugify_counter: number | string }>()
      .exec()

    debug('pg: matching slug counters "%s": %O', slugValue, result)

    if (!result.length) {
      return slugValue
    }

    const counter = Number(result[0].lucid_slugify_counter)
    return `${slugValue}${this.#config.separator}${counter + 1}`
  }

  /**
   * Converts an existing slug to a unique slug by inspecting the database
   */
  async makeSlugUnique(modelInstance: LucidRow, field: string, slug: string): Promise<string> {
    /**
     * Need model constructor reference to create select
     * queries for the model.
     */
    const model = modelInstance.constructor as LucidModel

    /**
     * Get reference to model instance client. This way we will use
     * the same client as the one used to persist the model.
     */
    const client = model.$adapter.modelClient(modelInstance)

    /**
     * Get database column name for which we want to make the
     * select query
     */
    const columnName = model.$columnsDefinitions.get(field)!.columnName
    const query = client.modelQuery(model)

    for (const scopeField of this.#config.scopeFields ?? []) {
      const scopeColumn = model.$columnsDefinitions.get(scopeField)!.columnName
      const scopeValue = modelInstance.$getAttribute(scopeField)
      if (scopeValue === null || scopeValue === undefined) {
        query.whereNull(scopeColumn)
      } else {
        query.where(scopeColumn, scopeValue)
      }
    }

    const originalPrimaryKey = modelInstance.$original[model.primaryKey]
    if (
      modelInstance.$isPersisted &&
      originalPrimaryKey !== null &&
      originalPrimaryKey !== undefined
    ) {
      const primaryKey = model.$columnsDefinitions.get(model.primaryKey)!.columnName
      query.whereNot(primaryKey, originalPrimaryKey)
    }

    /**
     * Retreive dialect info to decide which query to issue for
     * finding matching slugs
     */
    const dialect = client.dialect
    const dialectName = dialect.name
    const dialectVersion = Number(dialect.version)

    switch (dialectName) {
      case 'postgres':
      case 'redshift':
        return this.#getSlugForPg(query, client, columnName, slug)
      case 'sqlite3':
      case 'better-sqlite3':
        return this.#getSlugForSqlite(query, columnName, slug)
      case 'mysql':
        return dialectVersion < 8
          ? this.#getSlugForOldMysql(query, columnName, slug)
          : this.#getSlugForMysql(query, client, columnName, slug)
      case 'mssql':
        return this.#getSlugForMssql(query, columnName, slug)
      default:
        throw new E_UNSUPPORTED_DB_DIALECT([dialectName])
    }
  }
}
