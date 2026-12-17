import type { ConnectedUser, Drop, DropCompletionReason, TikTokStatus } from '@memedrop/protocol'
import type { AppVersionInfo, ConnectionStatus, ServerConnectionConfig } from '../../shared/types'
import { startMemeDropClient, type MemeDropClientController } from './memedropClient.ts'
import { compareAppVersions, getReleaseUrl } from '../core/versionInfo.ts'

type StartMemeDropClient = typeof startMemeDropClient

type DesktopClientOptions = {
  getServerConfig: () => ServerConnectionConfig
  getAppVersion: () => string
  getClientInstanceId: () => string
  getDropsEnabled: () => boolean
  getHideOwnDrops: () => boolean
  onConnectedUsers: (users: ConnectedUser[]) => void
  onAppVersionInfo: (info: AppVersionInfo) => void
  onIncomingDrop: () => void
  onDrop: (drop: Drop) => void
  onTikTokStart: (dropId: string) => void
  onControlOnlyDrop: (drop: Drop) => void
  onClearDrop: () => void
  onStatus: (status: ConnectionStatus) => void
  onAuthenticationRejected: () => void
  startClient?: StartMemeDropClient
}

export const createDesktopClient = ({
  getServerConfig,
  getAppVersion,
  getClientInstanceId,
  getDropsEnabled,
  getHideOwnDrops,
  onConnectedUsers,
  onAppVersionInfo,
  onIncomingDrop,
  onDrop,
  onTikTokStart,
  onControlOnlyDrop,
  onClearDrop,
  onStatus,
  onAuthenticationRejected,
  startClient = startMemeDropClient,
}: DesktopClientOptions) => {
  let client: MemeDropClientController | null = null
  let connectedUsers: ConnectedUser[] = []
  let currentServerDrop: Drop | null = null
  let currentPresentedDrop: Drop | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let clientGeneration = 0
  let disposed = false
  let appVersionInfo: AppVersionInfo = {
    currentVersion: getAppVersion(),
    latestVersion: getAppVersion(),
    updateAvailable: false,
    releaseUrl: getReleaseUrl(getAppVersion()),
  }

  const setLatestAppVersion = (latestVersion: string) => {
    const currentVersion = getAppVersion()

    appVersionInfo = {
      currentVersion,
      latestVersion,
      updateAvailable: compareAppVersions(currentVersion, latestVersion) < 0,
      releaseUrl: getReleaseUrl(latestVersion),
    }

    onAppVersionInfo(appVersionInfo)
  }

  const completeDrop = (dropId: string, reason?: DropCompletionReason): boolean => {
    if (!currentServerDrop || currentServerDrop.id !== dropId) {
      return false
    }

    if (!client?.completeDrop(dropId, reason)) {
      return false
    }
    if (currentPresentedDrop?.id === dropId) {
      currentPresentedDrop = null
    }
    return true
  }

  const clearConnectionState = () => {
    connectedUsers = []
    currentServerDrop = null
    currentPresentedDrop = null
    onConnectedUsers(connectedUsers)
    onClearDrop()
  }

  const reportTikTokStatus = (status: TikTokStatus): boolean => {
    if (
      disposed ||
      !getDropsEnabled() ||
      !currentPresentedDrop?.tiktokSync ||
      currentPresentedDrop.id !== status.dropId ||
      ((status.phase === 'playing' || status.phase === 'progress') && !currentPresentedDrop.tiktokStarted)
    ) {
      return false
    }

    return client?.reportTikTokStatus(status) ?? false
  }

  const startOrRestart = () => {
    if (disposed) {
      return
    }

    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    const generation = ++clientGeneration
    client?.stop()
    client = null
    clearConnectionState()

    const serverConfig = getServerConfig()
    const { serverUrl, accessKey, discordUserId } = serverConfig

    client = startClient({
      serverUrl,
      accessKey,
      authToken: serverConfig.authToken,
      appVersion: getAppVersion(),
      clientInstanceId: getClientInstanceId(),
      dropsEnabled: getDropsEnabled(),
      onConnectedUsers: (users: ConnectedUser[], latestAppVersion: string) => {
        if (disposed || generation !== clientGeneration) {
          return
        }
        setLatestAppVersion(latestAppVersion)
        connectedUsers = users
        onConnectedUsers(connectedUsers)
      },
      onDrop: (drop: Drop) => {
        if (disposed || generation !== clientGeneration) {
          return
        }
        // A retransmitted preparation must not rewind a playing or skipped drop.
        if (currentServerDrop?.tiktokSync && currentServerDrop.id === drop.id) {
          return
        }
        onIncomingDrop()
        currentServerDrop = drop
        currentPresentedDrop = null
        if (!getDropsEnabled()) {
          completeDrop(drop.id, 'skipped')
          return
        }
        if (!discordUserId) {
          completeDrop(drop.id, 'skipped')
          return
        }
        if (getHideOwnDrops() && (drop.ownerId ?? drop.authorId) === discordUserId) {
          onControlOnlyDrop(drop)
          completeDrop(drop.id, 'skipped')
          return
        }
        currentPresentedDrop = drop
        onDrop(drop)
      },
      onTikTokStart: (dropId) => {
        if (
          disposed ||
          generation !== clientGeneration ||
          !getDropsEnabled() ||
          !currentPresentedDrop?.tiktokSync ||
          currentPresentedDrop.id !== dropId ||
          currentPresentedDrop.tiktokStarted
        ) {
          return
        }
        // Persist the start before sending it: a reloading overlay reads the snapshot.
        currentPresentedDrop = { ...currentPresentedDrop, tiktokStarted: true }
        currentServerDrop = currentPresentedDrop
        onTikTokStart(dropId)
      },
      onClearDrop: () => {
        if (disposed || generation !== clientGeneration) {
          return
        }
        currentServerDrop = null
        currentPresentedDrop = null
        onClearDrop()
      },
      onDisconnected: () => {
        if (disposed || generation !== clientGeneration) {
          return
        }
        clearConnectionState()
      },
      onStatus: (status) => {
        if (disposed || generation !== clientGeneration) {
          return
        }
        onStatus(status)
      },
      onAuthenticationRejected: () => {
        if (disposed || generation !== clientGeneration) {
          return
        }
        onAuthenticationRejected()
      },
    })
  }

  const scheduleReconnect = () => {
    if (disposed || reconnectTimer) {
      return
    }

    const generation = ++clientGeneration
    client?.stop()
    client = null
    clearConnectionState()

    const timer = setTimeout(() => {
      if (disposed || reconnectTimer !== timer || generation !== clientGeneration) {
        return
      }

      reconnectTimer = null
      startOrRestart()
    }, 5000)
    reconnectTimer = timer
  }

  const updateDropsEnabled = (enabled: boolean) => {
    client?.updateDropsEnabled(enabled)
  }

  const stopCurrentDropForEveryone = (expectedDropId?: string): boolean => {
    if (!currentServerDrop || (expectedDropId && currentServerDrop.id !== expectedDropId)) {
      return false
    }
    return client?.stopDrop(currentServerDrop.id) ?? false
  }

  const getConnectedUsers = () => connectedUsers

  const getPresentedDrop = (): Drop | null =>
    currentPresentedDrop ? { ...currentPresentedDrop } : null

  const getCurrentDrop = (): Drop | null =>
    currentServerDrop ? { ...currentServerDrop } : null

  const getCurrentDropId = () => currentServerDrop?.id ?? null

  const getAppVersionInfo = (): AppVersionInfo => ({ ...appVersionInfo })

  const dispose = () => {
    if (disposed) {
      return
    }

    disposed = true
    clientGeneration += 1
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    client?.stop()
    client = null
  }

  return {
    startOrRestart,
    scheduleReconnect,
    updateDropsEnabled,
    completeDrop,
    reportTikTokStatus,
    stopCurrentDropForEveryone,
    getConnectedUsers,
    getPresentedDrop,
    getCurrentDrop,
    getCurrentDropId,
    getAppVersionInfo,
    dispose,
  }
}
