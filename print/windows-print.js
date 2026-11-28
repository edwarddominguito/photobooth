import { createHash, timingSafeEqual } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { readFile } from 'node:fs/promises'
import { loadOperatorPins, serviceHost, servicePort, tokenFile } from '../print-service/paths.js'

// Same-origin proxy from the booth page to the local print service (print-service/server.js).
// The service token stays in this Node process. The browser never sees it.
const prefix = '/api/print/'
const operatorPath = '/api/operators/verify'
const forwarded = ['content-type', 'content-length', 'x-session-id', 'x-layout', 'x-strips', 'x-job-token', 'x-admin-pin', 'x-request-id']
let cachedToken = null

function isLocalRequest(request) {
  const { host, origin } = request.headers
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)) return false
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host ?? '')) return false
  // Browsers omit Origin on some same-origin GETs, so fall back to Fetch Metadata.
  return origin ? origin === `http://${host}` : request.headers['sec-fetch-site'] === 'same-origin'
}

function respond(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

async function serviceToken(refresh) {
  if (!cachedToken || refresh) cachedToken = (await readFile(tokenFile(), 'utf8')).trim()
  return cachedToken
}

function forward(request, path, token, body) {
  return new Promise((resolve, reject) => {
    const headers = { host: `127.0.0.1:${servicePort}`, authorization: `Bearer ${token}` }
    for (const name of forwarded) if (request.headers[name] !== undefined) headers[name] = request.headers[name]
    if (body) headers['content-length'] = String(body.length)
    const upstream = httpRequest({ host: serviceHost, port: servicePort, method: request.method, path, headers, timeout: 120_000 }, resolve)
    upstream.on('timeout', () => upstream.destroy(new Error('Print service timed out.')))
    upstream.on('error', reject)
    upstream.end(body)
  })
}

async function readBody(request, limit = Infinity) {
  const chunks = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) {
      request.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

const digest = value => createHash('sha256').update(value).digest()

function operatorVerification() {
  const pins = loadOperatorPins()
  const owner = pins.owner && digest(pins.owner)
  const staff = pins.staff && digest(pins.staff)
  let failures = 0
  let lockedUntil = 0

  return async function verifyOperator(request, response) {
    if (!isLocalRequest(request)) return respond(response, 403, { code: 'operator_request_forbidden' })
    if (request.method !== 'POST') return respond(response, 405, { code: 'method_not_allowed' })
    if (!owner && !staff) return respond(response, 503, { code: 'operator_pin_unconfigured' })
    if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return respond(response, 400, { code: 'invalid_operator_request' })
    }
    let pin
    try {
      const body = await readBody(request, 1024)
      if (!body) return respond(response, 413, { code: 'payload_too_large' })
      pin = JSON.parse(body.toString('utf8'))?.pin
    } catch {
      return respond(response, 400, { code: 'invalid_operator_request' })
    }
    if (Date.now() < lockedUntil) return respond(response, 429, { code: 'operator_locked' })
    if (typeof pin !== 'string' || !pin.trim() || pin.length > 32) {
      return respond(response, 400, { code: 'invalid_operator_request' })
    }
    const offered = digest(pin.trim())
    const ownerMatches = owner && timingSafeEqual(offered, owner)
    const staffMatches = staff && timingSafeEqual(offered, staff)
    if (ownerMatches || staffMatches) {
      failures = 0
      return respond(response, 200, { role: ownerMatches ? 'owner' : 'staff' })
    }
    failures += 1
    if (failures >= 5) {
      failures = 0
      lockedUntil = Date.now() + 60_000
    }
    return respond(response, 401, { code: 'invalid_operator_pin' })
  }
}

export function windowsPrint() {
  function configure(server) {
    const verifyOperator = operatorVerification()
    server.middlewares.use(async (request, response, next) => {
      if (request.url === operatorPath) return verifyOperator(request, response)
      if (!request.url?.startsWith(prefix)) return next()
      if (!isLocalRequest(request)) return respond(response, 403, { code: 'print_service_unavailable' })
      const path = `/v1/${request.url.slice(prefix.length)}`
      try {
        const body = ['POST', 'PUT'].includes(request.method) ? await readBody(request) : undefined
        let upstream = await forward(request, path, await serviceToken(false), body)
        if (upstream.statusCode === 401 && !request.headers['x-admin-pin']) {
          // The service may have been reinstalled with a new token.
          upstream.resume()
          upstream = await forward(request, path, await serviceToken(true), body)
        }
        response.writeHead(upstream.statusCode, { 'Content-Type': upstream.headers['content-type'] ?? 'application/json', 'Cache-Control': 'no-store' })
        upstream.pipe(response)
      } catch (error) {
        console.error('[Kodak printing] The local print service is unreachable. Start it with "npm.cmd run print-service".', error.code ?? error.message)
        if (!response.headersSent) respond(response, 503, { code: 'print_service_unavailable' })
      }
    })
  }

  return { name: 'kodak-print-service-proxy', configureServer: configure, configurePreviewServer: configure }
}
