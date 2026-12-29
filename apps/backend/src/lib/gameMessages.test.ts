import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseGameState, parseId, parseReaction, REACTIONS } from './gameMessages'

const good = { positions: [3, 30], current: 1, die: 4, winner: null }

test('missing or non-object payloads are refused, not thrown on', () => {
  for (const payload of [undefined, null, 'x', 7, [], {}]) {
    assert.equal(parseId(payload, 'roomId'), null)
    assert.equal(parseGameState(payload), null)
    assert.equal(parseReaction(payload), null)
  }
})

test('ids must be short strings', () => {
  assert.equal(parseId({ roomId: 'abc' }, 'roomId'), 'abc')
  for (const roomId of ['', 'x'.repeat(65), 5, {}, ['a']]) assert.equal(parseId({ roomId }, 'roomId'), null)
})

test('a real turn passes and anything extra is stripped', () => {
  assert.deepEqual(parseGameState({ state: { ...good, note: 'free text' } }), good)
  assert.deepEqual(parseGameState({ state: { ...good, winner: 1 } }), { ...good, winner: 1 })
  assert.deepEqual(parseGameState({ state: { ...good, die: null } }), { ...good, die: null })
})

test('malformed turns are refused', () => {
  const bad = [
    { positions: ['hi', 2] }, { positions: [1] }, { positions: 'ab' }, { positions: [-1, 2] },
    { positions: [1.5, 2] }, { current: 2 }, { current: '0' }, { die: 7 }, { die: 'x' }, { winner: 5 }, { winner: 'me' },
  ]
  for (const b of bad) assert.equal(parseGameState({ state: { ...good, ...b } }), null, JSON.stringify(b))
})

test('only the canned reactions travel', () => {
  for (const emoji of REACTIONS) assert.equal(parseReaction({ emoji }), emoji)
  for (const emoji of ['bad', '🖕', '', null, 3]) assert.equal(parseReaction({ emoji }), null)
})
