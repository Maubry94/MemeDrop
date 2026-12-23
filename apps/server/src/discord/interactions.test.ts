import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { EmbedBuilder, Interaction } from 'discord.js'
import type { ConnectedUser } from '@memedrop/protocol'
import type { BroadcastDrop } from '../types.js'
import { createInteractionHandler } from './interactions.js'

const interactionId = '1552835617849614506'
const attachmentId = '1552824485491773440'
const ownerId = '1552835617849614508'
const privateToken = 'private-interaction-token'

const unknownInteractionError = () => Object.assign(
  new Error(`Unknown interaction: https://discord.com/api/interactions/${privateToken}`),
  {
    code: 10062,
    status: 404,
    url: `https://discord.com/api/interactions/${privateToken}/callback`,
    requestBody: { token: privateToken, content: 'private-response-content' },
    headers: { authorization: `Bot ${privateToken}` },
  },
)

const createFixture = (
  context: TestContext,
  options: {
    diagnosticsEnabled?: boolean
    dropCooldownSeconds?: number
    broadcastDrop?: BroadcastDrop
    acknowledge?: () => Promise<void>
    reply?: () => Promise<void>
  } = {},
) => {
  const output: unknown[][] = []
  context.mock.method(console, 'log', (...args: unknown[]) => { output.push(args) })
  context.mock.method(console, 'error', (...args: unknown[]) => { output.push(args) })
  const users: ConnectedUser[] = []
  const broadcastDrop = context.mock.fn<BroadcastDrop>(options.broadcastDrop ?? (() => 3))
  const deferred = { value: false }
  const acknowledge = context.mock.fn(async () => {
    await options.acknowledge?.()
    deferred.value = true
  })
  const reply = context.mock.fn(async (_payload: { embeds: EmbedBuilder[]; components?: unknown[] }) => {
    await options.reply?.()
  })
  const interaction = (commandName: string, strings: Record<string, string>) => ({
    id: interactionId,
    commandName,
    createdTimestamp: Date.now() - 100,
    channelId: '1552835617849614507',
    get deferred() { return deferred.value },
    user: {
      id: ownerId,
      tag: 'test-user',
      username: 'test-user',
      displayAvatarURL: () => 'https://example.invalid/avatar.png',
    },
    options: {
      getAttachment: () => ({
        id: attachmentId,
        name: 'video.mp4',
        contentType: 'video/mp4',
        size: 1_024,
        url: `https://cdn.discordapp.com/attachments/1552835617849614507/${attachmentId}/video.mp4`,
      }),
      getString: (name: string) => strings[name] ?? null,
      getBoolean: (name: string) => strings[name] === 'true',
    },
    isButton: () => false,
    isAutocomplete: () => false,
    isChatInputCommand: () => true,
    deferReply: acknowledge,
    editReply: reply,
  })
  const handle = createInteractionHandler({
    getLatestAppVersion: () => '4.0.6',
    allowedRoleIds: [],
    allowedChannelIds: [],
    dropCooldownSeconds: options.dropCooldownSeconds ?? 0,
    broadcastDrop,
    getConnectedUsers: () => users,
    stopDropByOwner: () => false,
    ...(options.diagnosticsEnabled === undefined
      ? {} : { diagnosticsEnabled: options.diagnosticsEnabled }),
  })
  return {
    users,
    run: (name = 'drop', strings: Record<string, string> = {}) =>
      handle(interaction(name, strings) as unknown as Interaction),
    latestReply: () => reply.mock.calls.at(-1)?.arguments[0].embeds[0]?.toJSON(),
    recentDropIds: async () => {
      const ids: string[] = []
      await handle({
        ...interaction('redrop', {}),
        isAutocomplete: () => true,
        isChatInputCommand: () => false,
        options: { getFocused: () => ({ name: 'drop', value: '' }) },
        respond: async (choices: { value: string }[]) => {
          ids.push(...choices.map(choice => choice.value))
        },
      } as unknown as Interaction)
      return ids
    },
    broadcastDrop,
    acknowledge,
    reply,
    output,
    entries: () => output
      .flatMap(args => args.filter((arg): arg is string =>
        typeof arg === 'string' && arg.startsWith('[discord-diag] ')))
      .map(line => JSON.parse(line.slice('[discord-diag] '.length)) as Record<string, unknown>),
  }
}

test('drop diagnostics preserve the acknowledgment gate and trace one enqueue and reply', async context => {
  let releaseAcknowledgment!: () => void
  let enteredAcknowledgment!: () => void
  const gate = new Promise<void>(resolve => { releaseAcknowledgment = resolve })
  const entered = new Promise<void>(resolve => { enteredAcknowledgment = resolve })
  const fixture = createFixture(context, {
    diagnosticsEnabled: true,
    acknowledge: async () => {
      enteredAcknowledgment()
      await gate
    },
  })

  const running = fixture.run()
  await entered
  assert.equal(fixture.acknowledge.mock.callCount(), 1)
  assert.equal(fixture.broadcastDrop.mock.callCount(), 0)
  assert.equal(fixture.reply.mock.callCount(), 0)
  assert.deepEqual(fixture.entries().map(entry => [entry.event, entry.phase]), [
    ['received', undefined],
    ['phase-start', 'ack'],
  ])

  releaseAcknowledgment()
  await running
  assert.equal(fixture.broadcastDrop.mock.callCount(), 1)
  const sentDrop = fixture.broadcastDrop.mock.calls[0]?.arguments[0]
  assert.ok(sentDrop)
  assert.equal(sentDrop.id, attachmentId)
  assert.equal(fixture.reply.mock.callCount(), 1)
  const entries = fixture.entries()
  assert.ok(entries.every(entry => entry.interactionId === interactionId && entry.command === 'drop'))
  assert.deepEqual(entries.map(entry => [entry.event, entry.phase]), [
    ['received', undefined],
    ['phase-start', 'ack'],
    ['phase-end', 'ack'],
    ['phase-start', 'execute'],
    ['drop-enqueued', 'execute'],
    ['phase-start', 'reply'],
    ['phase-end', 'reply'],
    ['phase-end', 'execute'],
    ['completed', undefined],
  ])
  const enqueued = entries.find(entry => entry.event === 'drop-enqueued')
  assert.equal(enqueued?.dropId, attachmentId)
  assert.equal(enqueued?.recipients, 3)
  assert.equal(entries.at(-1)?.enqueued, true)
  assert.equal(entries.at(-1)?.failed, false)
  assert.ok(entries.filter(entry => entry.event === 'phase-end')
    .every(entry => typeof entry.durationMs === 'number' && entry.durationMs >= 0))
})

test('an expired initial acknowledgment cannot enqueue a drop or leak SDK error secrets', async context => {
  const fixture = createFixture(context, {
    diagnosticsEnabled: true,
    acknowledge: async () => { throw unknownInteractionError() },
  })

  await fixture.run()
  assert.equal(fixture.broadcastDrop.mock.callCount(), 0)
  assert.equal(fixture.reply.mock.callCount(), 0)
  const entries = fixture.entries()
  const failure = entries.find(entry => entry.event === 'phase-error')
  assert.equal(failure?.phase, 'ack')
  assert.equal(failure?.code, 10062)
  assert.equal(failure?.status, 404)
  assert.ok(entries.some(entry => entry.event === 'error' && entry.code === 10062))
  assert.equal(entries.at(-1)?.event, 'completed')
  assert.equal(entries.at(-1)?.enqueued, false)
  assert.equal(entries.at(-1)?.failed, true)
  assert.doesNotMatch(JSON.stringify(fixture.output), /private-|https:\/\/|requestBody|authorization/)
})

test('a failed final reply records the existing enqueue without sending another drop', async context => {
  const fixture = createFixture(context, {
    diagnosticsEnabled: true,
    reply: async () => { throw unknownInteractionError() },
  })

  await fixture.run()
  assert.equal(fixture.acknowledge.mock.callCount(), 1)
  assert.equal(fixture.broadcastDrop.mock.callCount(), 1)
  assert.equal(fixture.reply.mock.callCount(), 1)
  const entries = fixture.entries()
  assert.equal(entries.filter(entry => entry.event === 'drop-enqueued').length, 1)
  assert.ok(entries.some(entry => entry.event === 'phase-error'
    && entry.phase === 'reply' && entry.code === 10062))
  assert.ok(entries.some(entry => entry.event === 'error' && entry.code === 10062))
  assert.equal(entries.at(-1)?.event, 'completed')
  assert.equal(entries.at(-1)?.enqueued, true)
  assert.equal(entries.at(-1)?.failed, true)
  const output = JSON.stringify(fixture.output)
  assert.match(output, /Erreur après acquittement initial/)
  assert.doesNotMatch(output, /Le drop n'a pas été ajouté|private-|https:\/\/|requestBody|authorization/)
})

test('drop diagnostics are disabled by default without affecting normal delivery', async context => {
  const fixture = createFixture(context)

  await fixture.run()
  assert.equal(fixture.acknowledge.mock.callCount(), 1)
  assert.equal(fixture.broadcastDrop.mock.callCount(), 1)
  assert.equal(fixture.reply.mock.callCount(), 1)
  assert.deepEqual(fixture.entries(), [])
})

const connectedUser = (id: string, name: string): ConnectedUser => ({
  id, name, avatarUrl: null, connections: 1, dropsEnabled: true,
  appVersion: null, appVersions: [], latestAppVersion: '4.0.7', updateAvailable: false,
})

test('/redrop preserves the original recipient, fails closed when paused and allows explicit retargeting', async context => {
  const fixture = createFixture(context)
  const alice = connectedUser('alice', 'Alice')
  fixture.users.push(alice, connectedUser('bob', 'Bob'))
  await fixture.run('drop', { cible: alice.id, legende: 'Original' })
  const [drop] = await fixture.recentDropIds()
  assert.ok(drop)

  alice.name = 'Alicia'
  await fixture.run('redrop', { drop, legende: 'Nouvelle légende' })
  const replay = fixture.broadcastDrop.mock.calls[1]?.arguments[0]
  assert.equal(replay?.targetUserId, alice.id)
  assert.equal(replay?.targetUserName, alice.name)
  assert.equal(replay?.caption, 'Nouvelle légende')
  assert.notEqual(replay?.id, attachmentId)

  alice.dropsEnabled = false
  await fixture.run('redrop', { drop })
  assert.equal(fixture.broadcastDrop.mock.callCount(), 2)
  assert.equal(fixture.latestReply()?.title, 'Cible indisponible')
  await fixture.run('redrop', { drop, cible: 'bob' })
  assert.equal(fixture.broadcastDrop.mock.calls[2]?.arguments[0].targetUserId, 'bob')
})

test('/redrop of a /dropme stays private, including after disconnection', async context => {
  const fixture = createFixture(context)
  fixture.users.push(connectedUser('alice', 'Alice'), connectedUser(ownerId, 'Owner'))
  await fixture.run('dropme')
  const [drop] = await fixture.recentDropIds()
  assert.ok(drop)
  await fixture.run('redrop', { drop })
  assert.equal(fixture.broadcastDrop.mock.calls[1]?.arguments[0].targetUserId, ownerId)

  fixture.users.pop()
  await fixture.run('redrop', { drop })
  assert.equal(fixture.broadcastDrop.mock.callCount(), 2)
  assert.equal(fixture.latestReply()?.title, 'Cible indisponible')
})

test('/droptxt broadcasts the text with target and anonymity preserved for /redrop', async context => {
  const fixture = createFixture(context)
  fixture.users.push(connectedUser('alice', 'Alice'))
  await fixture.run('droptxt', { texte: 'Derrière toi', cible: 'alice', anonyme: 'true' })
  const sent = fixture.broadcastDrop.mock.calls[0]?.arguments[0]
  assert.equal(sent?.contentType, 'text/plain')
  assert.equal(sent?.caption, 'Derrière toi')
  assert.equal(sent?.targetUserId, 'alice')
  assert.equal(sent?.isAnonymous, true)
  assert.equal(sent?.author, 'anonymement')
  const [drop] = await fixture.recentDropIds()
  assert.ok(drop)
  await fixture.run('redrop', { drop })
  const replay = fixture.broadcastDrop.mock.calls[1]?.arguments[0]
  assert.equal(replay?.contentType, 'text/plain')
  assert.equal(replay?.caption, 'Derrière toi')
  assert.equal(replay?.targetUserId, 'alice')
  assert.equal(replay?.isAnonymous, true)
})

test('/droptt and its global /redrop preserve the slideshow path and existing TikTok format', async context => {
  const fixture = createFixture(context)
  const lien = 'https://www.tiktok.com/@creator/photo/1234567890123456789'
  await fixture.run('droptt', { lien })
  const [drop] = await fixture.recentDropIds()
  assert.ok(drop)
  await fixture.run('redrop', { drop })
  assert.equal(fixture.broadcastDrop.mock.callCount(), 2)
  for (const { arguments: [sent] } of fixture.broadcastDrop.mock.calls) {
    assert.equal(sent.targetUserId, null)
    assert.equal(sent.contentType, 'video/tiktok')
    assert.equal(sent.tiktokVideoId, '1234567890123456789')
    assert.equal(sent.url, lien)
  }
})

for (const targeted of [false, true]) {
  test(`a full ${targeted ? 'targeted' : 'global'} queue allows retry without cooldown or history`, async context => {
    let full = true
    const fixture = createFixture(context, {
      diagnosticsEnabled: true,
      dropCooldownSeconds: 60,
      broadcastDrop: () => full ? 'queue-full' : 2,
    })
    fixture.users.push(connectedUser('alice', 'Alice'))
    const send = () => fixture.run('drop', targeted ? { cible: 'alice' } : {})
    await send()
    assert.equal(fixture.latestReply()?.title, 'File d’attente pleine')
    assert.match(fixture.latestReply()?.description ?? '', targeted ? /Alice/ : /globale/)
    assert.equal(fixture.reply.mock.calls[0]?.arguments[0].components, undefined)
    assert.equal(fixture.entries().find(entry => entry.event === 'drop-rejected')?.recipients, 0)
    assert.deepEqual(await fixture.recentDropIds(), [])

    full = false
    await send()
    assert.equal(fixture.broadcastDrop.mock.callCount(), 2)
    assert.equal(fixture.latestReply()?.fields?.find(field => field.name === 'Destinataires')?.value, '2')
    assert.equal((await fixture.recentDropIds()).length, 1)
  })
}

test('zero eligible recipients is not reported as queue saturation', async context => {
  const fixture = createFixture(context, { broadcastDrop: () => 0 })
  await fixture.run()
  assert.equal(fixture.latestReply()?.title, 'Aucun destinataire')
  assert.deepEqual(await fixture.recentDropIds(), [])
})
