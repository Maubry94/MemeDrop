import type { DropCompletionReason, MemeDropClientMessage } from '@memedrop/protocol'

const DROP_ID_PATTERN = /^[A-Za-z0-9_-]{1,512}$/

const isPlaybackTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 86_400

const isCompletionReason = (value: unknown): value is DropCompletionReason =>
  value === 'ended' || value === 'skipped' || value === 'error' || value === 'timeout'

const hasExactKeys = (value: Record<string, unknown>, expectedKeys: string[]) => {
  const keys = Object.keys(value).sort()
  return keys.length === expectedKeys.length && keys.every((key, index) => key === expectedKeys[index])
}

export const parseClientMessage = (text: string): MemeDropClientMessage | null => {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }

  const message = parsed as Record<string, unknown>
  if (message.type === 'tiktok-status') {
    const { dropId, phase, currentTime, duration } = message
    if (typeof dropId !== 'string' || !DROP_ID_PATTERN.test(dropId)) return null

    if (phase === 'failure') {
      const { reason, attempt, errorCode, retrying } = message
      if (
        (reason !== 'player-error' && reason !== 'iframe-error' && reason !== 'relay-unavailable' &&
          reason !== 'startup-timeout' && reason !== 'stall-timeout' && reason !== 'slide-timeout') ||
        (attempt !== 1 && attempt !== 2) ||
        typeof retrying !== 'boolean' || (retrying && attempt !== 1) ||
        (errorCode !== undefined && (
          reason !== 'player-error' || typeof errorCode !== 'number' ||
          !Number.isInteger(errorCode) || errorCode < 0 || errorCode > 65_535
        )) ||
        !hasExactKeys(message, errorCode === undefined
          ? ['attempt', 'dropId', 'phase', 'reason', 'retrying', 'type']
          : ['attempt', 'dropId', 'errorCode', 'phase', 'reason', 'retrying', 'type'])
      ) {
        return null
      }
      return {
        type: 'tiktok-status', dropId, phase, reason, attempt, retrying,
        ...(errorCode !== undefined && { errorCode }),
      }
    }

    if (
      (phase !== 'ready' && phase !== 'playing' && phase !== 'progress') ||
      ((phase === 'progress' || currentTime !== undefined) && !isPlaybackTime(currentTime)) ||
      (duration !== undefined && (!isPlaybackTime(duration) || duration === 0)) ||
      !Object.keys(message).every((key) => ['type', 'dropId', 'phase', 'currentTime', 'duration'].includes(key))
    ) {
      return null
    }

    return {
      type: 'tiktok-status',
      dropId,
      phase,
      ...(isPlaybackTime(currentTime) && { currentTime }),
      ...(isPlaybackTime(duration) && { duration }),
    }
  }

  if (message.type === 'drop-completed' || message.type === 'drop-stop') {
    const hasReason = message.type === 'drop-completed' && 'reason' in message
    if (
      !hasExactKeys(message, hasReason ? ['dropId', 'reason', 'type'] : ['dropId', 'type']) ||
      typeof message.dropId !== 'string' ||
      !DROP_ID_PATTERN.test(message.dropId) ||
      (hasReason && !isCompletionReason(message.reason))
    ) {
      return null
    }

    if (message.type === 'drop-completed' && isCompletionReason(message.reason)) {
      return { type: 'drop-completed', dropId: message.dropId, reason: message.reason }
    }

    return {
      type: message.type,
      dropId: message.dropId,
    }
  }

  if (
    message.type === 'client-state' &&
    hasExactKeys(message, ['dropsEnabled', 'type']) &&
    typeof message.dropsEnabled === 'boolean'
  ) {
    return {
      type: 'client-state',
      dropsEnabled: message.dropsEnabled,
    }
  }

  return null
}
