import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canRetryTikTokError,
  createTikTokReporter,
  isCredibleTikTokEnd,
  getTikTokEmbedUrl,
  getTikTokFailureMessage,
  getTikTokPlayerErrorCode,
  isTikTokPhotoPost,
  isTikTokRateLimit,
  getTikTokImageProgressAction,
  getTikTokPlaybackStateAction,
  getTikTokVolumeRetryDelay,
  shouldRequestTikTokPlayback,
  TIKTOK_START_COMMANDS,
} from './tiktokPlayerPolicy.ts'

test('starts TikTok muted without waiting for the ready message', () => {
  assert.deepEqual(TIKTOK_START_COMMANDS, ['mute', 'play'])
  assert.equal(shouldRequestTikTokPlayback(false), true)
  assert.equal(shouldRequestTikTokPlayback(true), false)
})

test('ignores an initial ended state before TikTok has started', () => {
  assert.equal(getTikTokPlaybackStateAction(0, false), 'ignore')
})

test('a terminal sample or a brief playing/ended burst cannot finish a fresh drop', () => {
  assert.equal(isCredibleTikTokEnd(null, 14.625, 0), false)
  assert.equal(isCredibleTikTokEnd(0, null, 40), false)
  assert.equal(isCredibleTikTokEnd(0.3, 14.625, 20_000), false)
  assert.equal(isCredibleTikTokEnd(14.5, 14.625, 30), false)
  assert.equal(isCredibleTikTokEnd(14.3, 14.625, 14_400), true)
  assert.equal(isCredibleTikTokEnd(0.45, 0.8, 730), true)
})

test('reports readiness and playback once, then only advancing samples at most once a second', () => {
  const messages: unknown[] = []
  const reporter = createTikTokReporter(status => messages.push(status))
  reporter.ready()
  reporter.ready()
  reporter.progress(200, 1)
  assert.equal(reporter.elapsed(2500), 0)
  reporter.playing(3000)
  reporter.playing(3100)
  reporter.progress(3200, 0.2, 14.625)
  reporter.progress(3500, 0.5, 14.625)
  reporter.progress(5000, 0.2, 14.625)
  reporter.progress(5500, 0.1, 14.625)
  reporter.progress(6000, 1.5, 14.625)
  assert.equal(reporter.elapsed(6500), 3500)
  assert.deepEqual(messages, [
    { phase: 'ready' }, { phase: 'playing' },
    { phase: 'progress', currentTime: 0.2, duration: 14.625 },
    { phase: 'progress', currentTime: 1.5, duration: 14.625 },
  ])
})

test('a late photo player reports transitions without a music duration or stale ready', () => {
  const messages: unknown[] = []
  const reporter = createTikTokReporter(status => messages.push(status))
  reporter.playing(8000)
  reporter.ready()
  reporter.progress(12000, reporter.elapsed(12000) / 1000)
  assert.deepEqual(messages, [
    { phase: 'playing' }, { phase: 'progress', currentTime: 4 },
  ])
})

test('recognizes playback start and a genuine end', () => {
  assert.equal(getTikTokPlaybackStateAction(1, false), 'started')
  assert.equal(getTikTokPlaybackStateAction(0, true), 'ended')
})

test('backs off TikTok volume retries without ever giving up during playback', () => {
  assert.equal(getTikTokVolumeRetryDelay(0), 100)
  assert.equal(getTikTokVolumeRetryDelay(2), 500)
  assert.equal(getTikTokVolumeRetryDelay(10), 2_000)
  assert.equal(getTikTokVolumeRetryDelay(-1), 100)
})

test('embeds only a post ID via the configured MemeDrop server', () => {
  const origin = 'https://drops.example'
  const id = '7715522693075832072'
  assert.equal(getTikTokEmbedUrl(origin, id), origin + '/player/tiktok/#' + id)
  assert.equal(getTikTokEmbedUrl(null, id), '')
  assert.equal(getTikTokEmbedUrl(origin, id + '/other'), '')
  assert.equal(getTikTokEmbedUrl(origin, undefined), '')
})

test('recognizes photo posts before the music or the first transition', () => {
  const id = '7466527368044088619'
  const url = 'https://www.tiktok.com/@natgeo/photo/' + id
  assert.equal(isTikTokPhotoPost(url + '/?lang=fr', id), true)
  assert.equal(isTikTokPhotoPost(url, id + '1'), false)
  assert.equal(isTikTokPhotoPost(url.replace('photo', 'video') + '?next=' + url, id), false)
  assert.equal(isTikTokPhotoPost('invalid', id), false)
})

test('never retries a rate limit or unavailable post, but retries transient failures', () => {
  for (const code of [2005, 429]) {
    assert.equal(isTikTokRateLimit(code), true)
    assert.equal(canRetryTikTokError(code), false)
  }
  assert.equal(canRetryTikTokError(1001), false)
  assert.equal(canRetryTikTokError(null), true)
})

test('only bounded numeric TikTok codes are used, not arbitrary event fields', () => {
  assert.equal(getTikTokPlayerErrorCode(1001), 1001)
  assert.equal(getTikTokPlayerErrorCode({ code: 429 }), 429)
  assert.equal(getTikTokPlayerErrorCode({ errorCode: 3001, errorType: 'private' }), 3001)
  for (const value of [null, '2001', -1, 0.1, NaN, Infinity, { code: 65536 }, { errorCode: '429' }]) {
    assert.equal(getTikTokPlayerErrorCode(value), null)
  }
})

test('TikTok notices distinguish loading, player failures, limits and unknown errors', () => {
  const playerError = (code: number | null) => getTikTokFailureMessage('player-error', code)
  assert.match(playerError(1001), /introuvable/)
  assert.match(playerError(2001), /fournir/)
  assert.match(playerError(3001), /lire/)
  assert.match(playerError(3002), /automatique/)
  assert.match(playerError(2005), /limite/)
  assert.equal(playerError(429), playerError(2005))
  assert.equal(playerError(9999), playerError(null))
  assert.doesNotMatch(playerError(null), /limite|indisponible|introuvable/)
  assert.match(getTikTokFailureMessage('startup-timeout', null), /démarrer/)
  assert.match(getTikTokFailureMessage('stall-timeout', null), /bloquée/)
  assert.match(getTikTokFailureMessage('slide-timeout', null), /diaporama/)
  assert.match(getTikTokFailureMessage('iframe-error', null), /charger le lecteur/)
  assert.match(getTikTokFailureMessage('relay-unavailable', null), /serveur MemeDrop/)
})

test('tracks the first image change even if TikTok omitted index zero', () => {
  const change = (currentIndex: number, previousIndex: number | null) =>
    getTikTokImageProgressAction({ currentIndex, previousIndex, playbackStarted: false })
  assert.equal(change(1, null), 'progressed')
  assert.equal(change(0, null), 'progressed')
  assert.equal(change(1, 1), 'ignored')
  assert.equal(change(-1, 1), 'ignored')
  assert.equal(change(1.5, 1), 'ignored')
})

test('finishes a TikTok carousel when it wraps back to an earlier image', () => {
  assert.equal(getTikTokImageProgressAction({
    currentIndex: 2,
    playbackStarted: true,
    previousIndex: 1,
  }), 'progressed')
  assert.equal(getTikTokImageProgressAction({
    currentIndex: 0,
    playbackStarted: true,
    previousIndex: 3,
  }), 'ended')
  assert.equal(getTikTokImageProgressAction({
    currentIndex: 0,
    playbackStarted: false,
    previousIndex: 2,
  }), 'progressed')
})
