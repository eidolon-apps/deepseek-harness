/** Offline SDK turns for local preparation and read-only review. No site commands are authorized. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'

function tool({ id, name, args }) {
  const input = JSON.stringify(args)
  return { kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: input },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: input } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ] }
}

/**
 * @param options - isolated SDK profile from profileFor.
 * @param sessionId - conversation to create or reopen.
 * @param turn - user text, scripted assistant calls and optional final answer, defaulting to OK.
 * @returns the real tool responses in request order.
 */
export async function localTurn(options, sessionId, { resume, prompt, steps, answer = 'OK' }) {
  const script = join(options.dshHome, 'prepare.json')
  writeFileSync(script, JSON.stringify([...steps.map(tool), { kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: answer },
    { type: 'block-end', index: 0, block: { type: 'text', text: answer } },
    { type: 'finish', reason: { kind: 'stop' } },
  ] }]))
  const env = { ...options.env, DSH_SNAPSHOT_OVERRIDE: script }
  delete env.EIDOLON_LIVE_STEP
  await using harness = new DeepSeekHarness({ ...options, env })
  harness.client.start()
  harness.client.onRequest(async () => assert.fail('Local preparation requested approval'))
  const session = resume ? await harness.resumeSession(sessionId) : harness.session(sessionId)
  const { events, finalResponse } = await session.run(prompt)
  assert.equal(finalResponse, answer)
  const results = events.filter(row => row.type === 'tool/result').map(row => row.data.message)
  assert.deepEqual(results.map(row => row.source.callId), steps.map(row => row.id))
  for (const result of results) assert.equal(result.isError, false, result.content[0].text)
  return results.map(row => row.content[0].text)
}
