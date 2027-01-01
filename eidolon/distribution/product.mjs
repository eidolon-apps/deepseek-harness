import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'

/** Resolve the only identities supported by this manual distribution. Display names never select paths.
 * @param {object} input Parsed product manifest.
 * @returns {object} Immutable packaging inputs.
 */
export function product(input) {
  const { name, shortName, slogan, channel, version, schema, updates } = input
  assert.deepEqual(Object.keys(input).sort(), ['channel','name','schema','shortName','slogan','updates','version'])
  assert.equal(schema, 1)
  assert.equal(updates, 'manual')
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.ok(['stable','preview'].includes(channel))
  for (const part of [name, shortName]) assert.match(part, /^[A-Za-z][A-Za-z0-9 -]{0,39}$/)
  for (const text of [slogan.zh, slogan.en]) assert.ok(typeof text === 'string' && text.trim())
  const preview = channel === 'preview'
  return Object.freeze({
    ...input, appId: 'live.eidolon.studio' + (preview ? '.preview' : ''),
    home: '.eidolon-studio' + (preview ? '-preview' : ''),
    fileName: name + (preview ? ' Preview' : ''),
  })
}

/** Read only the product definition belonging to this source tree.
 * @param {string} root Checkout directory.
 * @returns {object} Validated product.
 */
export function readProduct(root) {
  return product(JSON.parse(readFileSync(join(root, 'eidolon/brand/product.json'), 'utf8')))
}
