/** One scripted SDK tool result per turn. No live provider or job execution is configured here. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

/**
 * @param session - fresh or resumed isolated SDK Session.
 * @param step - private input path for the scripted adapter.
 * @returns a sender that checks the requested call and an optional expected failure.
 */
export function reportTurns(session, step) {
  return async (id, tool, args, failure) => {
    writeFileSync(step, JSON.stringify({ id, tool, args }))
    const { events, finalResponse } = await session.run(id)
    assert.equal(finalResponse, 'OK')
    const results = events.filter(row => row.type === 'tool/result').map(row => row.data)
    assert.deepEqual(results.map(row => row.message.source.callId), [id])
    const { message, error } = results[0]
    const text = message.content[0].text
    assert.equal(message.isError, !!failure, text)
    if (!failure) return JSON.parse(text)
    if (failure instanceof RegExp) assert.match(text, failure)
    else assert.equal(error?.code, failure)
  }
}
