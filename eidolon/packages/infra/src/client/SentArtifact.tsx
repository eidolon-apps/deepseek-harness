/** Session references in sent messages are resolved only against the current authorized board. */
import type { UserTextNodeProps, UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button, QuotePreview, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { artifactMention, artifactReference, proposalMention, type ArtifactCitation } from '../shared/artifacts.ts'
import type { ProposalVersionId } from '../shared/board.ts'
import { errorSelection } from './ErrorReference.ts'
import type { ArtifactActionInjected } from './ArtifactAction.tsx'
import { artifactAddress, boardAddress } from './canvas.ts'
import { directoryAddress } from './projects.ts'
import type { NS } from './locales.ts'
import css from './Chat.module.css'

/** Sent references share the same renderer, independent of the input codec. */
export const SENT = 'eidolon-reference'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    [SENT]: { citation: ArtifactCitation | null } & (
      | { versionId: ProposalVersionId }
      | { token: string }
    )
  }
}

/** A single native quote can begin with the result reference. Plain user quotes keep their standard renderer. */
export const referenceRule: UserTextRule<typeof SENT> = {
  id: SENT,
  order: -11,
  match(text, from, facts) {
    if (!text.includes('eidolon', from) && !text.includes('[proposal:', from) && !text.includes('[artifact:', from)) return
    const proposal = proposalMention(text)
    const artifact = artifactMention(text)
    if (!proposal && !artifact) return
    const source = facts as { read(key: 'chatMessage'): ArtifactCitation | undefined }
    const citation = source.read('chatMessage') ?? null
    if (proposal && proposal.start >= from && (!artifact || artifact.start < from || proposal.start < artifact.start)) {
      return { id: SENT, start: proposal.start, end: proposal.end, data: { versionId: proposal.versionId, citation } }
    }
    if (!artifact || artifact.start < from) return
    const continuation = text.startsWith('> ', artifact.start) && /^(?:\r?\n> [^\r\n]*)+/u.exec(text.slice(artifact.end))
    const end = artifact.end + (continuation ? continuation[0].length : 0)
    return { id: SENT, start: artifact.start, end, data: { token: artifact.token, citation } }
  },
}

/** Navigation only, without any write permission. */
export interface SentArtifactInjected extends ArtifactActionInjected {
  openProposal(versionId: ProposalVersionId, citation: ArtifactCitation): void
}
type Props = UserTextNodeProps<typeof SENT> & PropsLocale<typeof NS> & InjectFace<SentArtifactInjected>

/** @param props - a matched reference. @returns an active link only when the source can be verified. */
export function SentArtifact(props: Props) {
  const { node: { data }, interactive, t, raw } = props
  if ('versionId' in data) return interactive && data.citation
    ? <Proposal {...props} versionId={data.versionId} citation={data.citation} />
    : <Tag tone="neutral">{t('artifactProposal')}</Tag>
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

function Proposal({ sessionId, versionId, citation, useResource, t, openProposal }: Props & {
  versionId: ProposalVersionId; citation: ArtifactCitation
}) {
  const { status, value } = useResource<'eidolon-board'>(boardAddress(sessionId))
  const version = status === 'live' && value?.state === 'ready' && value.versions.find(row => row.versionId === versionId)
  if (!version) return <Tag tone="neutral">{t('artifactProposal')}</Tag>
  return <Button size="sm" variant="outline" onClick={() => { openProposal(versionId, citation) }}>
    {t('proposalVersion', { version: version.revision })}
  </Button>
}

function Result({ sessionId, token, citation, useResource, t, openArtifact, raw }: Props & {
  token: string; citation: ArtifactCitation
}) {
  const directory = useResource<'eidolon-projects'>(directoryAddress(sessionId))
  const projects = directory.status === 'live' && directory.value?.state === 'ready' ? directory.value.projects : []
  const { status, value } = useResource<'eidolon-artifacts'>(artifactAddress(sessionId, projects, 1, citation.messageSeq))
  const entry = status === 'live' && value?.state === 'ready' && value.occurrences.find(row =>
    row.citation?.messageSeq === citation.messageSeq && row.citation.messageId === citation.messageId
    && row.citation.turnSeq === citation.turnSeq)
  if (!entry || !projects.some(project => project.projectId === entry.target.projectId && !project.archived
    && project.linkedSessionIds.includes(sessionId))) return <Tag tone="neutral">{t('artifactSource')}</Tag>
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
      {t('errorLink', { version: entry.target.version, row: item.row })}
    </Button>)}</span>
  }
  return <Button size="sm" variant="outline" onClick={() => { openArtifact(entry, kind) }}>{t('artifactSource')}</Button>
}
