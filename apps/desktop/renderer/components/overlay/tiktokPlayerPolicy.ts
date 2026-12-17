import type { TikTokFailureReason, TikTokPlaybackStatus } from '../../../shared/types'

// Native slides advance about every 4 s. TikTok keeps the last image on screen
// without reporting the slide count, and the audio can continue independently.
export const TIKTOK_LAST_SLIDE_TIMEOUT_MS = 6_000

// Some embeds send a terminal timestamp at initialization, or briefly emit
// state 0 after starting. Neither is evidence that the viewer saw the clip.
export const isCredibleTikTokEnd = (
  lastTime: number | null,
  duration: number | null,
  playedMs: number,
) => {
  if (lastTime === null || lastTime <= 0) return false
  if (duration === null) return true
  return lastTime >= duration - 1.5 && playedMs >= (duration - 1.5) * 1000
}

// One reporter per drop, including any retry of the same player. Report
// genuine movement only; repeated samples cannot keep the group waiting.
export const createTikTokReporter = (
  send: (status: Omit<TikTokPlaybackStatus, 'dropId'>) => void,
) => {
  let ready = false
  let startedAt: number | null = null
  let lastReportAt = -Infinity
  let lastPosition = 0

  return {
    ready() {
      if (ready || startedAt !== null) return
      ready = true
      send({ phase: 'ready' })
    },
    playing(now: number) {
      if (startedAt !== null) return
      startedAt = now
      send({ phase: 'playing' })
    },
    progress(now: number, position: number, duration?: number | null) {
      if (startedAt === null || now - lastReportAt < 1000 || position <= lastPosition) return
      lastPosition = position
      lastReportAt = now
      send({ phase: 'progress', currentTime: position, ...(duration ? { duration } : {}) })
    },
    elapsed(now: number) {
      return startedAt === null ? 0 : now - startedAt
    },
  }
}

export const getTikTokEmbedUrl = (origin: string | null, id?: string | null) =>
  origin && id && /^\d{10,30}$/.test(id) ? `${origin}/player/tiktok/#${id}` : ''

export const isTikTokPhotoPost = (url: string, id?: string | null) => {
  if (!id || !URL.canParse(url)) return false
  return /^\/@[^/]+\/photo\/(\d+)\/?$/.exec(new URL(url).pathname)?.[1] === id
}

export const isTikTokRateLimit = (code: number | null) => code === 2005 || code === 429
export const canRetryTikTokError = (code: number | null) =>
  code !== 1001 && !isTikTokRateLimit(code)

export const getTikTokPlayerErrorCode = (value: unknown): number | null => {
  const isCode = (code: unknown): code is number =>
    typeof code === 'number' && Number.isInteger(code) && code >= 0 && code <= 65_535
  if (isCode(value)) return value
  if (!value || typeof value !== 'object') return null
  const { code, errorCode } = value as Record<string, unknown>
  if (isCode(errorCode)) return errorCode
  return isCode(code) ? code : null
}

export const getTikTokFailureMessage = (
  reason: TikTokFailureReason,
  code: number | null,
): string => {
  switch (reason) {
    case 'relay-unavailable':
      return 'Lecteur TikTok non configuré. Vérifie l’adresse du serveur MemeDrop.'
    case 'iframe-error':
      return 'Impossible de charger le lecteur TikTok.'
    case 'startup-timeout':
      return 'Le TikTok a mis trop de temps à démarrer.'
    case 'stall-timeout':
      return 'La lecture du TikTok est restée bloquée.'
    case 'slide-timeout':
      return 'Le diaporama TikTok n’a pas changé d’image.'
    case 'player-error':
      if (isTikTokRateLimit(code)) return 'TikTok limite les lectures. Réessaie plus tard.'
      switch (code) {
        case 1001: return 'Cette publication TikTok est introuvable ou indisponible.'
        case 2001: return 'TikTok n’a pas pu fournir ce contenu. Réessaie plus tard.'
        case 3001: return 'Le lecteur TikTok n’a pas pu lire ce média.'
        case 3002: return 'Le démarrage automatique du TikTok a été bloqué.'
        default: return 'Le lecteur TikTok a rencontré une erreur.'
      }
  }
}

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
