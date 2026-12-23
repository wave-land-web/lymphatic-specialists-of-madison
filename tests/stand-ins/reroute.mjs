// Loaded into the site's server during tests. Every request that would leave this
// computer goes to the stand-in (server.mjs) instead. If one finds another way out, it
// fails, so a test can never email anyone or write to the real Sanity project.
import http from 'node:http'
import https from 'node:https'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import net from 'node:net'

const PORT = process.env.STAND_IN_PORT
const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '::'])
const isLocal = (host) => !host || LOCAL.has(host.replace(/^\[|\]$/g, ''))
const standIn = (url) => `http://127.0.0.1:${PORT}/${url.host}${url.pathname}${url.search}`

const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init)
  const url = new URL(request.url)
  if (!url.protocol.startsWith('http') || isLocal(url.hostname)) return realFetch(input, init)
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  return realFetch(standIn(url), {
    method: request.method,
    headers: request.headers,
    body: hasBody ? await request.arrayBuffer() : undefined,
  })
}

// The Sanity client brings its own fetch, from undici by way of get-it. It has to be
// swapped here, before the client loads and keeps a copy.
const require = createRequire(import.meta.url)
createRequire(require.resolve('get-it'))('undici').fetch = globalThis.fetch

const realRequest = http.request
for (const [module, protocol] of [
  [http, 'http:'],
  [https, 'https:'],
]) {
  const original = module.request
  module.request = (...args) => {
    const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined
    const [first, second] = args
    const fromUrl = typeof first === 'string' || first instanceof URL ? new URL(first) : undefined
    const options = { ...(fromUrl ? second : first) }
    const host = options.hostname ?? options.host ?? fromUrl?.hostname
    if (options.socketPath || isLocal(host)) return original(...args, callback)

    const path = options.path ?? `${fromUrl?.pathname ?? '/'}${fromUrl?.search ?? ''}`
    const url = new URL(path, `${protocol}//${host}`)
    const { method, headers, timeout, signal } = options
    return realRequest(standIn(url), { method, headers, timeout, signal }, callback)
  }
  module.get = (...args) => {
    const request = module.request(...args)
    request.end()
    return request
  }
}
syncBuiltinESMExports()

const realConnect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof options === 'object' ? options.host : args[1]
  if (typeof host === 'string' && !isLocal(host)) {
    throw new Error(`Tests can't reach the internet, and something tried ${host}`)
  }
  return realConnect.apply(this, args)
}
