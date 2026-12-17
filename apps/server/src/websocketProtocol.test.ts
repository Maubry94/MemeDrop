import assert from 'node:assert/strict'
import test from 'node:test'
import { parseClientMessage } from './websocketProtocol.js'

test('WebSocket messages use an exact schema', () => {
  assert.deepEqual(parseClientMessage('{"type":"drop-completed","dropId":"youtube-123_abc"}'), {
    type: 'drop-completed',
    dropId: 'youtube-123_abc',
  })
  assert.deepEqual(parseClientMessage('{"type":"client-state","dropsEnabled":false}'), {
    type: 'client-state',
    dropsEnabled: false,
  })
  assert.equal(parseClientMessage('{"type":"client-state"}'), null)
  assert.equal(parseClientMessage('{"type":"drop-stop","dropId":"ok","extra":true}'), null)
  assert.equal(parseClientMessage('{"type":"drop-stop","dropId":"../secret"}'), null)
  assert.equal(parseClientMessage('[]'), null)
})

test('completion reasons are optional for older apps and strictly validated', () => {
  for (const reason of ['ended', 'skipped', 'error', 'timeout']) {
    const message = { type: 'drop-completed', dropId: 'video-1', reason }
    assert.deepEqual(parseClientMessage(JSON.stringify(message)), message)
  }

  for (const reason of [null, true, 1, {}, [], 'unknown', '']) {
    assert.equal(parseClientMessage(JSON.stringify({
      type: 'drop-completed', dropId: 'video-1', reason,
    })), null)
  }
  assert.equal(parseClientMessage(JSON.stringify({
    type: 'drop-completed', dropId: 'video-1', reason: 'ended', extra: true,
  })), null)
  assert.equal(parseClientMessage(JSON.stringify({
    type: 'drop-stop', dropId: 'video-1', reason: 'ended',
  })), null)
})

test('TikTok playback updates have a bounded, exact schema', () => {
  const ready = { type: 'tiktok-status', dropId: 'tiktok-123', phase: 'ready' }
  const progress = { ...ready, phase: 'progress', currentTime: 0.125 }
  for (const message of [ready, { ...ready, phase: 'playing' }, progress, { ...progress, duration: 10 }]) {
    assert.deepEqual(parseClientMessage(JSON.stringify(message)), message)
  }
  for (const invalid of [
    { ...ready, phase: 'progress' }, { ...ready, phase: 'ended' }, { ...ready, extra: true },
    { ...ready, dropId: '../test' }, { ...progress, currentTime: '1' }, { ...progress, duration: 0 },
    { ...progress, duration: null }, { ...progress, currentTime: -1 }, { ...progress, duration: 86401 },
  ]) {
    assert.equal(parseClientMessage(JSON.stringify(invalid)), null)
  }
})

test('TikTok failures accept only known reasons, attempts and optional player codes', () => {
  const failure = {
    type: 'tiktok-status', dropId: 'tt', phase: 'failure',
    reason: 'player-error', attempt: 1, retrying: false,
  }
  for (const reason of [
    'player-error', 'iframe-error', 'relay-unavailable', 'startup-timeout', 'stall-timeout', 'slide-timeout',
  ]) {
    const message = { ...failure, reason }
    assert.deepEqual(parseClientMessage(JSON.stringify(message)), message)
  }
  for (const errorCode of [0, 1001, 2001, 3001, 3002, 2005, 429, 65535]) {
    const message = { ...failure, retrying: true, errorCode }
    assert.deepEqual(parseClientMessage(JSON.stringify(message)), message)
  }
  for (const invalid of [
    { reason: 'unknown' }, { attempt: 2, retrying: true }, { retrying: 1 },
    { attempt: 0 }, { attempt: '1' }, { attempt: 3 }, { dropId: 'bad id' },
    { reason: 'iframe-error', errorCode: 429 }, { currentTime: 1 }, { url: 'secret' },
    ...[null, -1, 65536, 1.5, '2001'].map((errorCode) => ({ errorCode })),
  ]) {
    assert.equal(parseClientMessage(JSON.stringify({ ...failure, ...invalid })), null)
  }
})
