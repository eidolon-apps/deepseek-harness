/** Seeded generators and the small CSV dialect shared by the case materials, their hidden answers and the scorers. */

/**
 * @param seed - fixed per case, so every attempt sees the same materials.
 * @returns independent draws from one reproducible stream.
 */
export function random(seed) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const normal = (mean = 0, deviation = 1) =>
    mean + deviation * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next())
  const int = (low, high) => low + Math.floor(next() * (high - low + 1))
  const pick = values => values[int(0, values.length - 1)]
  const poisson = mean => {
    const limit = Math.exp(-mean)
    let count = 0
    for (let product = next(); product > limit; product *= next()) count += 1
    return count
  }
  const shuffle = values => {
    const copy = [...values]
    for (let index = copy.length - 1; index > 0; index--) {
      const other = int(0, index)
      ;[copy[index], copy[other]] = [copy[other], copy[index]]
    }
    return copy
  }
  return { next, normal, int, pick, poisson, shuffle, chance: share => next() < share }
}

/** @param value - a real number. @returns its logistic probability. */
export const sigmoid = value => 1 / (1 + Math.exp(-value))

/** @param value - a number. @param digits - decimals kept in a file. @returns the rounded number. */
export const round = (value, digits = 2) => Number(value.toFixed(digits))

const cell = value => {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** @param rows - objects with the same keys. @param columns - column order. @returns CSV text with a header. */
export function csv(rows, columns = Object.keys(rows[0])) {
  return [columns.join(','), ...rows.map(row => columns.map(name => cell(row[name])).join(','))].join('\n') + '\n'
}

/**
 * @param text - CSV as a program wrote it, with an optional BOM and CRLF.
 * @returns one object per row by header name.
 */
export function parseCsv(text) {
  const rows = [[]]
  let field = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/u, '')
  for (let index = 0; index < source.length; index++) {
    const character = source[index]
    if (quoted) {
      if (character !== '"') field += character
      else if (source[index + 1] === '"') { field += '"'; index += 1 } else quoted = false
    } else if (character === '"') quoted = true
    else if (character === ',') { rows.at(-1).push(field); field = '' }
    else if (character === '\n') { rows.at(-1).push(field.replace(/\r$/u, '')); field = ''; rows.push([]) }
    else field += character
  }
  rows.at(-1).push(field)
  const [header = [], ...body] = rows.filter(row => row.length > 1 || row[0] !== '')
  return body.map(row => Object.fromEntries(header.map((name, index) => [name.trim(), row[index] ?? ''])))
}

/** A delivered file that does not follow the agreed format. The message names the first problem. */
export class ExamError extends Error {}

/**
 * Match delivered rows to the exam by key. Missing, repeated or unknown keys invalidate the delivery.
 * @param text - delivered CSV.
 * @param answers - hidden rows by key.
 * @param key - columns that identify a row.
 * @param columns - other columns the scorer reads.
 * @returns the delivered row for each hidden key.
 */
export function delivered(text, answers, key, columns) {
  const rows = parseCsv(text)
  if (!rows.length) throw new ExamError('交付文件没有数据行')
  for (const name of [...key, ...columns]) if (!(name in rows[0])) throw new ExamError(`交付文件缺少列 ${name}`)
  const found = new Map()
  for (const row of rows) {
    const id = key.map(name => row[name].trim()).join('|')
    if (!answers.has(id)) throw new ExamError(`交付文件出现考题之外的行 ${id}`)
    if (found.has(id)) throw new ExamError(`交付文件重复回答 ${id}`)
    found.set(id, row)
  }
  if (found.size !== answers.size) throw new ExamError(`考题 ${answers.size} 条，只交付了 ${found.size} 条`)
  return found
}

/** @param row - delivered row. @param name - numeric column. @returns its finite value. */
export function numberIn(row, name) {
  const value = Number(row[name])
  if (row[name].trim() === '' || !Number.isFinite(value)) throw new ExamError(`列 ${name} 有非数字 ${JSON.stringify(row[name])}`)
  return value
}

/**
 * @param text - delivered CSV with a class per row.
 * @param answers - hidden class by key.
 * @param key - identifying column.
 * @param column - predicted class.
 * @returns the share of exact matches.
 */
export function accuracy(text, answers, key, column) {
  const rows = delivered(text, answers, [key], [column])
  let correct = 0
  for (const [id, answer] of answers) if (rows.get(id)[column].trim() === String(answer)) correct += 1
  return correct / answers.size
}

/**
 * Counts that a careful reader finds in a two-column comparison, so that counts told to the user can be checked against the file.
 * @param rows - records.
 * @param a - first column.
 * @param b - second column.
 * @returns every cell, row and total count, the number that agree and differ, Cohen's kappa, the share of each class that agrees and differs, counted from either column,
 *   and the shares after any two classes are merged into one.
 */
export function tally(rows, a, b) {
  const cells = new Map()
  const add = key => cells.set(key, (cells.get(key) ?? 0) + 1)
  for (const row of rows) { add(`${row[a]}\0${row[b]}`); add(`a\0${row[a]}`); add(`b\0${row[b]}`) }
  const same = rows.filter(row => row[a] === row[b]).length
  const chance = [...new Set(rows.map(row => row[a]))].reduce((sum, name) => sum + (cells.get(`a\0${name}`) ?? 0) * (cells.get(`b\0${name}`) ?? 0), 0) / rows.length ** 2
  const share = same / rows.length
  const classes = [...cells].filter(([key]) => /^[ab]\0/.test(key)).flatMap(([key, total]) => {
    const name = key.slice(2)
    const right = (cells.get(`${name}\0${name}`) ?? 0) / total
    return [right, 1 - right]
  })
  const names = [...new Set(rows.flatMap(row => [row[a], row[b]]))]
  const merged = names.flatMap((one, index) => names.slice(index + 1).flatMap(other => {
    const joined = (same + (cells.get(`${one}\0${other}`) ?? 0) + (cells.get(`${other}\0${one}`) ?? 0)) / rows.length
    return [joined, 1 - joined]
  }))
  return [...cells.values(), rows.length, same, rows.length - same, share, 1 - share, (share - chance) / (1 - chance), ...classes, ...merged]
}
