/** Session references in sent messages are resolved only against the current authorized board. */
import type { UserTextNodeProps, UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button, QuotePreview, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { artifactMention, artifactReference, proposalMention, type ArtifactCitation } from '../shared/artifacts.ts'
import { assetBody, assetMentions, type ReusableAsset } from '../shared/assets.ts'
import { assetTitle } from './Assets.tsx'
import type { ProposalVersionId } from '../shared/board.ts'
import { errorSelection } from './ErrorReference.ts'
import { attemptName, receiptTitle, workMention, workTitles } from './ResearchReference.ts'
import { researchIndex } from '../shared/research.ts'
import { WorkNames, type ArtifactActionInjected } from './ArtifactAction.tsx'
import type { TrainingHead } from '../shared/training.ts'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { ResearchLink } from './target.ts'
import { artifactAddress, boardAddress } from './canvas.ts'
import { historyAddress, stateAddress } from './training-state.ts'
import { en, zh, type NS } from './locales.ts'
import { proposalPrompt } from './ProposalReference.ts'
import css from './Chat.module.css'

/** Sent references share the same renderer, independent of the input codec. */
export const SENT = 'eidolon-reference'

// Existing messages keep the picker text they were sent with.
const pickerPrefixes = [
  ...[zh, en].flatMap(copy => [copy.reuseEvidence, copy.modelContext]),
  '我选了其他对话里的模型。请核对记录，只有在我明确要求试用并确认后才调用。',
  'I selected a model from another chat. Verify the record and only run it after I explicitly request and confirm a trial.',
  '来自其他会话的只读材料。使用前核对文件或模型记录，操作需要单独授权。',
  'Read-only material from another session. Verify the file or model record before use. Operations require separate approval.',
].map(line => line + '\n')

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    [SENT]: { citation: ArtifactCitation | null } & (
      | { archived: true }
      | { links: ResearchLink[]; scope?: boolean }
      | { versionId: ProposalVersionId }
      | { token: string }
      | { assetId: ReusableAsset['id'] }
    )
  }
}

// Preserve UTF-16 offsets so examples inside code fences remain ordinary message text.
function outsideCode(text: string) {
  if (!/^ {0,3}(?:`{3}|~{3})/mu.test(text)) return text
  let fence: string | undefined
  return text.replace(/^[^\r\n]+/gmu, line => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line)
    if (!fence) {
      if (!marker) return line
      fence = marker[1]
    } else if (marker?.[1]?.startsWith(fence) && !marker[2]!.trim()) fence = undefined
    return ' '.repeat(line.length)
  })
}

// Only recognize complete native quote lines. The board checks every destination again.
function researchQuote(text: string, from: number) {
  const scope = /^> \[train_plan revision [1-9]\d{0,15}\] ((?:[a-z][a-z0-9_-]{0,63}@[1-9]\d{0,15})(?:, [a-z][a-z0-9_-]{0,63}@[1-9]\d{0,15})*)$/gmu
  scope.lastIndex = from
  const list = scope.exec(text)
  const pattern = /^> \[(?:train_plan |artifact:)[^\r\n]*\]$/gmu
  pattern.lastIndex = from
  const first = pattern.exec(text)
  if (list && (!first || list.index < first.index)) {
    const keys = list[1]!.split(', ')
    if (new Set(keys).size !== keys.length) return
    return { start: list.index, end: scope.lastIndex, links: keys.map(key => ({ key })), scope: true }
  }
  if (!first) return
  const links: ResearchLink[] = []
  let end = first.index
  for (let line: RegExpExecArray | null = first; line; line = pattern.exec(text)) {
    if (links.length && !/^\r?\n$/u.test(text.slice(end, line.index))) break
    const work = workMention(line[0].slice(2))
    if (work) links.push(work)
    else {
      const entry = artifactMention(line[0])
      if (!entry) break
      links.push({ token: entry.token, kind: entry.kind, resultSeq: entry.resultSeq as SessionSeq })
    }
    end = pattern.lastIndex
  }
  if (links.length > 2 || (links.length === 2 && JSON.stringify(links[0]) === JSON.stringify(links[1]))) return
  if (links.length > 1 || (links[0] && 'key' in links[0])) return { start: first.index, end, links }
}

/** A single native quote can begin with the result reference. Plain user quotes keep their standard renderer. */
export const referenceRule: UserTextRule<typeof SENT> = {
  id: SENT,
  order: -11,
  match(input, from, facts) {
    const text = outsideCode(input)
    const previous = text.includes('projectRevision=', from) &&
      /\n\n(?:项目仅用于定位，远程任务需单独确认。|Project context only\. Remote jobs require separate approval\.)\nprojectId=[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12} projectRevision=[1-9]\d*$/u.exec(text)
    const research = researchQuote(text, from)
    if (!research && !previous && !text.includes('eidolon', from) && !text.includes('[proposal:', from) && !text.includes('[artifact:', from)) return
    const proposal = proposalMention(text)
    const artifact = artifactMention(text)
    const asset = text.includes('[eidolon-asset:', from) && Array.from(assetMentions(text)).find(row => row.start >= from)
    if (!research && previous && previous.index >= from && !asset && (!proposal || proposal.start < from) && (!artifact || artifact.start < from)) {
      return { id: SENT, start: previous.index, end: text.length, data: { archived: true, citation: null } }
    }
    if (!research && !proposal && !artifact && !asset) return
    const source = facts as { read(key: 'chatMessage'): ArtifactCitation | undefined }
    const citation = source.read('chatMessage') ?? null
    if (research && (!asset || research.start < asset.start)
      && (!proposal || proposal.start < from || research.start < proposal.start)
      && (!artifact || artifact.start < from || research.start <= artifact.start)) {
      return { id: SENT, start: research.start, end: research.end, data: { links: research.links, ...research.scope && { scope: true }, citation } }
    }
    if (asset && (!proposal || proposal.start < from || asset.start < proposal.start)
        && (!artifact || artifact.start < from || asset.start < artifact.start)) {
      const prefix = pickerPrefixes.find(value =>
        asset.start - value.length >= from && text.endsWith(value, asset.start)
          && (asset.start === value.length || text[asset.start - value.length - 1] === '\n'))
      return { id: SENT, start: asset.start - (prefix?.length ?? 0), end: asset.end, data: { assetId: asset.id, citation } }
    }
    if (proposal && proposal.start >= from && (!artifact || artifact.start < from || proposal.start < artifact.start)) {
      let end = proposal.end
      for (const copy of [zh, en]) {
        const closing = '\n' + (proposal.revise ? copy.proposalRequestLimit : copy.proposalPermissions)
        const index = text.indexOf(closing, proposal.end)
        if (index !== -1 && (index + closing.length === text.length || text[index + closing.length] === '\n')) {
          end = index + closing.length
          break
        }
      }
      return { id: SENT, start: proposal.start, end, data: { versionId: proposal.versionId, citation } }
    }
    if (!artifact || artifact.start < from) return
    const continuation = !research && text.startsWith('> ', artifact.start) && /^(?:\r?\n> [^\r\n]*)+/u.exec(text.slice(artifact.end))
    const end = artifact.end + (continuation ? continuation[0].length : 0)
    return { id: SENT, start: artifact.start, end, data: { token: artifact.token, citation } }
  },
}

/** Navigation only, without any write permission. */
export interface SentArtifactInjected extends ArtifactActionInjected {
  openResearch(link: ResearchLink, citation: ArtifactCitation): void
  openProposal(versionId: ProposalVersionId, citation: ArtifactCitation): void
}
type Props = UserTextNodeProps<typeof SENT> & PropsLocale<typeof NS> & InjectFace<SentArtifactInjected>

/** @param props - a matched reference. @returns an active link only when the source can be verified. */
export function SentArtifact(props: Props) {
  const { node: { data }, interactive, t, raw } = props
  if ('links' in data) {
    const { citation, links } = data
    return <WorkNames sessionId={props.sessionId} useResource={props.useResource}>{plan => {
      const records = plan && researchIndex(plan).records
      const titles = workTitles(plan, t)
      return <span className={css.actions}>{links.map((link, index) => {
        const kind = data.scope ? 'linkedWork' : 'linkedSource'
        const fallback = links.length === 1 ? t('researchLinkUnavailable') : t(kind, { index: index + 1 })
        if ('token' in link) {
          if (!citation || link.resultSeq >= citation.turnSeq) return <Tag key={link.token} tone="neutral">{fallback}</Tag>
          return <SentReceipt key={link.token} {...props} link={link} citation={citation} fallback={fallback} />
        }
        const item = records?.get(link.key)
        const attempt = link.run && item && 'deliverable' in item && attemptName(item, link.run, t)
        const key = JSON.stringify([link.key, link.run])
        if (!item || (link.run && !attempt)) return <Tag key={key} tone="neutral">{fallback}</Tag>
        const title = [titles.get(link.key), attempt].filter(Boolean).join(' · ')
        return interactive && citation
          ? <Button key={key} className={css.result} size="sm" variant="outline" onClick={() => props.openResearch(link, citation)}>
              <span className={css.name}>{title}</span>
            </Button>
          : <Tag key={key} tone="neutral">{title}</Tag>
      })}</span>
    }}</WorkNames>
  }
  if ('archived' in data) return <Tag tone="neutral">{t('archiveLabel')}</Tag>
  if ('assetId' in data) return data.citation && interactive
    ? <SentAsset {...props} assetId={data.assetId} citation={data.citation} /> : <span>{raw}</span>
  if ('versionId' in data) return interactive && data.citation
    ? <Proposal {...props} versionId={data.versionId} citation={data.citation} />
    : <span>{raw}</span>
  const lines = raw.split(/\r?\n> /u).slice(1)
  const preview = errorSelection(lines[0] ?? '') ? lines.slice(1) : lines
  const body = preview.join('\n')
  return <>
    {body && <QuotePreview text={body} />}
    {interactive && data.citation
      ? <Result {...props} token={data.token} citation={data.citation} />
      : <Tag tone="neutral">{t('artifactSource')}</Tag>}
  </>
}

type ReceiptProps = Pick<Props, 't' | 'sessionId' | 'useResource' | 'openResearch' | 'interactive'> & {
  link: Extract<ResearchLink, { token: string }>; citation: ArtifactCitation; fallback: string
}

function SentReceipt(props: ReceiptProps) {
  const { sessionId, useResource, fallback } = props
  const state = useResource<'eidolon-playgrounds'>(stateAddress(sessionId))
  const head = state.status === 'live' && state.value?.state === 'ready' ? state.value.head : undefined
  if (head?.ownerId !== sessionId) return <Tag tone="neutral">{fallback}</Tag>
  return <ReceiptName {...props} head={head} />
}

function ReceiptName({ t, sessionId, useResource, head, link, citation, fallback, openResearch, interactive }: ReceiptProps & {
  head: TrainingHead
}) {
  const listing = useResource<'eidolon-artifacts'>(artifactAddress(sessionId, 1, link.resultSeq, head.revision))
  const history = useResource<'eidolon-history'>(historyAddress(sessionId, head))
  const entry = listing.status === 'live' && listing.value?.state === 'ready' && listing.value.occurrences.find(row =>
    !row.citation && row.target.ownerId === sessionId && row.resultSeq === link.resultSeq
    && row.kinds.includes(link.kind) && artifactReference(row, link.kind) === link.token)
  if (!entry || history.status !== 'live' || history.value?.state !== 'ready') return <Tag tone="neutral">{fallback}</Tag>
  const title = receiptTitle(entry, link.kind, history.value, t)
  if (!interactive) return <Tag tone="neutral">{title}</Tag>
  return <Button className={css.result} size="sm" variant="outline" onClick={() => openResearch(link, citation)}>
    <span className={css.name}>{title}</span>
  </Button>
}

function SentAsset({ t, sessionId, useResource, assetId, citation, openEvidence, raw }: Props & {
  assetId: ReusableAsset['id']; citation: ArtifactCitation
}) {
  const { status, value } = useResource<'eidolon-board'>(boardAddress(sessionId))
  const entry = status === 'live' && value?.state === 'ready' && value.references?.find(row =>
    row.id === assetId && row.citation.messageSeq === citation.messageSeq && row.citation.messageId === citation.messageId
    && row.citation.turnSeq === citation.turnSeq && row.asset && raw.endsWith('\n' + assetBody(row.asset)))
  if (!entry || !entry.asset) {
    const fromPicker = pickerPrefixes.some(prefix => raw.startsWith(prefix))
    if (!fromPicker) return <span>{raw}</span>
    return <Tag tone="neutral">{t(status === 'loading' ? 'loading' : 'reuseUnavailable')}</Tag>
  }
  return <Button className={css.asset} size="sm" variant="outline" onClick={() => { openEvidence({ assetId, messageSeq: citation.messageSeq }) }}>
    <span className={css.name}>{assetTitle(t, entry.asset)}</span>
  </Button>
}

function Proposal({ sessionId, versionId, citation, useResource, t, openProposal, raw }: Props & {
  versionId: ProposalVersionId; citation: ArtifactCitation
}) {
  const { status, value } = useResource<'eidolon-board'>(boardAddress(sessionId))
  const version = status === 'live' && value?.state === 'ready' && value.versions.find(row => row.versionId === versionId)
  const mention = proposalMention(raw)
  const text = mention && raw.slice(mention.end)
  if (text && (!version || text !== '\n' + proposalPrompt(t, version, mention?.revise))) return <span>{raw}</span>
  if (!version) return <Tag tone="neutral">{t('artifactProposal')}</Tag>
  return <Button size="sm" variant="outline" onClick={() => { openProposal(versionId, citation) }}>
    {t(mention?.revise ? 'proposalRevise' : 'proposalVersion')}
  </Button>
}

function Result({ sessionId, token, citation, useResource, t, openArtifact, raw }: Props & {
  token: string; citation: ArtifactCitation
}) {
  const { status, value } = useResource<'eidolon-artifacts'>(artifactAddress(sessionId, 1, citation.messageSeq))
  const entry = status === 'live' && value?.state === 'ready' && value.occurrences.find(row =>
    row.citation?.messageSeq === citation.messageSeq && row.citation.messageId === citation.messageId
    && row.citation.turnSeq === citation.turnSeq)
  if (!entry || entry.target.ownerId !== sessionId) return <Tag tone="neutral">{t('artifactSource')}</Tag>
  const kind = entry.kinds.find(value => artifactReference(entry, value) === token)
  if (!kind) return <Tag tone="neutral">{t('artifactSource')}</Tag>
  const line = raw.split(/\r?\n> /u, 2)[1]
  if (line?.startsWith('[self-test:')) {
    const hint = errorSelection(line)
    if (!hint || (kind !== 'evaluation' && kind !== 'run') || !entry.target.runId || (kind === 'evaluation' && entry.assessment === 'independent')) {
      return <Tag tone="neutral">{t('errorExpired')}</Tag>
    }
    return <span className={css.actions}>{hint.selected.map(item => <Button key={item.row} size="sm" variant="outline"
      onClick={() => { openArtifact(entry, kind, item) }}>
      {t('errorLink', { row: item.row })}
    </Button>)}</span>
  }
  return <Button size="sm" variant="outline" onClick={() => { openArtifact(entry, kind) }}>{t('artifactSource')}</Button>
}
