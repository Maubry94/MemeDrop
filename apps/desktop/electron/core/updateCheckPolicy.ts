import type { AppUpdateState } from '../../shared/types'

export const PERIODIC_UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000

const BUSY_UPDATE_STATUSES = new Set<AppUpdateState['status']>([
  'checking',
  'available',
  'downloading',
  'verifying',
  'downloaded',
])

export const canStartUpdateCheck = (state: AppUpdateState) =>
  state.canCheck && !BUSY_UPDATE_STATUSES.has(state.status)
