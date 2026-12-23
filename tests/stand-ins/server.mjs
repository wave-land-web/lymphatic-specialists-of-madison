// Plays the part of Sanity and Resend during tests, and remembers what it was sent.
//   GET  /seen    what the site saved and emailed
//   POST /reset   forget it all; ?sanity=down makes Sanity refuse to save, and
//                 ?subscriber=<email> makes them someone Sanity already knows
import http from 'node:http'

let seen
let sanityIsDown
let subscriber
const reset = (options = new URLSearchParams()) => {
  seen = { saved: [], emails: [], keys: [] }
  sanityIsDown = options.get('sanity') === 'down'
  const email = options.get('subscriber')
  subscriber = email && { _id: 'private.subscriber', _type: 'user', email, isSubscribed: true }
}
reset()

/** The site's calls arrive as /<original host>/<original path> */
function answer(method, path, body) {
  const [, host, rest] = path.match(/^\/([^/]+)(\/.*)$/) ?? []

  if (host?.endsWith('.sanity.io') && rest.includes('/data/query/')) {
    return { result: subscriber ?? null }
  }

  if (host?.endsWith('.sanity.io') && rest.includes('/data/mutate/')) {
    if (sanityIsDown) return undefined
    const documents = body.mutations.map(({ create, patch }) =>
      patch ? { _id: patch.id, _type: 'user', ...patch.set } : create,
    )
    seen.saved.push(...documents)
    return {
      transactionId: 'test',
      results: documents.map((document) => ({ id: document._id, operation: 'create', document })),
    }
  }

  if (host === 'api.resend.com' && rest === '/emails/batch' && method === 'POST') {
    seen.emails.push(...body)
    return { data: body.map((_, index) => ({ id: `test-${index}` })) }
  }
}

http
  .createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const url = new URL(request.url, 'http://localhost')
    const send = (status, json) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(json))
    }

    if (url.pathname === '/') return send(200, {})
    if (url.pathname === '/seen') return send(200, seen)
    if (url.pathname === '/reset') {
      reset(url.searchParams)
      return send(200, {})
    }

    if (request.headers.authorization) seen.keys.push(request.headers.authorization)
    const text = Buffer.concat(chunks).toString()
    const result = answer(request.method, url.pathname, text ? JSON.parse(text) : undefined)
    // 400, not 500: the Sanity client retries a 500 for a long time
    result ? send(200, result) : send(400, { error: 'The stand-in has no answer for this' })
  })
  .listen(Number(process.env.STAND_IN_PORT), '127.0.0.1')
