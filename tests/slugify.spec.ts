/*
 * @adonisjs/lucid-slugify
 *
 * (c) AdonisJS
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import { FileSystem } from '@japa/file-system'
import { Adapter, BaseModel, column } from '@adonisjs/lucid/orm'

import { slugify } from '../src/decorators/slugify.js'
import { db, dbSetup, seed, SQLITE_BASE_PATH } from './helpers.js'

const fs = new FileSystem(SQLITE_BASE_PATH)

/**
 * Uses dbIncrement strategy
 */
class Post extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare title: string

  @column()
  @slugify({
    strategy: 'dbIncrement',
    allowUpdates: true,
    fields: ['title'],
  })
  declare slug: string
}
Post.useAdapter(new Adapter(db))

/**
 * Uses shortId strategy
 */
class Article extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare title: string

  @column()
  @slugify({
    strategy: 'shortId',
    allowUpdates: true,
    fields: ['title'],
  })
  declare slug: string
}
Article.useAdapter(new Adapter(db))

/**
 * Uses simple strategy
 */
class Product extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare handle: string

  @column()
  @slugify({
    allowUpdates: true,
    fields: ['handle'],
  })
  declare slug: string
}
Product.useAdapter(new Adapter(db))

class ScopedPost extends BaseModel {
  static table = 'scoped_posts'

  @column({ isPrimary: true, columnName: 'post_id' })
  declare id: number

  @column({ columnName: 'site_id' })
  declare siteId: number | null

  @column()
  declare title: string

  @column()
  declare subtitle: string | null

  @column()
  @slugify({
    strategy: 'dbIncrement',
    allowUpdates: true,
    fields: ['title', 'subtitle'],
    scopeFields: ['siteId'],
    skipNullFields: true,
  })
  declare slug: string
}
ScopedPost.useAdapter(new Adapter(db))

test.group('Decorators | slugify | dbIncrement', (group) => {
  group.setup(async () => {
    await fs.mkdir('./')
  })

  group.teardown(async () => {
    await db.manager.closeAll()
    await fs.remove('./')
  })

  test('create unique slug', async ({ assert }) => {
    const connection = db.connection()
    await dbSetup(connection)
    await seed(connection)

    const post = new Post()
    post.title = 'Hello world'
    await post.save()

    assert.equal(post.slug, 'hello-world-6')
  })

  test('scope collisions by site and ignore missing source fields', async ({ assert, cleanup }) => {
    const connection = db.connection()
    await connection.schema.createTable('scoped_posts', (table) => {
      table.increments('post_id')
      table.integer('site_id').nullable()
      table.string('title')
      table.string('subtitle').nullable()
      table.string('slug').notNullable()
      table.unique(['site_id', 'slug'])
    })
    cleanup(() => connection.schema.dropTable('scoped_posts'))

    const first = await ScopedPost.create({ siteId: 1, title: 'Hello World' })
    const second = await ScopedPost.create({ siteId: 1, title: 'Hello World', subtitle: null })
    const otherSite = await ScopedPost.create({ siteId: 2, title: 'Hello World' })
    const noSite = await ScopedPost.create({ siteId: null, title: 'Hello World' })
    const anotherWithoutSite = await ScopedPost.create({ siteId: null, title: 'Hello World' })

    assert.equal(first.slug, 'hello-world')
    assert.equal(second.slug, 'hello-world-1')
    assert.equal(otherSite.slug, 'hello-world')
    assert.equal(noSite.slug, 'hello-world')
    assert.equal(anotherWithoutSite.slug, 'hello-world-1')

    otherSite.title = 'hello world'
    await otherSite.save()
    assert.equal(otherSite.slug, 'hello-world')

    otherSite.subtitle = 'Again'
    await otherSite.save()
    assert.equal(otherSite.slug, 'hello-world-again')

    otherSite.subtitle = null
    await otherSite.save()
    assert.equal(otherSite.slug, 'hello-world')
  })

  test('update existing slug', async ({ assert }) => {
    const connection = db.connection()
    await dbSetup(connection)
    await seed(connection)

    const post = new Post()
    post.title = 'Hello world'
    await post.save()

    assert.equal(post.slug, 'hello-world-6')

    post.title = 'Hello world fanny'
    await post.save()

    assert.equal(post.slug, 'hello-world-fanny-1')
  })
})

test.group('Decorators | slugify | shortId', (group) => {
  group.setup(async () => {
    await fs.mkdir('./')
  })

  group.teardown(async () => {
    await db.manager.closeAll()
    await fs.remove('./')
  })

  test('create unique slug', async ({ assert }) => {
    const connection = db.connection()
    await dbSetup(connection)

    const article = new Article()
    article.title = 'Hello world'
    await article.save()

    assert.match(article.slug, /hello-world-[a-zA-Z0-9-_]{10,11}/)
  })

  test('update existing slug', async ({ assert }) => {
    const connection = db.connection()
    await dbSetup(connection)

    const article = new Article()
    article.title = 'Hello world'
    await article.save()

    assert.match(article.slug, /hello-world-[a-zA-Z0-9-_]{10,11}/)

    article.title = 'Hello world fanny'
    await article.save()

    assert.match(article.slug, /hello-world-fanny-[a-zA-Z0-9-_]{10,11}/)
  })
})

test.group('Decorators | slugify | simple', (group) => {
  group.setup(async () => {
    await fs.mkdir('./')
  })

  group.teardown(async () => {
    await db.manager.closeAll()
    await fs.remove('./')
  })

  test('do not create unique slugs', async ({ assert }) => {
    const connection = db.connection()
    await dbSetup(connection)

    const product = new Product()
    product.handle = 'Black T-shirt'
    await product.save()

    assert.equal(product.slug, 'black-t-shirt')
  })
})
