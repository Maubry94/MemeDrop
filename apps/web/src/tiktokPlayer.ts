import { createTikTokRelay, getDesktopOrigin, getTikTokPlayerUrl } from './lib/tiktokRelay'

const frame = document.querySelector('iframe')
const parentOrigin = getDesktopOrigin(document.referrer)
const playerUrl = getTikTokPlayerUrl(window.location.hash)

if (
  frame?.contentWindow &&
  parentOrigin &&
  playerUrl &&
  window.parent !== window &&
  window.parent === window.top
) {
  window.addEventListener('message', createTikTokRelay(parentOrigin, window.parent, frame.contentWindow))
  frame.src = playerUrl
}
