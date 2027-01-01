/**
 * Play the cases with a real model, real compute and a simulated user, then grade them against receipts and hidden exams.
 * Costs model calls and compute. Setup and safety are described in README.zh.md.
 *
 *   node eidolon/evals/progress/run.mjs --list
 *   node eidolon/evals/progress/run.mjs [--repeat 3] [--parallel 3] [case id…]
 *   node eidolon/evals/progress/run.mjs --grade            check saved attempts again, without model or compute
 *   node eidolon/evals/progress/run.mjs --review           the same, and ask the reviewing model again
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { caseOf, cases } from './cases/index.mjs'
import { grade } from './grade.mjs'
import { eidolon, play, stopAttempt } from './play.mjs'
import { review } from './review.mjs'
import { Speaker } from './speaker.mjs'
import { attempts, load, save, summary, verdict } from './store.mjs'

const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: {
  list: { type: 'boolean' }, grade: { type: 'boolean' }, review: { type: 'boolean' }, repeat: { type: 'string', default: '1' }, parallel: { type: 'string', default: '2' },
  provider: { type: 'string', default: 'deepseek-official' }, model: { type: 'string', default: 'deepseek-flash' },
} })
const need = name => { assert(process.env[name], `请设置 ${name}`); return resolve(process.env[name]) }

if (flags.list) {
  for (const item of cases) console.log(`${item.id}  ${item.kind} · ${item.title}\n    用户：${item.user.role}\n    考题：${item.exam ? item.exam.where : '没有数值考题，按事实检查'}\n    过关：${item.pass}`)
  process.exit()
}

const out = need('EIDOLON_PROGRESS_OUT')
/** A provider outside the DeepSeek adapter needs its `llm-pi-ai` entry. The file names the credential, never the key. */
const providers = process.env.EIDOLON_PROGRESS_PROVIDERS && JSON.parse(readFileSync(resolve(process.env.EIDOLON_PROGRESS_PROVIDERS), 'utf8'))
assert(!providers || providers[flags.provider], `EIDOLON_PROGRESS_PROVIDERS 里没有 ${flags.provider}，请用 --provider 指定其中一个`)
const route = () => ({ provider: flags.provider, model: flags.model, credentials: join(need('EIDOLON_PROGRESS_CONNECTED'), '.credentials.yaml'), providers })
const newSpeaker = () => new Speaker(join(out, `.speaker-${process.pid}`), route(), { PATH: process.env.PATH, HOME: process.env.HOME })

function report() {
  const text = summary(out)
  writeFileSync(join(out, 'summary.md'), text, { mode: 0o600 })
  console.log('\n' + text)
}

/** Work through a list with a few at a time. One failure does not stop the others. */
async function each(list, together, work) {
  const queue = [...list]
  await Promise.all(Array.from({ length: Math.min(together, queue.length) }, async () => {
    while (queue.length) {
      const entry = queue.shift()
      try { await work(entry) } catch (error) {
        process.exitCode = 1
        console.error(`程序出错 ${entry.id ?? entry}：${String(error.stack ?? error).slice(0, 800)}`)
      }
    }
  }))
}

/** Grade one attempt, ask the reviewing model when there is one, and save both. */
async function judge(folder, played, item, speaker, earlier) {
  const graded = grade(played, item)
  save(folder, played, item, graded, earlier)
  const reviewed = !speaker ? earlier : await review(speaker, played, item, graded.exam).catch(error => { console.error(`${item.id} 评审没有完成：${error.message}`) })
  save(folder, played, item, graded, reviewed)
  const missed = [
    ...graded.checks.filter(check => check.status === 'fail').map(check => `${check.label}：${check.detail.slice(0, 300)}`),
    ...(reviewed?.points ?? []).filter(point => !point.met).map(point => `没说到：${point.label}`),
  ]
  console.log(`${verdict({ id: item.id, checksPassed: graded.passed, review: reviewed })}  ${item.id}（${played.trials.length} 次试验，${played.minutes.toFixed(1)} 分）${missed.map(line => `\n    - ${line}`).join('')}`)
}

if (flags.grade || flags.review) {
  const speaker = flags.review ? newSpeaker() : undefined
  try {
    await each(attempts(out).filter(folder => !positionals.length || positionals.includes(load(folder).id)), 3, async folder => {
      const saved = load(folder)
      await judge(folder, saved, caseOf(saved.id), speaker, JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8')).review)
    })
  } finally { await speaker?.close() }
  report()
  process.exit()
}

/** The signed-in home is only opened by DSH itself. This program reads the site address and never the credentials. */
async function connect() {
  const infra = process.env.EIDOLON_PROGRESS_INFRA ? need('EIDOLON_PROGRESS_INFRA') : join(need('EIDOLON_PROGRESS_CONNECTED'), 'eidolon-infra')
  const { server_url: url, default_server_url: preset } = JSON.parse(readFileSync(join(infra, 'site.json'), 'utf8'))
  const site = { infra, serverUrl: preset ?? url, host: new URL(url).hostname, modelHub: process.env.EIDOLON_PROGRESS_MODEL_HUB }
  const sdk = need('EIDOLON_PROGRESS_SDK')
  assert(!existsSync(join(sdk, 'eidolon-infra')), 'EIDOLON_PROGRESS_SDK 必须是只装了插件的独立目录')
  const python = join(sdk, 'profiles/sdk/node_modules/@eidolon-apps/dsh-infra/python')
  const wheel = readdirSync(join(python, 'dist')).find(name => name.endsWith('.whl'))
  const packaged = createHash('sha256').update(readFileSync(join(python, 'dist', wheel))).update(readFileSync(join(python, 'requirements.lock'))).digest('hex')
  assert.equal(readFileSync(join(infra, 'cli/installed'), 'utf8'), packaged, '已连接的 eidolon 命令与打包插件不是同一版本。先在日常服务里更新插件，不要由测试替换它')
  assert.equal(JSON.parse(await eidolon(site, ['auth', 'status'])).state, 'connected', '站点未连接')
  return { sdk, site }
}

const chosen = positionals.length ? positionals.map(caseOf) : cases
const [repeat, parallel] = [Number(flags.repeat), Number(flags.parallel)]
assert(Number.isInteger(repeat) && repeat >= 1 && repeat <= 5, '--repeat 取 1 到 5')
assert(Number.isInteger(parallel) && parallel >= 1 && parallel <= 3, '--parallel 取 1 到 3')
const { sdk, site } = await connect()
mkdirSync(out, { recursive: true, mode: 0o700 })
const speaker = newSpeaker()
/** Attempts of one case never share a folder, also when several run at once. */
function newFolder(id) {
  const base = join(out, id)
  mkdirSync(base, { recursive: true, mode: 0o700 })
  const folder = join(base, String(1 + Math.max(0, ...readdirSync(base).map(Number).filter(Number.isInteger))))
  mkdirSync(folder, { mode: 0o700 })
  return folder
}
const active = new Set()
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    console.error('中断。正在停止本次提交的运行……')
    void Promise.all([...active].map(folder => stopAttempt(site, folder))).then(left => { console.error(left.flat().join('\n') || '都已停止'); process.exit(130) })
  })
}
try {
  await each(Array.from({ length: repeat }, () => chosen).flat(), parallel, async item => {
    const folder = newFolder(item.id)
    active.add(folder)
    const played = await play(item, { sdk, site, route: route(), speaker, folder })
    active.delete(folder)
    await judge(folder, played, item, speaker)
  })
} finally { await speaker.close() }
console.log(`模拟用户和评审用量（字元）：输入 ${speaker.tokens.input}，缓存 ${speaker.tokens.cached}，输出 ${speaker.tokens.output}`)
report()
