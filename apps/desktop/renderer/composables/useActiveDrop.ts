import { computed, onBeforeUnmount, ref, type ComputedRef } from 'vue'
import { getMediaKind } from '../../shared/media.ts'
import type { Drop, DropCompletionReason, ServerConfig } from '../../shared/types'

const TEST_DROP_ID_PREFIX = 'memedrop-test-preview-'
const COMPLETION_RETRY_DELAY_MS = 2_000

type DropSource = 'server' | 'test'
export type DropAction = 'skip' | 'stop' | 'preview'
export type DropActionError = { action: DropAction; message: string }

type ActiveDropOptions = {
  isOverlayView: ComputedRef<boolean>
  dropsEnabled: ComputedRef<boolean>
  hideOwnDrops: ComputedRef<boolean>
  serverConfig: ComputedRef<ServerConfig>
}

export const useActiveDrop = ({
  isOverlayView,
  dropsEnabled,
  hideOwnDrops,
  serverConfig,
}: ActiveDropOptions) => {
  const serverDrop = ref<Drop | null>(null)
  const testDrop = ref<Drop | null>(null)
  const presentedServerDropId = ref<string | null>(null)
  const activeDrop = computed(() => serverDrop.value ?? testDrop.value)
  const disposed = ref(false)
  let completionInFlight: Promise<boolean> | null = null
  let completionInFlightKey: string | null = null
  let completionRetryTimer: ReturnType<typeof setTimeout> | null = null
  let completionRetryKey: string | null = null
  // Preserve the original cause across IPC retries. A later skip or timer must
  // not turn a playback failure into a natural ending for the whole group.
  const completionReasons = new Map<string, DropCompletionReason | undefined>()

  const activeKind = computed(() => getMediaKind(activeDrop.value))
  const hasDrop = computed(() => Boolean(activeDrop.value) && dropsEnabled.value)
  const hasServerDrop = computed(() => Boolean(serverDrop.value))
  const isTestDropActive = computed(() => Boolean(testDrop.value))
  const canTriggerTestDrop = computed(
    () => dropsEnabled.value && (!serverDrop.value || Boolean(testDrop.value)),
  )
  const isCurrentServerDropOwner = computed(
    () =>
      Boolean(serverDrop.value?.id) &&
      Boolean(serverConfig.value.discordUserId) &&
      (serverDrop.value?.ownerId ?? serverDrop.value?.authorId) ===
        serverConfig.value.discordUserId,
  )
  const canStopGlobalDrop = computed(
    () => hasServerDrop.value && isCurrentServerDropOwner.value,
  )
  const canSkipCurrentDrop = computed(
    () =>
      Boolean(serverDrop.value) && presentedServerDropId.value === serverDrop.value?.id,
  )
  const pendingDropAction = ref<DropAction | null>(null)
  const dropActionError = ref<DropActionError | null>(null)

  const runDropAction = async (
    action: DropAction,
    operation: () => Promise<boolean>,
    failureMessage: string,
    isFailureRelevant: () => boolean = () => true,
  ) => {
    if (pendingDropAction.value) {
      return false
    }

    pendingDropAction.value = action
    dropActionError.value = null

    try {
      const accepted = await operation()
      if (!accepted && isFailureRelevant()) {
        dropActionError.value = { action, message: failureMessage }
      }
      return accepted
    } catch (error) {
      console.error(`${failureMessage} :`, error)
      if (isFailureRelevant()) {
        dropActionError.value = { action, message: failureMessage }
      }
      return false
    } finally {
      if (pendingDropAction.value === action) {
        pendingDropAction.value = null
      }
    }
  }

  const getCurrentDrop = (source: DropSource) =>
    source === 'server' ? serverDrop.value : testDrop.value

  const clearCompletionRetry = (key?: string) => {
    if (key && completionRetryKey !== key) {
      return
    }

    if (completionRetryTimer) {
      clearTimeout(completionRetryTimer)
      completionRetryTimer = null
    }
    completionRetryKey = null
  }

  const clearDropIfCurrent = (source: DropSource, dropId: string) => {
    if (source === 'server') {
      if (serverDrop.value?.id === dropId) {
        serverDrop.value = null
        presentedServerDropId.value = null
      }
    } else if (testDrop.value?.id === dropId) {
      testDrop.value = null
    }

    clearCompletionRetry(`${source}:${dropId}`)
    completionReasons.delete(`${source}:${dropId}`)
  }

  const scheduleCompletionRetry = (source: DropSource, dropId: string) => {
    const key = `${source}:${dropId}`
    if (
      disposed.value ||
      getCurrentDrop(source)?.id !== dropId ||
      completionRetryTimer
    ) {
      return
    }

    completionRetryKey = key
    completionRetryTimer = setTimeout(() => {
      completionRetryTimer = null
      completionRetryKey = null
      if (!disposed.value && getCurrentDrop(source)?.id === dropId) {
        void completeDrop(source, dropId)
      }
    }, COMPLETION_RETRY_DELAY_MS)
  }

  const invokeDropCompletion = async (
    source: DropSource,
    dropId: string,
    reason: DropCompletionReason | undefined,
  ) => {
    if (source === 'test') {
      const bridge = isOverlayView.value ? window.memedropOverlay : window.memedrop
      if (!bridge) {
        throw new Error('Bridge MemeDrop indisponible pour fermer le drop de test.')
      }
      return bridge.clearTestDrop(dropId)
    }

    const bridge = isOverlayView.value ? window.memedropOverlay : window.memedrop
    if (!bridge) {
      throw new Error('Bridge MemeDrop indisponible pour acquitter le drop.')
    }
    return bridge.completeCurrentDrop(dropId, reason)
  }

  const reconcileRejectedServerCompletion = async (dropId: string) => {
    const bridge = isOverlayView.value ? window.memedropOverlay : window.memedrop
    if (!bridge) {
      scheduleCompletionRetry('server', dropId)
      return
    }

    try {
      const snapshot = await bridge.getActiveDropSnapshot()
      if (serverDrop.value?.id !== dropId) {
        return
      }
      if (snapshot.serverDrop?.id === dropId) {
        scheduleCompletionRetry('server', dropId)
      } else {
        // Main has already cleared or replaced this ID; reconcile a renderer
        // that missed the corresponding event instead of retrying forever.
        clearDropIfCurrent('server', dropId)
      }
    } catch (error) {
      console.error(`Vérification du drop ${dropId} impossible :`, error)
      scheduleCompletionRetry('server', dropId)
    }
  }

  const completeDrop = async (
    source: DropSource,
    dropId: string,
    reason?: DropCompletionReason,
  ): Promise<boolean> => {
    const key = `${source}:${dropId}`
    if (getCurrentDrop(source)?.id !== dropId) {
      return false
    }

    if (!completionReasons.has(key)) {
      completionReasons.set(key, reason)
    }

    if (completionInFlight && completionInFlightKey === key) {
      return completionInFlight
    }

    const operation = (async () => {
      try {
        const accepted = await invokeDropCompletion(source, dropId, completionReasons.get(key))
        if (accepted) {
          clearDropIfCurrent(source, dropId)
        } else if (source === 'server') {
          // The main process could not enqueue the acknowledgement. Retain the
          // media and retry: clearing here would silently lose the only ACK.
          await reconcileRejectedServerCompletion(dropId)
        } else {
          // A rejected preview clear means main no longer owns that preview.
          clearDropIfCurrent(source, dropId)
        }
        return accepted
      } catch (error) {
        console.error(`Acquittement du drop ${dropId} impossible :`, error)
        scheduleCompletionRetry(source, dropId)
        return false
      } finally {
        if (completionInFlightKey === key) {
          completionInFlight = null
          completionInFlightKey = null
        }
      }
    })()

    completionInFlightKey = key
    completionInFlight = operation
    return operation
  }

  const completeActiveDrop = async (expectedDropId?: string, reason?: DropCompletionReason) => {
    const drop = activeDrop.value
    if (!drop || (expectedDropId && drop.id !== expectedDropId)) {
      return false
    }

    const source: DropSource = serverDrop.value?.id === drop.id ? 'server' : 'test'
    return completeDrop(source, drop.id, reason)
  }

  const receiveDrop = (
    drop: Drop,
    source: DropSource = 'server',
    isPresented?: boolean,
  ) => {
    dropActionError.value = null

    if (source === 'test') {
      // A local preview is strictly lower priority and can never displace a real
      // server drop, including during bootstrap replay.
      if (serverDrop.value) {
        return
      }
      if (testDrop.value?.id === drop.id) {
        return
      }
      clearCompletionRetry()
      completionReasons.clear()
      testDrop.value = drop
    } else {
      if (serverDrop.value?.id === drop.id) {
        return
      }
      clearCompletionRetry()
      completionReasons.clear()
      testDrop.value = null
      // contextBridge can freeze incoming objects. Keep the start flag reactive
      // without replacing the mounted player when the start signal arrives.
      serverDrop.value = drop.tiktokSync ? { ...drop } : drop
      const isHiddenOwnDrop =
        !isOverlayView.value &&
        hideOwnDrops.value &&
        (drop.ownerId ?? drop.authorId) === serverConfig.value.discordUserId
      presentedServerDropId.value = (isPresented ?? !isHiddenOwnDrop) ? drop.id : null
    }

    if (!isOverlayView.value) {
      return
    }

    if (!dropsEnabled.value || getMediaKind(drop) === 'file') {
      void completeDrop(source, drop.id, 'skipped')
    }
  }

  const startTikTok = (dropId: string) => {
    const drop = serverDrop.value
    if (drop?.tiktokSync && drop.id === dropId) {
      drop.tiktokStarted = true
    }
  }

  const clearServerDrop = () => {
    const dropId = serverDrop.value?.id
    serverDrop.value = null
    presentedServerDropId.value = null
    dropActionError.value = null
    if (dropId) {
      clearCompletionRetry(`server:${dropId}`)
      completionReasons.delete(`server:${dropId}`)
    }
  }

  const clearTestDrop = (expectedDropId?: string) => {
    if (expectedDropId && testDrop.value?.id !== expectedDropId) {
      return
    }

    const dropId = testDrop.value?.id
    testDrop.value = null
    dropActionError.value = null
    if (dropId) {
      clearCompletionRetry(`test:${dropId}`)
      completionReasons.delete(`test:${dropId}`)
    }
  }

  const skipCurrentDrop = () => {
    const expectedDropId = presentedServerDropId.value
    if (!expectedDropId) {
      return Promise.resolve(false)
    }
    return runDropAction(
      'skip',
      async () => {
        const accepted = (await window.memedrop?.skipCurrentDrop(expectedDropId)) ?? false
        if (accepted && presentedServerDropId.value === expectedDropId) {
          presentedServerDropId.value = null
        }
        return accepted
      },
      "Impossible de passer le drop sur cet appareil. Vérifie la connexion au serveur.",
      () => activeDrop.value?.id === expectedDropId,
    )
  }

  const retryServerDropCompletion = (expectedDropId?: string) => {
    const dropId = serverDrop.value?.id
    if (isOverlayView.value && dropId && (!expectedDropId || dropId === expectedDropId)) {
      void completeDrop('server', dropId, 'skipped')
    }
  }

  const stopCurrentDropForEveryone = () => {
    const expectedDropId = serverDrop.value?.id
    if (!expectedDropId) {
      return Promise.resolve(false)
    }
    return runDropAction(
      'stop',
      async () =>
        (await window.memedrop?.stopCurrentDropForEveryone(expectedDropId)) ?? false,
      "Impossible d'arrêter le drop pour tout le monde. Vérifie la connexion au serveur.",
      () => serverDrop.value?.id === expectedDropId,
    )
  }

  const performTestDropAction = async () => {
    if (serverDrop.value) {
      return false
    }

    const currentTestDrop = testDrop.value
    if (currentTestDrop) {
      if (!window.memedrop) {
        throw new Error('Bridge MemeDrop indisponible pour fermer l’aperçu.')
      }
      await window.memedrop.clearTestDrop(currentTestDrop.id)
      clearDropIfCurrent('test', currentTestDrop.id)
      // If main already cleared this exact preview, the requested final state
      // is nevertheless reached and should not be shown as a network error.
      return true
    }

    const preview: Drop = {
      id: `${TEST_DROP_ID_PREFIX}${crypto.randomUUID()}`,
      url: 'https://media.giphy.com/media/5GoVLqeAOo6PK/giphy.gif',
      contentType: 'image/gif',
      fileName: 'test.gif',
      caption: 'Drop de test',
      authorId: null,
      author: 'MemeDrop',
      authorAvatarUrl: null,
      createdAt: new Date().toISOString(),
    }

    const accepted = await window.memedrop?.emitTestDrop(preview)
    if (accepted && dropsEnabled.value && !serverDrop.value) {
      testDrop.value = preview
    }
    return accepted ?? false
  }

  const triggerTestDrop = () =>
    runDropAction(
      'preview',
      performTestDropAction,
      "Impossible de modifier l'aperçu pour le moment.",
      () => dropsEnabled.value && (!serverDrop.value || Boolean(testDrop.value)),
    )

  onBeforeUnmount(() => {
    disposed.value = true
    clearCompletionRetry()
    completionReasons.clear()
  })

  return {
    activeDrop,
    activeKind,
    hasDrop,
    hasServerDrop,
    canSkipCurrentDrop,
    isTestDropActive,
    canTriggerTestDrop,
    isCurrentServerDropOwner,
    canStopGlobalDrop,
    pendingDropAction,
    dropActionError,
    completeActiveDrop,
    receiveDrop,
    startTikTok,
    clearServerDrop,
    clearTestDrop,
    skipCurrentDrop,
    retryServerDropCompletion,
    markServerDropNotPresented: (expectedDropId: string) => {
      if (presentedServerDropId.value === expectedDropId) {
        presentedServerDropId.value = null
      }
    },
    stopCurrentDropForEveryone,
    triggerTestDrop,
  }
}
