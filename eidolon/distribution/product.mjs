import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { DEFAULT_SCHEMA, load, Type } from 'js-yaml'

// Loader expressions are never evaluated here.
const schema = DEFAULT_SCHEMA.extend([new Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: text => text })])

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

/** List the profile entries whose running state belongs to Studio: the ones the brand turns off and the ones the
 * bundled plugins add. The start-up check and the plugin manager both use this list.
 * @param {string} root Checkout directory.
 * @returns {object} Entry ID to whether Studio keeps the entry disabled.
 */
export function fixedEntries(root) {
  const fixed = {}
  const visit = row => {
    fixed[row.id] = row.disabled === true
    if (row.group) row.config.forEach(visit)
  }
  for (const file of ['eidolon/packages/infra/cordis.patch.yml', 'eidolon/brand/cordis.patch.yml']) {
    for (const patch of load(readFileSync(join(root, file), 'utf8'), { schema })) {
      if (patch.insert) patch.insert.forEach(visit)
      else {
        assert.equal(patch.disabled, true, file + ' may only turn off the existing entry ' + patch.id)
        fixed[patch.id] = true
      }
    }
  }
  return Object.freeze(fixed)
}
