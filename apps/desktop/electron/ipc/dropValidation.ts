import type { TikTokFailureReason, TikTokStatus } from '../../shared/types'

export const requireDropId = (value: unknown) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(value)) {
    throw new Error('Identifiant de drop invalide.')
  }
  return value
}

const isTime = (time: unknown): time is number =>
  typeof time === 'number' && Number.isFinite(time) && time >= 0 && time <= 86_400

const failureReasons = new Set<TikTokFailureReason>([
  'player-error', 'iframe-error', 'relay-unavailable',
  'startup-timeout', 'stall-timeout', 'slide-timeout',
])

export const requireTikTokStatus = (value: unknown): TikTokStatus => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('État du lecteur TikTok invalide.')
  }

  const status = value as Partial<TikTokStatus> & Pick<TikTokStatus, 'phase'>
  const dropId = requireDropId(status.dropId)
  const keys = Object.keys(status)
  if (status.phase === 'failure') {
    // No raw player messages, URLs or browser details may cross this boundary.
    const { phase, reason, errorCode, attempt, retrying } = status
    if (
      !reason || !failureReasons.has(reason) ||
      (attempt !== 1 && attempt !== 2) ||
      typeof retrying !== 'boolean' || (retrying && attempt !== 1) ||
      ('errorCode' in status && (
        reason !== 'player-error' || typeof errorCode !== 'number' ||
        !Number.isInteger(errorCode) || errorCode < 0 || errorCode > 65_535
      )) ||
      !keys.every((key) => ['dropId', 'phase', 'reason', 'errorCode', 'attempt', 'retrying'].includes(key))
    ) {
      throw new Error('Diagnostic TikTok invalide.')
    }

    return { dropId, phase, reason, attempt, retrying, ...(errorCode !== undefined && { errorCode }) }
  }

  const { phase, currentTime, duration } = status
  if (
    (phase !== 'ready' && phase !== 'playing' && phase !== 'progress') ||
    ((phase === 'progress' || currentTime !== undefined) && !isTime(currentTime)) ||
    (duration !== undefined && (!isTime(duration) || duration === 0)) ||
    !keys.every((key) => ['dropId', 'phase', 'currentTime', 'duration'].includes(key))
  ) {
    throw new Error('État du lecteur TikTok invalide.')
  }

  return { dropId, phase, currentTime, duration }
}
