import assert from 'node:assert/strict'
import test from 'node:test'
import { createTikTokRelay, getDesktopOrigin, getTikTokPlayerUrl } from './tiktokRelay.ts'

const parentOrigin = 'http://localhost:49302'
const playerOrigin = 'https://www.tiktok.com'

test('only canonical renderer referrers select a desktop target', () => {
  for (const origin of [parentOrigin, 'http://127.0.0.1:5173', 'http://[::1]:5173']) {
    assert.equal(getDesktopOrigin(`${origin}/`), origin)
  }
  for (const referrer of [
    '', 'null', 'https://localhost:49302/', 'http://localhost/', 'http://localhost:0/',
    'http://localhost:65536/', 'http://localhost.example:5173/', 'http://user@localhost:5173/',
    'http://127.0.0.1:49302/', 'http://[::1]:49302/', 'http://localhost:5173/?token=extra',
  ]) {
    assert.equal(getDesktopOrigin(referrer), null, referrer)
  }
})

test('the fragment contains nothing but a 10–30 digit post ID, with fixed embed options', () => {
  for (const id of ['0123456789', '9'.repeat(30)]) {
    assert.equal(getTikTokPlayerUrl(`#${id}`),
      `${playerOrigin}/player/v1/${id}?autoplay=1&closed_caption=0&controls=0&description=0&loop=0&music_info=0&native_context_menu=0&rel=0`)
  }
  for (const hash of [
    '', '#', '1234567890', '#123456789', `#${'1'.repeat(31)}`, '#1234567890?loop=1',
    '#1234567890/other', '#1234567890%0a', '#https://example.com/1234567890',
  ]) {
    assert.equal(getTikTokPlayerUrl(hash), null, hash)
  }
})

const message = (type: string, value?: unknown) =>
  ({ 'x-tiktok-player': true, type, ...(value === undefined ? {} : { value }) })

function setupRelay() {
  const sent: unknown[] = []
  function endpoint(name: string) {
    return {
      postMessage(data: unknown, origin: string) { sent.push({ name, data, origin }) },
    } as Window
  }
  const desktop = endpoint('desktop')
  const player = endpoint('player')
  const relay = createTikTokRelay(parentOrigin, desktop, player)
  function send(source: Window | null, origin: string, data: unknown) {
    relay({ source, origin, data } as MessageEvent)
  }
  return { sent, desktop, player, send }
}

test('a different window, origin or message direction cannot drive the relay', () => {
  const { desktop, player, send, sent } = setupRelay()
  const play = message('play')
  const ready = message('onPlayerReady')
  send(desktop, 'http://localhost:49303', play)
  send(player, 'https://www.tiktok.com.example', ready)
  send(null, parentOrigin, play)
  send({} as Window, playerOrigin, ready)
  send(player, parentOrigin, play)
  send(desktop, playerOrigin, ready)
  send(desktop, parentOrigin, ready)
  send(player, playerOrigin, play)
  assert.deepEqual(sent, [])
})

test('only supported commands reach the TikTok window, without custom fields', () => {
  const { desktop, send, sent } = setupRelay()
  const commands = [
    message('play'), message('mute'), message('pause'), message('unMute'), message('navigateTo', 0),
  ]
  for (const command of commands) send(desktop, parentOrigin, { ...command, extra: true })
  for (const invalid of [
    null, { type: 'play' }, { ...message('play'), 'x-tiktok-player': 1 },
    message('seekTo', 2), message('play', 'other'), message('navigateTo', '2'),
    message('navigateTo', -1), message('navigateTo', 0.1), message('navigateTo', 1000),
  ]) {
    send(desktop, parentOrigin, invalid)
  }
  assert.deepEqual(sent, commands.map(data => ({ name: 'player', data, origin: playerOrigin })))
})

test('player events preserve only bounded playback data and target the exact parent', () => {
  const { player, send, sent } = setupRelay()
  const events = [
    message('onPlayerReady'), message('onPlayerError', 1001), message('onPlayerError', { code: 2001 }),
    message('onStateChange', -1), message('onStateChange', 1), message('onImageChange', 0),
    message('onImageChange', { currentImage: 4 }), message('onVolumeChange', 0.25), message('onMute', false),
  ]
  for (const event of events) send(player, playerOrigin, { ...event, extra: true })
  const progress = { currentTime: 0.1, duration: 10 }
  send(player, playerOrigin, message('onCurrentTime', { ...progress, url: 'untrusted' }))
  events.push(message('onCurrentTime', progress))
  for (const invalid of [
    { type: 'onPlayerReady' }, message('unknown'), message('onMute', 'false'),
    message('onVolumeChange', -1), message('onPlayerError', { code: '1001' }),
    message('onStateChange', 4), message('onStateChange', NaN),
    message('onCurrentTime', { ...progress, duration: Infinity }),
    message('onCurrentTime', { ...progress, currentTime: -1 }),
    message('onImageChange', { currentImageIndex: 2.5 }), message('onImageChange', 1e6),
  ]) {
    send(player, playerOrigin, invalid)
  }
  assert.deepEqual(sent, events.map(data => ({ name: 'desktop', data, origin: parentOrigin })))
})
