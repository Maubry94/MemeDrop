const PLAYER_ORIGIN = 'https://www.tiktok.com'
const MAX_IMAGE_INDEX = 999
const MAX_TIME_SECONDS = 24 * 60 * 60

export function getDesktopOrigin(referrer: string) {
  // strict-origin-when-cross-origin sends only the renderer origin and a slash.
  if (!/^http:\/\/(?:localhost:[1-9]\d{0,4}|127\.0\.0\.1:5173|\[::1\]:5173)\/$/.test(referrer)) {
    return null
  }
  if (!URL.canParse(referrer)) return null
  return new URL(referrer).origin
}

export function getTikTokPlayerUrl(hash: string) {
  if (!/^#\d{10,30}$/.test(hash)) return null
  const params = new URLSearchParams({
    autoplay: '1',
    closed_caption: '0',
    controls: '0',
    description: '0',
    loop: '0',
    music_info: '0',
    native_context_menu: '0',
    rel: '0',
  })
  return `${PLAYER_ORIGIN}/player/v1/${hash.slice(1)}?${params}`
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && value >= min && value <= max

const isIndex = (value: unknown, max: number) =>
  inRange(value, 0, max) && Number.isInteger(value)

function message(type: string, value?: unknown) {
  return value === undefined
    ? { 'x-tiktok-player': true, type }
    : { 'x-tiktok-player': true, type, value }
}

function numericEvent(type: string, value: unknown, keys: string[], max: number) {
  if (isIndex(value, max)) return message(type, value)
  if (isRecord(value)) {
    for (const key of keys) {
      if (isIndex(value[key], max)) return message(type, { [key]: value[key] })
    }
  }
  return null
}

// Rebuild each payload: never forward the original object, URLs or arbitrary metadata.
function playerEvent(type: unknown, value: unknown) {
  switch (type) {
    case 'onPlayerReady':
      return message(type)
    case 'onPlayerError':
      return numericEvent(type, value, ['code', 'errorCode'], 65_535)
    case 'onStateChange':
      return inRange(value, -1, 3) && Number.isInteger(value) ? message(type, value) : null
    case 'onCurrentTime':
      if (!isRecord(value)) return null
      return inRange(value.currentTime, 0, MAX_TIME_SECONDS) && inRange(value.duration, 0, MAX_TIME_SECONDS)
        ? message(type, { currentTime: value.currentTime, duration: value.duration })
        : null
    case 'onImageChange':
      return numericEvent(type, value, ['currentImage', 'currentImageIndex', 'imageIndex', 'index'], MAX_IMAGE_INDEX)
    case 'onVolumeChange':
      return inRange(value, 0, 100) ? message(type, value) : null
    case 'onMute':
      return typeof value === 'boolean' ? message(type, value) : null
    default:
      return null
  }
}

function desktopCommand(type: unknown, value: unknown) {
  switch (type) {
    case 'play':
    case 'pause':
    case 'mute':
    case 'unMute':
      return value === undefined ? message(type) : null
    case 'navigateTo':
      return isIndex(value, MAX_IMAGE_INDEX) ? message(type, value) : null
    default:
      return null
  }
}

export function createTikTokRelay(parentOrigin: string, desktop: Window, player: Window) {
  return ({ source, origin, data }: MessageEvent<unknown>) => {
    if (!isRecord(data) || data['x-tiktok-player'] !== true) return
    if (source === desktop && origin === parentOrigin) {
      const command = desktopCommand(data.type, data.value)
      if (command) player.postMessage(command, PLAYER_ORIGIN)
    } else if (source === player && origin === PLAYER_ORIGIN) {
      const event = playerEvent(data.type, data.value)
      if (event) desktop.postMessage(event, parentOrigin)
    }
  }
}
