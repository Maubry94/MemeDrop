import type { BrowserWindow } from 'electron'
import { createReadStream, statSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { getTikTokRelayOrigin } from '../client/serverUrl.ts'

export type RendererView = 'overlay' | 'control'

const rendererContentSecurityPolicy = (relayOrigin: string | null = null) => [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:",
  "media-src 'self' blob: https: http:",
  "font-src 'self' data:",
  "connect-src 'self'",
  'frame-src https://www.youtube.com https://www.youtube-nocookie.com' +
    (relayOrigin ? ` ${relayOrigin}/player/tiktok/` : ''),
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "worker-src 'none'",
].join('; ')

const rendererSecurityHeaders = {
  'content-security-policy': rendererContentSecurityPolicy(),
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': [
    'camera=()',
    'microphone=()',
    'geolocation=()',
    'display-capture=()',
    'payment=()',
    'usb=()',
    'serial=()',
    'hid=()',
  ].join(', '),
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
} as const

const getContentType = (filePath: string) => {
  const extension = path.extname(filePath).toLowerCase()

  switch (extension) {
    case '.html':
      return 'text/html; charset=utf-8'
    case '.js':
    case '.mjs':
      return 'text/javascript; charset=utf-8'
    case '.css':
      return 'text/css; charset=utf-8'
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.svg':
      return 'image/svg+xml'
    case '.ico':
      return 'image/x-icon'
    case '.json':
      return 'application/json; charset=utf-8'
    default:
      return 'application/octet-stream'
  }
}

const isPathInside = (filePath: string, rootPath: string) => {
  const relativePath = path.relative(rootPath, filePath)
  return Boolean(relativePath) && !relativePath.startsWith('..') && !path.isAbsolute(relativePath)
}

export const createRendererServer = ({
  rendererDist,
  devServerUrl,
  getServerUrl,
}: {
  rendererDist: string
  devServerUrl?: string
  getServerUrl: () => string
}) => {
  let rendererServer: http.Server | null = null
  let rendererServerUrl: string | null = null
  let relayOrigin: string | null = null

  const start = () =>
    new Promise<string>((resolve, reject) => {
      if (rendererServerUrl) {
        resolve(rendererServerUrl)
        return
      }

      rendererServer = http.createServer((request, response) => {
        const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1')
        const encodedPath = requestUrl.pathname === '/' ? '/index.html' : requestUrl.pathname
        let requestedPath: string

        try {
          requestedPath = decodeURIComponent(encodedPath)
        } catch {
          response.writeHead(400, rendererSecurityHeaders)
          response.end()
          return
        }

        const filePath = path.normalize(path.join(rendererDist, requestedPath))

        if (!isPathInside(filePath, rendererDist)) {
          response.writeHead(403, rendererSecurityHeaders)
          response.end()
          return
        }

        try {
          const stat = statSync(filePath)

          if (!stat.isFile()) {
            response.writeHead(404, rendererSecurityHeaders)
            response.end()
            return
          }

          response.writeHead(200, {
            ...rendererSecurityHeaders,
            ...(requestUrl.searchParams.get('view') === 'overlay' && {
              'content-security-policy': rendererContentSecurityPolicy(relayOrigin),
            }),
            'content-type': getContentType(filePath),
          })
          createReadStream(filePath).pipe(response)
        } catch {
          response.writeHead(404, rendererSecurityHeaders)
          response.end()
        }
      })

      rendererServer.once('error', reject)
      rendererServer.listen(0, 'localhost', () => {
        const address = rendererServer?.address()

        if (!address || typeof address === 'string') {
          reject(new Error('Adresse du serveur renderer invalide.'))
          return
        }

        rendererServerUrl = `http://localhost:${address.port}`
        resolve(rendererServerUrl)
      })
    })

  const loadView = (window: Pick<BrowserWindow, 'loadURL'>, view: RendererView) => {
    const rendererUrl = devServerUrl || rendererServerUrl
    if (!rendererUrl) {
      throw new Error('Le serveur renderer MemeDrop n’est pas démarré.')
    }

    const url = new URL(rendererUrl)
    url.searchParams.set('view', view)
    if (view === 'overlay') {
      const origin = getTikTokRelayOrigin(getServerUrl())
      relayOrigin = origin === url.origin ? null : origin
      if (relayOrigin) url.searchParams.set('tiktokOrigin', relayOrigin)
    }
    window.loadURL(url.toString())
  }

  const close = () => {
    rendererServer?.close()
    rendererServer = null
    rendererServerUrl = null
  }

  return {
    start,
    loadView,
    close,
  }
}
