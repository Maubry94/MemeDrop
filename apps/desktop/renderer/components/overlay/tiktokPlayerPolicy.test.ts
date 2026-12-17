import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canRetryTikTokError,
  getTikTokEmbedUrl,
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
