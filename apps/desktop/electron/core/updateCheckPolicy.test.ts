import assert from 'node:assert/strict'
import test from 'node:test'
import type { AppUpdateState } from '../../shared/types.ts'
import { canStartUpdateCheck } from './updateCheckPolicy.ts'

const createState = (overrides: Partial<AppUpdateState> = {}): AppUpdateState => ({
  status: 'not-available',
  currentVersion: '4.0.8',
  availableVersion: null,
  downloadProgress: null,
  errorMessage: null,
  canCheck: true,
  canDownload: false,
  canInstall: false,
  ...overrides,
})

test('allows a later update check once the previous result is idle', () => {
  assert.equal(canStartUpdateCheck(createState({ status: 'idle' })), true)
  assert.equal(canStartUpdateCheck(createState({ status: 'not-available' })), true)
  assert.equal(canStartUpdateCheck(createState({ status: 'error' })), true)
})

test('does not interrupt an update that is already available or in progress', () => {
  assert.equal(canStartUpdateCheck(createState({ status: 'checking' })), false)
  assert.equal(canStartUpdateCheck(createState({ status: 'available' })), false)
  assert.equal(canStartUpdateCheck(createState({ status: 'downloading' })), false)
  assert.equal(canStartUpdateCheck(createState({ status: 'verifying' })), false)
  assert.equal(canStartUpdateCheck(createState({ status: 'downloaded' })), false)
  assert.equal(canStartUpdateCheck(createState({ canCheck: false })), false)
})
