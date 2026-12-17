export type YouTubeClip = {
  id: string
  token: string
  videoId: string
  startTimeMs: number
  endTimeMs: number
}

export type Drop = {
  id: string
  url: string
  contentType: string | null
  fileName: string | null
  youtubeVideoId?: string | null
  youtubeClip?: YouTubeClip | null
  tiktokVideoId?: string | null
  tiktokSync?: boolean
  /** Local desktop snapshot only, once the matching start signal has arrived. */
  tiktokStarted?: boolean
  caption: string | null
  authorId: string | null
  ownerId?: string | null
  isAnonymous?: boolean
  targetUserId?: string | null
  targetUserName?: string | null
  author: string | null
  authorAvatarUrl: string | null
  createdAt: string
}

export type DiscordUser = {
  id: string
  username: string
  avatarUrl: string | null
}

export type ConnectedUser = {
  id: string
  name: string
  avatarUrl: string | null
  connections: number
  dropsEnabled: boolean
  appVersion: string | null
  appVersions: string[]
  latestAppVersion: string
  updateAvailable: boolean
}

export type DropCompletionReason = 'ended' | 'skipped' | 'error' | 'timeout'

export type TikTokPlaybackStatus = {
  dropId: string
  phase: 'ready' | 'playing' | 'progress'
  currentTime?: number
  duration?: number
}

export type TikTokFailureReason =
  | 'player-error'
  | 'iframe-error'
  | 'relay-unavailable'
  | 'startup-timeout'
  | 'stall-timeout'
  | 'slide-timeout'

// Telemetry only: never replace a drop-completed acknowledgement with this.
export type TikTokFailureStatus = {
  dropId: string
  phase: 'failure'
  reason: TikTokFailureReason
  errorCode?: number
  attempt: 1 | 2
  retrying: boolean
}

export type TikTokStatus = TikTokPlaybackStatus | TikTokFailureStatus

export type MemeDropClientMessage =
  | ({ type: 'tiktok-status' } & TikTokStatus)
  | {
      type: 'drop-completed'
      dropId: string
      reason?: DropCompletionReason
    }
  | {
      type: 'drop-stop'
      dropId: string
    }
  | {
      type: 'client-state'
      dropsEnabled: boolean
    }

export type MemeDropServerMessage =
  | {
      type: 'tiktok-start'
      dropId: string
    }
  | {
      type: 'active-drop' | 'drop'
      drop: Drop
    }
  | {
      type: 'hello'
      capabilities?: {
        dropCompletionReason?: boolean
      }
    }
  | {
      type: 'clear-drop'
    }
  | {
      type: 'connected-users'
      users: ConnectedUser[]
      latestAppVersion?: string
    }
