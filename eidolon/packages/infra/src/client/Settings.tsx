/** Site changes and compute permission for the current Host on the Plugins page. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState, ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { Button, Input, StateDot, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useEffect, useId, useRef, useState } from 'react'
import type { InfraSettings, SettingsFailure, SettingsResult } from '../shared/settings.ts'
import { en, settingsLocale, zh } from './settings-copy.ts'
import css from './Settings.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-settings': InfraSettings | 'unavailable'
  }
}

type Action =
  | { kind: 'probe'; serverUrl: string }
  | { kind: 'switch'; serverUrl: string; revision: string }
  | { kind: 'permission'; enabled: boolean; revision: string }

interface Injected {
  packageName: string
  hooks: { settingsHost: ConnectionGenerationState }
  run(action: Action, generation: number, signal: AbortSignal): Promise<SettingsResult>
}

type Props = Pick<PropsRuntime<'plugins.bundle.settings'>, 'subject' | 'useResource'> &
  PropsLocale<typeof settingsLocale> & InjectFace<Injected>
type Copy = Pick<Props, 't'>
type ControlsProps = Copy & Pick<Props, 'run'> & { generation: number; reload(): void; settings: InfraSettings }
const address = 'dsh-resource://eidolon-settings/current/'

/**
 * Register settings independently of the optional training tools. Only a visible bundle detail subscribes.
 * @param ctx - client with the Infra Remote and plugin page slots.
 * @param packageName - bundle whose settings own this section.
 */
export function registerSettings(ctx: Context, packageName: string): void {
  const { generation } = ctx.get('connection') as ConnectionHandle
  const remote = ctx.remote.eidolonSettings
  const injected: Injected = {
    packageName,
    hooks: { settingsHost: generation },
    async run(action, expected, signal) {
      if (expected !== generation.getSnapshot()?.id || signal.aborted) return { ok: false, reason: 'conflict' }
      const method = () => {
        switch (action.kind) {
          case 'probe': return remote.probe({ serverUrl: action.serverUrl }, signal)
          case 'switch': return remote.switchSite({ revision: action.revision, serverUrl: action.serverUrl }, signal)
          case 'permission': return remote.setAutoCompute({ revision: action.revision, enabled: action.enabled }, signal)
        }
      }
      const result = await method()
      if (!result.ok) throw result.error
      return result.value
    },
  }
  ctx.remoteAccess.whenAccess('eidolonSettings/watch', function* () {
    yield ctx.locale.register(settingsLocale, { zh, en })
    yield ctx.resources.register({
      protocol: 'eidolon-settings',
      async *open(url, { signal }) {
        const host = generation.getSnapshot()
        if (!host || signal.aborted || !url.startsWith(address + host.id + '/')) return
        try {
          for await (const value of remote.watch(signal)) {
            if (signal.aborted || generation.getSnapshot()?.id !== host.id) return
            yield { ok: true, value }
          }
        } catch (_interrupted) {
          // Losing the owner's stream invalidates both the address and the displayed grant.
        }
        if (!signal.aborted) yield { ok: true, value: 'unavailable' }
      },
    })
    yield ctx.slots.inject('plugins.bundle.settings', () => ctx.slots.register({
      name: 'plugins.bundle.settings', id: packageName, locale: settingsLocale, inject: () => injected,
    }, InfraSettingsSection))
    yield ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
      name: 'plugins.detail.section', id: packageName, locale: settingsLocale, inject: () => injected,
    }, BuiltInSettings))
  })
}

/** @param props - built-in plugin page with the registered CLI account above it.
 * @returns the same site and compute controls as the installable bundle.
 */
function BuiltInSettings(props: Props) {
  const generation = props.useSettingsHost(value => value?.id)
  if (props.subject.kind !== 'item' || props.subject.id !== props.packageName) return null
  return <SettingsPageForHost {...props} generation={generation} training />
}

/** @param props - current plugin detail and scoped actions.
 * @returns the active Infra row's controls or no contribution on unrelated pages.
 */
export function InfraSettingsSection(props: Props) {
  const { subject, packageName } = props
  const generation = props.useSettingsHost(value => value?.id)
  if (subject.kind !== 'bundle' || subject.pkg.name !== packageName || !subject.pkg.enabled) return null
  if (!subject.pkg.rows.some(row => row.enabled && row.moduleName === packageName)) return null
  const training = subject.pkg.rows.some(row => row.enabled && row.moduleName === packageName + '/train')
  return <SettingsPageForHost {...props} generation={generation} training={training} />
}

function SettingsPageForHost(props: Props & { generation: number | undefined; training: boolean }) {
  const { generation, training } = props
  if (generation === undefined) return <p role="status" className={css.hint}>{props.t('disconnected')}</p>
  return <SettingsPage key={generation} useResource={props.useResource} run={props.run}
    generation={generation} training={training} t={props.t} />
}

function SettingsPage({ t, generation, training, useResource, run }:
  Pick<Props, 'useResource' | 't' | 'run'> & { generation: number; training: boolean }) {
  const [attempt, setAttempt] = useState(0)
  const reload = () => { setAttempt(count => count + 1) }
  const { value, status } = useResource<'eidolon-settings'>(address + generation + '/' + attempt)
  if (status === 'loading') return <p role="status" className={css.hint}>{t('loading')}</p>
  if (status !== 'live' || !value || value === 'unavailable') {
    return <div className={css.row}>
      <p className={css.error} role="alert">{t('unavailableSettings')}</p>
      <Button variant="outline" size="sm" onClick={reload}>{t('retry')}</Button>
    </div>
  }
  return <div className={css.panel} data-eidolon-settings="">
    <Controls key={value.serverUrl} settings={value} generation={generation} run={run} reload={reload} t={t} />
    <section className={css.section}>
      <div className={css.row}>
        <h4 className={css.title}>{t('capabilities')}</h4>
        {value.storageReady && <span className={css.status}><StateDot state="done" />{t('records')}</span>}
      </div>
      {!value.storageReady && <p role="status" className={css.error}>{t('noRecords')}</p>}
      {!training && <p className={css.hint}>{t('noTraining')}</p>}
      <p className={css.hint}>{t('local')} {t('cloud')}</p>
      <details className={css.examples}>
        <summary>{t('examples')}</summary>
        <p>{t('plan')}</p>
        <p>{t('run')}</p>
        <p className={css.hint}>{t('history')}</p>
      </details>
    </section>
  </div>
}

type Notice = { action: Action['kind']; error?: SettingsFailure | 'uncertain' }

function Controls({ settings, t, generation, run, reload }: ControlsProps) {
  const { serverUrl, locked, installed, busy, autoCompute, paused, connected, revision, defaultServerUrl } = settings
  const id = useId()
  const [draft, setDraft] = useState<string>()
  const [pending, setPending] = useState<Action['kind']>()
  const [notice, setNotice] = useState<Notice>()
  const request = useRef<AbortController>(undefined)
  useEffect(() => () => { request.current?.abort() }, [])
  if (!defaultServerUrl) return <p className={css.hint} role="status">{t('noSite')}</p>
  const input = locked ? serverUrl : draft ?? serverUrl
  const target = input.trim()
  const dirty = target !== serverUrl
  const reloadNeeded = notice?.error === 'uncertain' || notice?.error === 'conflict'
  const disabled = pending !== undefined || reloadNeeded
  const scope = [settings.user, settings.workspace, settings.environment].filter(Boolean).join(' / ')
  const edit = (value?: string) => {
    setDraft(value)
    setNotice(undefined)
  }
  async function submit(action: Action) {
    if (request.current || disabled) return
    const controller = new AbortController()
    request.current = controller
    setPending(action.kind)
    setNotice(undefined)
    try {
      const result = await run(action, generation, controller.signal)
      if (controller.signal.aborted) return
      if (!result.ok) setNotice({ action: action.kind, error: result.reason })
      else if (action.kind !== 'permission') setNotice({ action: action.kind })
    } catch (_transport) {
      if (!controller.signal.aborted) setNotice({ action: action.kind, error: 'uncertain' })
    } finally {
      request.current = undefined
      if (!controller.signal.aborted) setPending(undefined)
    }
  }
  function feedback(permission: boolean) {
    if (!notice || (notice.action === 'permission') !== permission) return null
    if (!notice.error) return <p role="status" className={css.status}>
      <StateDot state="done" />{t(notice.action === 'probe' ? 'reachable' : 'switched')}
    </p>
    return <div className={css.row}>
      <p role="alert" className={css.error}>{t(notice.error)}</p>
      {reloadNeeded && <Button variant="outline" size="sm" onClick={reload}>{t('retry')}</Button>}
    </div>
  }
  return <>
    <section className={css.section} aria-busy={pending === 'probe' || pending === 'switch'}>
      <h4 className={css.title}><label htmlFor={id}>{t('site')}</label></h4>
      <Input id={id} type="url" dir="ltr" autoComplete="off" spellCheck={false} value={input}
        aria-describedby={id + '-hint'} readOnly={locked || disabled} onChange={e => { edit(e.target.value) }} />
      <p className={css.hint} id={id + '-hint'}>{t(locked ? 'locked' : 'hint')}</p>
      {dirty && serverUrl && <p className={css.hint}>{t('current', { url: serverUrl })}</p>}
      {dirty && <p className={css.hint}>{t('switchHint')}</p>}
      <div className={css.actions}>
        <Button variant="outline" size="sm" disabled={disabled || !target || !installed}
          onClick={() => { void submit({ kind: 'probe', serverUrl: target }) }}>
          {t(pending === 'probe' ? 'probing' : 'probe')}
        </Button>
        {!locked && <Button size="sm" disabled={disabled || input === defaultServerUrl}
          onClick={() => { edit(defaultServerUrl) }}>{t('restore')}</Button>}
        {dirty && <Button size="sm" disabled={disabled} onClick={() => { edit() }}>{t('discard')}</Button>}
        {!locked && <Button variant={dirty ? 'primary' : 'outline'} size="sm" disabled={disabled || !dirty || !target || busy || !installed}
          onClick={() => { void submit({ kind: 'switch', revision, serverUrl: target }) }}>
          {t(pending === 'switch' ? 'switching' : 'switchSite')}
        </Button>}
      </div>
      {!installed && <p className={css.hint}>{t('missing')}</p>}
      {busy && dirty && <p className={css.hint}>{t('busy')}</p>}
      {feedback(false)}
    </section>
    <section className={css.section} aria-busy={pending === 'permission'}>
      <div className={css.row}>
        <h4 className={css.title}>{t('compute')}</h4>
        <Switch label={t('compute')} checked={autoCompute || paused} describedBy={id + '-compute'}
          disabled={disabled || (!autoCompute && !paused && (!connected || busy || dirty))}
          onChange={enabled => { void submit({ kind: 'permission', revision, enabled }) }} />
      </div>
      <div className={css.section} id={id + '-compute'}>
        <p>{paused ? t('paused') : connected ? t('scope') : t('signIn')}{connected && scope && <bdi> · {scope}</bdi>}</p>
        {connected && !autoCompute && (dirty || busy) && !pending && <p className={css.hint}>{t(dirty ? 'finishEditing' : 'wait')}</p>}
        <p className={css.hint}>{t('computeHint')} {t('cost')}</p>
      </div>
      {pending === 'permission' && <p role="status" className={css.hint}>{t('saving')}</p>}
      {feedback(true)}
    </section>
  </>
}
