/** Session references in sent messages are resolved only against the current authorized board. */
import type { UserTextNodeProps, UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button, QuotePreview, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { artifactMention, artifactReference, proposalMention, type ArtifactCitation } from '../shared/artifacts.ts'
import { assetBody, assetMentions, type ReusableAsset } from '../shared/assets.ts'
import { assetTitle } from './Assets.tsx'
import type { ProposalVersionId } from '../shared/board.ts'
import { errorSelection } from './ErrorReference.ts'
import { citedAttempt, researchIndex } from '../shared/research.ts'
import { WorkNames, type ArtifactActionInjected } from './ArtifactAction.tsx'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { ResearchLink } from './target.ts'
import { artifactAddress, boardAddress } from './canvas.ts'
import { en, zh, type NS } from './locales.ts'
import { proposalPrompt } from './ProposalReference.ts'
import css from './Chat.module.css'

/** Sent references share the same renderer, independent of the input codec. */
export const SENT = 'eidolon-reference'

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

// Only recognize complete native quote lines. The board checks every destination again.
function researchQuote(text: string, from: number) {
  const scope = /^> \[train_plan revision [1-9]\d{0,15}\] ((?:[a-z][a-z0-9_-]{0,63}@[1-9]\d{0,15})(?:, [a-z][a-z0-9_-]{0,63}@[1-9]\d{0,15})*)$/gmu
  scope.lastIndex = from
  const list = scope.exec(text)
  const pattern = /^> \[(?:train_plan |artifact:)[^\r\n]*\]$/gmu
  pattern.lastIndex = from
  const first = pattern.exec(text)
  if (list && (!first || list.index < first.index)) {
    return { start: list.index, end: scope.lastIndex, links: list[1]!.split(', ').map(key => ({ key })), scope: true }
  }
  if (!first) return
  const links: ResearchLink[] = []
  let end = first.index
  for (let line: RegExpExecArray | null = first; line; line = pattern.exec(text)) {
    if (links.length && !/^\r?\n$/u.test(text.slice(end, line.index))) break
    const work = /^> \[train_plan ([a-z][a-z0-9_-]{0,63}@[1-9]\d{0,15})(?: run ([a-z0-9_-]{1,100}))?\]$/u.exec(line[0])
    if (work) links.push({ key: work[1]!, ...work[2] && { run: work[2] } })
    else {
      const entry = artifactMention(line[0])
      if (!entry) break
      links.push({ token: entry.token, kind: entry.kind, resultSeq: entry.resultSeq as SessionSeq })
    }
    end = pattern.lastIndex
  }
  if (links.length > 1 || (links[0] && 'key' in links[0])) return { start: first.index, end, links }
}

/** A single native quote can begin with the result reference. Plain user quotes keep their standard renderer. */
export const referenceRule: UserTextRule<typeof SENT> = {
  id: SENT,
  order: -11,
  match(text, from, facts) {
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
      const prefix = [zh, en].flatMap(copy => [copy.reuseEvidence, copy.modelContext]).map(line => line + '\n').find(value =>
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
      return <span className={css.actions}>{links.map((link, index) => {
        const item = 'key' in link && records?.get(link.key)
        const fallback = data.scope ? t('linkedWork', { index: index + 1 })
          : links.length > 1 ? t('linkedSource', { index: index + 1 }) : t('researchFrom')
        const verified = 'token' in link ? citation && link.resultSeq < citation.turnSeq
          : item && (!link.run || ('deliverable' in item && citedAttempt(item, link.run)))
        const title = verified && item ? item.title : fallback
        return interactive && citation && verified
          ? <Button key={index} size="sm" variant="outline" onClick={() => props.openResearch(link, citation)}>
            <span className={css.name}>{title}</span>
          </Button>
          : <Tag key={index} tone="neutral">{title}</Tag>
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

function SentAsset({ t, sessionId, useResource, assetId, citation, openEvidence, raw }: Props & {
  assetId: ReusableAsset['id']; citation: ArtifactCitation
}) {
  const { status, value } = useResource<'eidolon-board'>(boardAddress(sessionId))
  const entry = status === 'live' && value?.state === 'ready' && value.references?.find(row =>
    row.id === assetId && row.citation.messageSeq === citation.messageSeq && row.citation.messageId === citation.messageId
    && row.citation.turnSeq === citation.turnSeq && row.asset && raw.endsWith('\n' + assetBody(row.asset)))
  if (!entry || !entry.asset) return <span>{raw}</span>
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
