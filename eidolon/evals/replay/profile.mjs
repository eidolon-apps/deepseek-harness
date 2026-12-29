/** Private copy of the installed SDK bundle. The synthetic provider never inherits a site or API key. */
import assert from 'node:assert/strict'
import { copyFileSync, cpSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * @param home - the disposable Harness home for this case.
 * @param fixture - the replay script, read only in replay mode.
 * @param recording - enable the local script adapter.
 * @returns the isolated SDK options and working paths.
 */
export function profileFor(home, fixture, recording) {
  assert(process.env.EIDOLON_LIVE_SDK, 'Set EIDOLON_LIVE_SDK to an isolated SDK home with the packed plugin installed')
  const source = resolve(process.env.EIDOLON_LIVE_SDK, 'profiles/sdk')
  const profile = join(home, 'profiles/sdk')
  mkdirSync(profile, { recursive: true })
  copyFileSync(join(source, 'package.json'), join(profile, 'package.json'))
  cpSync(join(source, 'node_modules'), join(profile, 'node_modules'), { recursive: true })
  const cwd = join(home, 'inputs')
  mkdirSync(cwd)
  const calls = join(home, 'calls')
  const step = join(home, 'step.json')
  const options = {
    profile: 'sdk', dshHome: home, cwd, processCwd: cwd, patches: [join(import.meta.dirname, 'patch.yml')],
    provider: 'eidolon-live', model: 'script', approvalRequests: true, initializeTimeoutMs: 60_000,
    env: {
      PATH: process.env.PATH, HOME: home, TZ: 'UTC', DSH_AGENTS_HOME: join(home, '.agents'),
      DSH_TELEMETRY_DISABLED: '1', EIDOLON_CALLS: calls, DSH_SNAPSHOT_FILE: fixture,
      ...recording ? { EIDOLON_LIVE_STEP: step } : {},
    },
  }
  return { options, step, calls, cwd }
}

/**
 * @param transcript - one recorded tool call per user turn with ordinary user messages.
 * @returns the input script shared by the recorder and replay client.
 */
export function recordedTurns(transcript) {
  const events = transcript.trim().split('\n').map(JSON.parse)
  const prompts = events.filter(row => row.type === 'user/message' && row.data.source.kind === 'user')
  const tools = events.filter(row => row.type === 'tool/call')
  assert.equal(tools.length, prompts.length)
  return prompts.map(({ data }, index) => {
    const { callId: id, name: tool, arguments: args } = tools[index].data
    assert.equal(data.content.length, 1)
    assert.equal(data.content[0].type, 'text')
    return { id, tool, args: JSON.parse(args), prompt: data.content[0].text }
  })
}
