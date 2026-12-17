import type { TikTokStatus } from '@memedrop/protocol'

const PREPARATION_LIMIT_MS = 7_000
const IDLE_TIMEOUT_MS = 30_000
const FIRST_FRAME_GRACE_MS = 5_000
// Covers the ~4s interval between native slides and short video buffering.
const PROGRESS_GRACE_MS = 6_000
const MAX_CATCH_UP_MS = 12_000

type Player = {
  index: number
  reportedFailures: Set<number>
  ready: boolean
  playingAt?: number
  lastAdvanceAt?: number
  currentTime: number
  duration?: number
  idleTimer?: NodeJS.Timeout
}

export type TikTokSyncOptions<T> = {
  supportedBy: (target: T) => boolean
  sendStart: (target: T, dropId: string) => void
}

export const createTikTokSync = <T>(
  dropId: string,
  targets: T[],
  options: TikTokSyncOptions<T>,
  start: () => void,
  expire: (target: T) => void,
  logger: Pick<Console, 'log'>,
) => {
  const players = new Map<T, Player>()
  for (const target of targets) {
    if (options.supportedBy(target)) {
      players.set(target, {
        index: players.size + 1,
        reportedFailures: new Set(),
        ready: false,
        currentTime: 0,
      })
    }
  }
  if (!players.size) return null

  const preparingAt = Date.now()
  let startedAt: number | undefined
  let firstPlayingAt: number | undefined
  let lastPlayingAt: number | undefined
  let playingCount = 0

  const watchPlayer = (target: T, player: Player) => {
    clearTimeout(player.idleTimer)
    player.idleTimer = setTimeout(() => expire(target), IDLE_TIMEOUT_MS)
    player.idleTimer.unref()
  }

  const release = () => {
    if (startedAt !== undefined) return
    clearTimeout(prepareTimer)
    startedAt = Date.now()
    const ready = [...players.values()].filter((player) => player.ready).length
    logger.log(
      `TikTok ${dropId} : départ après ${startedAt - preparingAt} ms (${ready}/${players.size} prêts).`,
    )
    for (const [target, player] of players) watchPlayer(target, player)
    start()
  }
  const prepareTimer = setTimeout(release, PREPARATION_LIMIT_MS)
  prepareTimer.unref()

  const startIfReady = () => {
    if (startedAt === undefined && [...players.values()].every((player) => player.ready)) release()
  }

  const report = (target: T, status: TikTokStatus) => {
    const player = players.get(target)
    if (!player) return
    if (status.phase === 'failure') {
      // This is diagnostic only. The normal completion or watchdog, never a
      // diagnostic, releases the viewer's reservation.
      if (player.reportedFailures.has(status.attempt)) return
      player.reportedFailures.add(status.attempt)
      const code = status.errorCode === undefined ? '' : ` (code ${status.errorCode})`
      logger.log(
        `[tiktok-diag] Drop ${dropId}, lecteur n°${player.index}, +${Date.now() - preparingAt} ms :`
        + ` ${status.reason}${code}, tentative ${status.attempt}, ${status.retrying ? 'nouvel essai' : 'échec définitif'}.`,
      )
      return
    }
    if (status.phase === 'ready') {
      player.ready = true
      return
    }
    if (startedAt === undefined) return

    const now = Date.now()
    const firstFrame = player.playingAt === undefined
    if (firstFrame) {
      player.playingAt = now
      firstPlayingAt ??= now
      lastPlayingAt = now
      playingCount++
    }
    if (status.currentTime !== undefined && status.currentTime > player.currentTime) {
      player.currentTime = status.currentTime
      player.lastAdvanceAt = now
      watchPlayer(target, player)
    } else if (firstFrame) {
      watchPlayer(target, player)
    }
    player.duration ??= status.duration
  }

  const credibleEnd = (target: T) => {
    const player = players.get(target)
    // Legacy players cannot report progress. Don't let their end signal
    // truncate a group that is still receiving playback telemetry.
    if (!player) return !players.size
    if (player.playingAt === undefined || player.currentTime <= 0) return false
    const elapsed = (Date.now() - player.playingAt) / 1000
    // Reports are throttled to ~1 Hz. A spurious jump directly to the
    // duration must not convince us that a long video ended immediately.
    if (elapsed < 0.5) return false
    return player.duration === undefined || (
      elapsed + 1.5 >= player.duration && player.currentTime + 1.5 >= player.duration
    )
  }

  const remainingGrace = (endedAt: number) => {
    if (startedAt === undefined || !players.size) return 0
    let deadline = startedAt + FIRST_FRAME_GRACE_MS
    for (const player of players.values()) {
      const activeAt = player.lastAdvanceAt ?? player.playingAt
      if (activeAt !== undefined) deadline = Math.max(deadline, activeAt + PROGRESS_GRACE_MS)
    }
    return Math.max(0, Math.min(deadline, endedAt + MAX_CATCH_UP_MS) - Date.now())
  }

  const remove = (target: T) => {
    clearTimeout(players.get(target)?.idleTimer)
    players.delete(target)
  }

  const dispose = () => {
    clearTimeout(prepareTimer)
    for (const player of players.values()) clearTimeout(player.idleTimer)
    if (startedAt !== undefined && firstPlayingAt !== undefined && lastPlayingAt !== undefined) {
      logger.log(
        `TikTok ${dropId} : ${playingCount} lectures, première après ${firstPlayingAt - startedAt} ms,`
        + ` écart de départ observé ${lastPlayingAt - firstPlayingAt} ms.`,
      )
    }
  }

  return {
    preparing: () => startedAt === undefined,
    supports: (target: T) => players.has(target),
    sendStart: (target: T) => options.sendStart(target, dropId),
    startIfReady,
    report,
    credibleEnd,
    remainingGrace,
    remove,
    dispose,
  }
}
