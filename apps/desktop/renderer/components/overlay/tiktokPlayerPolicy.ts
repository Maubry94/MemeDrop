// Native slides advance about every 4 s. TikTok keeps the last image on screen
// without reporting the slide count, and the audio can continue independently.
export const TIKTOK_LAST_SLIDE_TIMEOUT_MS = 6_000

export const getTikTokEmbedUrl = (origin: string | null, id?: string | null) =>
  origin && id && /^\d{10,30}$/.test(id) ? `${origin}/player/tiktok/#${id}` : ''

export const isTikTokPhotoPost = (url: string, id?: string | null) => {
  if (!id || !URL.canParse(url)) return false
  return /^\/@[^/]+\/photo\/(\d+)\/?$/.exec(new URL(url).pathname)?.[1] === id
}

export const isTikTokRateLimit = (code: number | null) => code === 2005 || code === 429
export const canRetryTikTokError = (code: number | null) =>
  code !== 1001 && !isTikTokRateLimit(code)

export const TIKTOK_START_COMMANDS = ['mute', 'play'] as const
export const TIKTOK_VOLUME_RETRY_DELAYS_MS = [100, 250, 500, 1_000, 2_000] as const

export type TikTokPlaybackStateAction = 'ended' | 'ignore' | 'started'
export type TikTokImageProgressAction = 'ended' | 'ignored' | 'progressed'

export const shouldRequestTikTokPlayback = (playbackStarted: boolean) =>
  !playbackStarted

export const getTikTokVolumeRetryDelay = (attempt: number) => {
  const normalizedAttempt = Number.isSafeInteger(attempt) && attempt >= 0 ? attempt : 0
  return TIKTOK_VOLUME_RETRY_DELAYS_MS[
    Math.min(normalizedAttempt, TIKTOK_VOLUME_RETRY_DELAYS_MS.length - 1)
  ]
}

export const getTikTokPlaybackStateAction = (
  state: unknown,
  playbackStarted: boolean,
): TikTokPlaybackStateAction => {
  if (state === 1) {
    return 'started'
  }

  if (state === 0 && playbackStarted) {
    return 'ended'
  }

  return 'ignore'
}

export const getTikTokImageProgressAction = ({
  currentIndex,
  playbackStarted,
  previousIndex,
}: {
  currentIndex: number
  playbackStarted: boolean
  previousIndex: number | null
}): TikTokImageProgressAction => {
  if (
    !Number.isSafeInteger(currentIndex) ||
    currentIndex < 0 ||
    (previousIndex !== null && (!Number.isSafeInteger(previousIndex) || previousIndex < 0))
  ) {
    return 'ignored'
  }

  if (currentIndex === previousIndex) {
    return 'ignored'
  }

  if (playbackStarted && previousIndex !== null && currentIndex < previousIndex) {
    return 'ended'
  }

  return 'progressed'
}
