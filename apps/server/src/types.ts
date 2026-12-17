import type http from 'node:http'
import type { ConnectedUser, Drop } from '@memedrop/protocol'
import type { IdentityTokenService } from './security/identityToken.js'

export type DiscordStatus = 'starting' | 'connected' | 'error'

export type MemeDropClient = {
  userId: string
  userName: string
  userAvatarUrl: string
  appVersion: string
  clientInstanceId: string
  tiktokSync: boolean
  ready: boolean
  dropsEnabled: boolean
}

// The count excludes the author's mirror; zero means no eligible recipients.
export type BroadcastDrop = (drop: Drop) => number | 'queue-full'

export type GetConnectedUsers = () => ConnectedUser[]

export type GetLatestAppVersion = () => string

export type StopDropByOwner = (
  dropId: string,
  ownerId: string,
  options?: {
    sendClear?: boolean
  },
) => boolean

export type MemeDropWebSocketServerOptions = {
  server: http.Server
  serverKey: string
  getLatestAppVersion: GetLatestAppVersion
  identityTokens: Pick<IdentityTokenService, 'verify'>
  clientStateTimeoutMs?: number
  completionGraceMs?: number
}

export type DiscordBotOptions = {
  diagnosticsEnabled?: boolean
  token?: string
  clientId?: string
  guildId?: string
  publicBaseUrl?: string
  getLatestAppVersion: GetLatestAppVersion
  allowedRoleIds: string[]
  allowedChannelIds: string[]
  dropCooldownSeconds: number
  broadcastDrop: BroadcastDrop
  getConnectedUsers: GetConnectedUsers
  stopDropByOwner: StopDropByOwner
  onStatusChange: (status: DiscordStatus) => void
}
