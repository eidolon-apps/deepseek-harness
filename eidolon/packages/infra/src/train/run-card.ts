/** The confirmation card of one run: a few sentences for the user and the complete scope for the audit log. */

import {
  approvalQuote, confirmationCard, hardwareText, namesText, sentences, siteName, sizeText, timeText, type CardText,
} from './approval.ts'
import type { RunnableTrial } from './history.ts'
import { destinationLabel, type Identity } from './identity.ts'
import { INLINE_BYTES, sha256, type PreparedOrder, type RunSettings } from './order.ts'
import { addedPackages, PYTHON, repositoryOf } from './program.ts'
import type { TrainingRecord } from './record.ts'

/** Names a worker size that the program asked for. The usual size of the workspace needs no mention. */
function sizeSentence({ cpus, memoryGiB }: RunnableTrial['program']): CardText | undefined {
  const parts = [
    cpus !== undefined && { en: `${String(cpus)} CPU core${cpus === 1 ? '' : 's'}`, zh: `${String(cpus)} 核 CPU` },
    memoryGiB !== undefined && { en: `${String(memoryGiB)} GB of memory`, zh: `${String(memoryGiB)} GB 内存` },
  ].filter(part => !!part)
  return parts.length ? { en: `It uses ${parts.map(part => part.en).join(' and ')}.`, zh: `使用 ${parts.map(part => part.zh).join('、')}。` } : undefined
}

/** Names what is installed besides ordinary packages, because it takes longer or comes from a place the user may want to know. */
function environmentSentence({ python, system = [] }: RunnableTrial['program'], added: readonly string[]): CardText | undefined {
  const sources = added.map(repositoryOf).filter(source => source !== undefined)
  const tools = [...python ? [`Python ${python}`] : [], ...system]
  const [names, places] = [namesText(tools, { en: 'items', zh: '项' }), namesText(sources, { en: 'repositories', zh: '个代码仓库' })]
  if (!tools.length && !sources.length) return
  return {
    en: `First it installs ${[tools.length && names.en.replace(/,$/u, ''), sources.length && `code from ${places.en.replace(/,$/u, '')}`].filter(Boolean).join(' and ')}. This takes longer the first time.`,
    zh: `运行前先安装${[tools.length && ` ${names.zh.trim()}`, sources.length && ` ${places.zh.trim()} 的代码`].filter(Boolean).join('，以及')}，第一次会比较久。`,
  }
}

/** What the same approval also covers. A program with internet access always asks again. */
function coverage({ purpose, program: { network } }: RunnableTrial, { repairs, tries }: RunSettings): { card: CardText; audit: string } | undefined {
  if (network) return
  if (purpose === 'try') {
    return tries ? {
      card: { en: `Up to ${String(tries)} more tries with other inputs need no new approval.`, zh: `之后换输入再试，最多 ${String(tries)} 次，不再询问。` },
      audit: ` Covers up to ${String(tries)} further runs that change only small input files, or after a failure the content of these Python files and what is installed for them, with the same limits, earlier results and login.`,
    } : undefined
  }
  return repairs ? {
    card: { en: `If the program fails, the AI can repair and rerun it up to ${String(repairs)} times without asking again.`, zh: `程序出错时，AI 可以修好重跑，最多 ${String(repairs)} 次，不再询问。` },
    audit: ` Covers up to ${String(repairs)} repaired reruns that change only the content of these Python files and what is installed for them, with the same data files, limits, earlier results and login.`,
  } : undefined
}

/**
 * @param record - conversation that owns the trial.
 * @param trial - version to run.
 * @param account - site and login that receive it.
 * @param prepared - exact order.
 * @param settings - worker sizes, preinstalled packages and what an approval covers.
 * @returns the card to show before anything is sent.
 */
export function runCard(record: TrainingRecord, trial: RunnableTrial, account: Identity, prepared: PreparedOrder, settings: RunSettings) {
  const { inputs, submission: { cpu, memory, seconds, digests, retryOf }, checkpointsOf } = prepared
  const spec = trial.program
  const { entry, outputs, gpus, network, uses = [] } = spec
  const [title, site, time, hardware] = [approvalQuote(trial.title), siteName(account), timeText(seconds), hardwareText(gpus)]
  const code = (file: string) => file.endsWith('.py')
  // The data is what a person wants to recognize, so it comes before the programs.
  const files = namesText(inputs.map(({ file }) => file).sort((a, b) => Number(code(a)) - Number(code(b))))
  const size = sizeText(inputs.reduce((sum, { bytes }) => sum + bytes.length, 0))
  const stored = inputs.some(({ bytes }) => bytes.length > INLINE_BYTES)
  const reused = namesText(uses.map(use => {
    const source = record.work.versions.find(row => row.trial.id === use.id && row.trial.version === use.version)
    return `${source?.trial.title ?? use.id} · ${use.path}`
  }), { en: 'results', zh: '项结果' })
  const environment = gpus ? settings.gpuPackages : settings.cpuPackages
  const added = addedPackages(environment, spec.packages)
  const covered = coverage(trial, settings)
  const text = sentences(
    {
      en: `${retryOf ? `Run ${title} again` : `Run ${title}`}, for at most ${time.en} ${hardware.en}.`,
      zh: `${retryOf ? '重新运行' : '运行'} ${title}，最多 ${time.zh}，${hardware.zh}。`,
    },
    sizeSentence(spec),
    environmentSentence(spec, added),
    { en: `Sends ${files.en} to ${site.en}, ${size}.`, zh: `把 ${files.zh}发到 ${site.zh}，共 ${size}。` },
    stored && { en: 'The site keeps the data for this conversation, so unchanged data is not sent again.', zh: '数据会留在站点上供本次对话使用，内容没变就不再重传。' },
    uses.length > 0 && { en: `Continues from saved results: ${reused.en}.`, zh: `接着已保存的 ${reused.zh}运行。` },
    !!checkpointsOf.length && { en: 'If the interrupted run left checkpoints, it continues from them.', zh: '如果上次中断时留有进度，就接着运行。' },
    network && { en: 'It has internet access to download models or data, and can also send out what it reads.', zh: '程序会联网下载模型或数据，也能把读到的内容发出去。' },
    covered?.card,
  )
  const list = (values: readonly string[]) => values.map(approvalQuote).join(', ') || '—'
  const scope = `${title} · ${trial.id} · ${sha256(JSON.stringify([trial, digests])).slice(0, 12)}`
  return confirmationCard(record, text, [
    `${retryOf ? 'Retry ' + retryOf : 'Run custom code'} · ${scope}\nSend only ${list(trial.files)} to ${destinationLabel(account)}.${stored ? ` Files above ${sizeText(INLINE_BYTES)} stay on volume ${record.volume} for later trials.` : ''}`,
    ` Run ${approvalQuote(entry)} on Infra ${network ? 'with internet access. It can download models and can send out anything it reads. Programs with internet access share one model cache in this workspace' : 'offline'}.`,
    uses.length ? ` It also reads results saved on Infra: ${list(uses.map(use => `${use.path} (${use.id} v${String(use.version)})`))}.` : '',
    checkpointsOf.length ? ' It continues from the checkpoints of the interrupted run, if there are any.' : '',
    ` Python ${spec.python ?? PYTHON}. Packages: ${list([...environment, ...added])}.`,
    spec.system ? ` System packages: ${list(spec.system)}.` : '',
    ` Worker: ${String(cpu)} CPU · ${String(memory)} MiB · ${String(gpus)} GPU · ${String(seconds)} s. Controller: ${String(settings.cpuCores)} CPU · ${String(settings.cpuMemoryMiB)} MiB.`,
    ` Cost unknown. Save ${list(outputs)}. No deployment.`, covered?.audit ?? '',
  ].join(''))
}
