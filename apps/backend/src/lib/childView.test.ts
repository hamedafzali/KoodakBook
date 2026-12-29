import { test } from 'node:test'
import assert from 'node:assert/strict'
import { childView } from './childView'

const row = { id: '1', name: 'سارا', level: 2, username: 'sara', picture_password: ['a'], friend_code: 'KB-X', picture_failed_attempts: 1, picture_locked_until: null }

test('a kid-login session gets the profile without login or friend fields', () => {
  assert.deepEqual(childView(row, 'child'), { id: '1', name: 'سارا', level: 2 })
})
test('a parent gets the whole row', () => { assert.deepEqual(childView(row, 'parent'), row) })
