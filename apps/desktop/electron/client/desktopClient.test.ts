import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  ConnectedUser,
  ConnectionStatus,
  Drop,
  DropCompletionReason,
  ServerConnectionConfig,
  TikTokStatus,
} from '../../shared/types.ts'
import { createDesktopClient } from './desktopClient.ts'
import { requireTikTokStatus } from '../ipc/dropValidation.ts'
import type {
  MemeDropClientController,
  MemeDropClientRuntime,
} from './memedropClient.ts'

type ClientCallbacks = Parameters<NonNullable<Parameters<typeof createDesktopClient>[0]['startClient']>>[0]

const createDrop = (id: string, ownerId = 'other-user'): Drop => ({
  id,
  url: `https://cdn.discordapp.com/${id}`,
  contentType: 'image/png',
  fileName: `${id}.png`,
  caption: null,
  authorId: ownerId,
  ownerId,
  author: 'Author',
  authorAvatarUrl: null,
  createdAt: new Date(0).toISOString(),
})

const createHarness = () => {
  const callbacks: ClientCallbacks[] = []
  const controllers: Array<
    MemeDropClientController & { completeAccepted: boolean; stopAccepted: boolean }
  > = []
  const presented: Drop[] = []
  const starts: string[] = []
  const reports: TikTokStatus[] = []
  const controlOnly: Drop[] = []
  const connectedUsersSnapshots: ConnectedUser[][] = []
  const statuses: ConnectionStatus[] = []
  const stoppedDropIds: string[] = []
  const completedDrops: Array<{ dropId: string; reason?: DropCompletionReason }> = []
  let clears = 0
  let incoming = 0
  let rejected = 0
  let hideOwnDrops = false
  let dropsEnabled = true

  const serverConfig: ServerConnectionConfig = {
    serverUrl: 'http://127.0.0.1:3010',
    accessKey: 'test-key',
    discordUserId: '123456789012345678',
    discordUserName: 'User',
    discordUserAvatarUrl: null,
    authToken: 'test-token',
    authTokenExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }

  const startClient = ((options: ClientCallbacks) => {
    callbacks.push(options)
    const controller: MemeDropClientController & {
      completeAccepted: boolean
      stopAccepted: boolean
    } = {
      completeAccepted: true,
      stopAccepted: true,
      reportTikTokStatus: (status) => {
        reports.push(status)
        return true
      },
      completeDrop: (dropId, reason) => {
        completedDrops.push({ dropId, ...(reason ? { reason } : {}) })
        return controller.completeAccepted
      },
      stopDrop: (dropId) => {
        stoppedDropIds.push(dropId)
        return controller.stopAccepted
      },
      updateDropsEnabled: () => true,
      stop: () => undefined,
    }
    controllers.push(controller)
    return controller
  }) as (options: ClientCallbacks, runtime?: MemeDropClientRuntime) => MemeDropClientController

  const desktop = createDesktopClient({
    getServerConfig: () => serverConfig,
    getAppVersion: () => '3.0.7',
    getClientInstanceId: () => '025d3399-a3a2-4f12-b543-2e1568da1e47',
    getDropsEnabled: () => dropsEnabled,
    getHideOwnDrops: () => hideOwnDrops,
    onConnectedUsers: (users) => connectedUsersSnapshots.push(users),
    onAppVersionInfo: () => undefined,
    onIncomingDrop: () => {
      incoming += 1
    },
    onDrop: (drop) => presented.push(drop),
    onTikTokStart: (dropId) => starts.push(dropId),
    onControlOnlyDrop: (drop) => controlOnly.push(drop),
    onClearDrop: () => {
      clears += 1
    },
    onStatus: (status) => statuses.push(status),
    onAuthenticationRejected: () => {
      rejected += 1
    },
    startClient,
  })

  return {
    desktop,
    callbacks,
    controllers,
    presented,
    starts,
    reports,
    controlOnly,
    connectedUsersSnapshots,
    statuses,
    stoppedDropIds,
    completedDrops,
    setHideOwnDrops: (value: boolean) => {
      hideOwnDrops = value
    },
    setDropsEnabled: (value: boolean) => {
      dropsEnabled = value
    },
    get clears() {
      return clears
    },
    get incoming() {
      return incoming
    },
    get rejected() {
      return rejected
    },
  }
}

test('desktop snapshots separate presented and server drops across acknowledgement and clear', () => {
  const harness = createHarness()
  harness.desktop.startOrRestart()
  const callbacks = harness.callbacks[0]
  const controller = harness.controllers[0]
  assert.ok(callbacks)
  assert.ok(controller)

  const drop = createDrop('drop-a')
  callbacks.onDrop(drop)
  assert.deepEqual(harness.desktop.getPresentedDrop(), drop)
  assert.deepEqual(harness.desktop.getCurrentDrop(), drop)
  assert.equal(harness.desktop.getCurrentDropId(), 'drop-a')

  controller.completeAccepted = false
  const clearsBeforeAck = harness.clears
  assert.equal(harness.desktop.completeDrop('drop-a', 'ended'), false)
  assert.deepEqual(harness.desktop.getPresentedDrop(), drop)
  assert.deepEqual(harness.desktop.getCurrentDrop(), drop)
  assert.equal(harness.clears, clearsBeforeAck)

  controller.completeAccepted = true
  assert.equal(harness.desktop.completeDrop('drop-a', 'ended'), true)
  assert.equal(harness.desktop.getPresentedDrop(), null)
  assert.deepEqual(harness.desktop.getCurrentDrop(), drop)
  assert.equal(harness.desktop.getCurrentDropId(), 'drop-a')
  assert.equal(harness.clears, clearsBeforeAck)
  assert.deepEqual(harness.completedDrops, [
    { dropId: 'drop-a', reason: 'ended' },
    { dropId: 'drop-a', reason: 'ended' },
  ])

  callbacks.onClearDrop()
  assert.equal(harness.desktop.getPresentedDrop(), null)
  assert.equal(harness.desktop.getCurrentDrop(), null)
  assert.equal(harness.desktop.getCurrentDropId(), null)
})

test('TikTok starts update snapshots once and only the active overlay can report progress', () => {
  const { desktop, callbacks, starts, reports, presented } = createHarness()
  desktop.startOrRestart()
  desktop.startOrRestart()
  const [stale, current] = callbacks
  const drop = { ...createDrop('video'), tiktokVideoId: '1234567890123456789', tiktokSync: true }
  const ready = { dropId: drop.id, phase: 'ready' } as const
  const progress = { dropId: drop.id, phase: 'progress', currentTime: 1.5, duration: 10 } as const

  current.onDrop(drop)
  stale.onTikTokStart(drop.id)
  current.onTikTokStart('other')
  assert.equal(desktop.reportTikTokStatus({ ...ready, dropId: 'other' }), false)
  assert.equal(desktop.reportTikTokStatus(ready), true)
  assert.equal(desktop.reportTikTokStatus(progress), false)
  assert.deepEqual(starts, [])

  current.onTikTokStart(drop.id)
  current.onDrop(drop)
  current.onTikTokStart(drop.id)
  assert.deepEqual(presented, [drop])
  assert.deepEqual(desktop.getPresentedDrop(), { ...drop, tiktokStarted: true })
  assert.equal(desktop.getCurrentDrop()?.tiktokStarted, true)
  assert.equal(desktop.reportTikTokStatus(progress), true)
  desktop.completeDrop(drop.id, 'ended')
  assert.equal(desktop.reportTikTokStatus(progress), false)
  current.onDrop(drop)
  current.onTikTokStart(drop.id)
  assert.equal(desktop.getPresentedDrop(), null)
  assert.deepEqual(starts, [drop.id])
  assert.deepEqual(reports, [ready, progress])
})

test('only an active synced TikTok may report a failure, even before start', () => {
  const { desktop, callbacks, reports, completedDrops } = createHarness()
  desktop.startOrRestart()
  const current = callbacks[0]
  const drop = { ...createDrop('video'), tiktokVideoId: '1234567890123456789' }
  const retry = requireTikTokStatus({
    dropId: drop.id, phase: 'failure', reason: 'player-error', errorCode: 123,
    attempt: 1, retrying: true,
  })
  const failure = requireTikTokStatus({
    dropId: drop.id, phase: 'failure', reason: 'stall-timeout', attempt: 2, retrying: false,
  })

  current.onDrop(drop)
  assert.equal(desktop.reportTikTokStatus(retry), false)
  current.onClearDrop()
  current.onDrop({ ...drop, tiktokSync: true })
  assert.equal(desktop.reportTikTokStatus({ ...retry, dropId: 'stale' }), false)
  assert.equal(desktop.reportTikTokStatus(retry), true)
  current.onTikTokStart(drop.id)
  assert.equal(desktop.reportTikTokStatus(failure), true)
  assert.deepEqual(completedDrops, [])
  assert.equal(desktop.completeDrop(drop.id, 'timeout'), true)
  assert.equal(desktop.reportTikTokStatus(failure), false)
  assert.deepEqual(reports, [retry, failure])
})

test('TikTok diagnostics IPC permits only enumerated reasons and bounded numeric player codes', () => {
  const base = { dropId: 'video', phase: 'failure', reason: 'player-error', attempt: 1, retrying: false }
  for (const reason of [
    'player-error', 'iframe-error', 'relay-unavailable',
    'startup-timeout', 'stall-timeout', 'slide-timeout',
  ]) {
    assert.deepEqual(requireTikTokStatus({ ...base, reason }), { ...base, reason })
  }
  for (const errorCode of [0, 65_535]) {
    assert.deepEqual(requireTikTokStatus({ ...base, errorCode }), { ...base, errorCode })
  }
  for (const invalid of [
    { reason: 'other' }, { errorCode: -1 }, { errorCode: 65_536 }, { errorCode: 1.5 },
    { errorCode: '2005' }, { errorCode: null }, { reason: 'iframe-error', errorCode: 1 },
    { attempt: 0 }, { attempt: 3 }, { attempt: 2, retrying: true }, { retrying: 0 },
    { currentTime: 1 }, { details: 'URL' }, { type: 'drop-stop' }, { phase: 'playing' },
  ]) {
    assert.throws(() => requireTikTokStatus({ ...base, ...invalid }))
  }
})

test('TikTok sync is not activated on legacy servers or for a skipped own drop', () => {
  const { desktop, callbacks, starts, reports, setHideOwnDrops } = createHarness()
  desktop.startOrRestart()
  const current = callbacks[0]
  const drop = { ...createDrop('legacy'), tiktokVideoId: '1234567890123456789' }
  current.onDrop(drop)
  current.onTikTokStart(drop.id)
  assert.equal(desktop.reportTikTokStatus({ dropId: drop.id, phase: 'ready' }), false)
  current.onClearDrop()
  setHideOwnDrops(true)
  current.onDrop({ ...drop, ownerId: '123456789012345678', id: 'own', tiktokSync: true })
  current.onTikTokStart('own')
  assert.equal(desktop.reportTikTokStatus({ dropId: 'own', phase: 'ready' }), false)
  assert.deepEqual(starts, [])
  assert.deepEqual(reports, [])
})

test('hidden own drops remain stoppable until the authoritative server clear', () => {
  const harness = createHarness()
  harness.setHideOwnDrops(true)
  harness.desktop.startOrRestart()
  const callbacks = harness.callbacks[0]
  assert.ok(callbacks)

  const ownDrop = createDrop('own-drop', '123456789012345678')
  callbacks.onDrop(ownDrop)

  assert.deepEqual(harness.controlOnly, [ownDrop])
  assert.deepEqual(harness.completedDrops, [
    { dropId: 'own-drop', reason: 'skipped' },
  ])
  assert.equal(harness.desktop.getPresentedDrop(), null)
  assert.deepEqual(harness.desktop.getCurrentDrop(), ownDrop)
  assert.equal(harness.desktop.completeDrop('own-drop'), true)
  assert.deepEqual(harness.desktop.getCurrentDrop(), ownDrop)
  assert.equal(harness.desktop.stopCurrentDropForEveryone(), true)
  assert.deepEqual(harness.stoppedDropIds, ['own-drop'])

  callbacks.onClearDrop()
  assert.equal(harness.desktop.getCurrentDrop(), null)
})

test('global stop reports whether the current drop stop was sent', () => {
  const harness = createHarness()

  assert.equal(harness.desktop.stopCurrentDropForEveryone(), false)

  harness.desktop.startOrRestart()
  const callbacks = harness.callbacks[0]
  const controller = harness.controllers[0]
  assert.ok(callbacks)
  assert.ok(controller)

  callbacks.onDrop(createDrop('drop-to-stop'))
  controller.stopAccepted = false

  assert.equal(harness.desktop.stopCurrentDropForEveryone('another-drop'), false)
  assert.deepEqual(harness.stoppedDropIds, [])
  assert.equal(harness.desktop.stopCurrentDropForEveryone(), false)
  assert.deepEqual(harness.stoppedDropIds, ['drop-to-stop'])

  controller.stopAccepted = true
  assert.equal(harness.desktop.stopCurrentDropForEveryone(), true)
  assert.deepEqual(harness.stoppedDropIds, ['drop-to-stop', 'drop-to-stop'])
})

test('callbacks from an obsolete client generation cannot mutate desktop snapshots', () => {
  const harness = createHarness()
  harness.desktop.startOrRestart()
  const staleCallbacks = harness.callbacks[0]
  assert.ok(staleCallbacks)

  harness.desktop.startOrRestart()
  const currentCallbacks = harness.callbacks[1]
  assert.ok(currentCallbacks)

  staleCallbacks.onDrop(createDrop('stale'))
  staleCallbacks.onConnectedUsers([], '99.0.0')
  staleCallbacks.onStatus({
    state: 'error',
    reason: 'transport-error',
    level: 'error',
    message: 'stale status',
  })
  staleCallbacks.onAuthenticationRejected()

  assert.equal(harness.desktop.getCurrentDrop(), null)
  assert.equal(harness.presented.length, 0)
  assert.equal(harness.statuses.length, 0)
  assert.equal(harness.rejected, 0)

  const currentDrop = createDrop('current')
  currentCallbacks.onDrop(currentDrop)
  staleCallbacks.onClearDrop()
  assert.deepEqual(harness.desktop.getCurrentDrop(), currentDrop)
  assert.equal(harness.incoming, 1)
})

test('disabled drops are acknowledged without becoming presented snapshots', () => {
  const harness = createHarness()
  harness.setDropsEnabled(false)
  harness.desktop.startOrRestart()
  const callbacks = harness.callbacks[0]
  assert.ok(callbacks)

  callbacks.onDrop(createDrop('disabled'))

  assert.equal(harness.desktop.getPresentedDrop(), null)
  assert.deepEqual(harness.desktop.getCurrentDrop()?.id, 'disabled')
  assert.equal(harness.presented.length, 0)
  assert.deepEqual(harness.completedDrops, [
    { dropId: 'disabled', reason: 'skipped' },
  ])
})
