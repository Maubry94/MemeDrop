import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { getTikTokRelayOrigin } from '../client/serverUrl.ts'
import { createRendererServer } from './rendererServer.ts'

test('only a configured server origin can be inserted into the frame policy', () => {
  assert.equal(getTikTokRelayOrigin('drops.example:8443/path?key=private#token'), 'https://drops.example:8443')
  assert.equal(getTikTokRelayOrigin('http://localhost:3010/'), 'http://localhost:3010')
  for (const invalid of ['', 'http://other.example', 'https://user@drops.example',
    'https://*.example', 'https://example;script-src', 'https://example,other']) {
    assert.equal(getTikTokRelayOrigin(invalid), null)
  }
})

test('only the overlay can frame the current server relay, even after changing servers', async (t) => {
  const rendererDist = await mkdtemp(path.join(tmpdir(), 'memedrop-renderer-'))
  t.after(() => rm(rendererDist, { recursive: true, force: true }))
  await writeFile(path.join(rendererDist, 'index.html'), '<!DOCTYPE html>')
  let server = 'https://first.example/path?key=private'
  const renderer = createRendererServer({ rendererDist, getServerUrl: () => server })
  t.after(renderer.close)
  const localOrigin = await renderer.start()
  let loaded = ''
  const window = { loadURL: async (target: string) => { loaded = target } }
  const policy = async (target: string) => {
    const response = await fetch(target)
    await response.text()
    assert.equal(response.status, 200)
    return response.headers.get('content-security-policy') ?? ''
  }

  renderer.loadView(window, 'overlay')
  assert.equal(new URL(loaded).searchParams.get('tiktokOrigin'), 'https://first.example')
  assert.ok(!loaded.includes('private'))
  const csp = await policy(loaded + '&tiktokOrigin=https://injected.example')
  assert.ok(csp.includes('https://first.example/player/tiktok/'))
  assert.doesNotMatch(csp, /injected|private|www\.tiktok\.com/)

  renderer.loadView(window, 'control')
  assert.doesNotMatch(loaded, /tiktokOrigin/)
  assert.doesNotMatch(await policy(loaded), /first\.example/)
  server = 'https://second.example'
  renderer.loadView(window, 'overlay')
  assert.equal(new URL(loaded).searchParams.get('tiktokOrigin'), server)
  assert.doesNotMatch(await policy(loaded), /first\.example/)
  server = localOrigin
  renderer.loadView(window, 'overlay')
  assert.doesNotMatch(loaded, /tiktokOrigin/)
  assert.doesNotMatch(await policy(loaded), /player\/tiktok/)
})
