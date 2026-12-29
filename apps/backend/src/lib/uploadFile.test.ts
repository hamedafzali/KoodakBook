import { test } from 'node:test'
import assert from 'node:assert/strict'
import { uploadExtension } from './uploadFile'

test('allowed formats keep their extension', () => {
  assert.equal(uploadExtension('images', 'Cover.PNG', 'image/png'), '.png')
  assert.equal(uploadExtension('audio', 'recording.wav', 'audio/wav'), '.wav')
  assert.equal(uploadExtension('audio', 'a.m4a', 'audio/x-m4a'), '.m4a')
  assert.equal(uploadExtension('pdfs', 'book.pdf', 'application/pdf'), '.pdf')
})

test('a recording without an extension goes by its type', () => {
  assert.equal(uploadExtension('audio', 'audio', 'audio/webm;codecs=opus'), '.webm')
  assert.equal(uploadExtension('audio', 'audio', 'text/html'), null)
})

test('anything a browser would run is refused, whatever it claims to be', () => {
  for (const name of ['x.html', 'x.svg', 'x.png.html', 'x.js', 'x.png.', 'x.xhtml']) {
    assert.equal(uploadExtension('images', name, 'image/png'), null, name)
  }
  assert.equal(uploadExtension('images', 'song.mp3', 'audio/mpeg'), null)
  for (const type of ['other', 'constructor', '../audio']) assert.equal(uploadExtension(type, 'a.png', 'image/png'), null)
})
