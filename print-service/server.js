#!/usr/bin/env node
// Kodak local print service. Runs on the Windows mini PC, listens on loopback only and needs no internet access.
import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dataDirectory, loadOperatorPins, serviceHost, servicePort, tokenFile } from './paths.js'
import { PrintStore, acceptedStates, hashToken, layouts, spoolerStates } from './store.js'
import { createWindowsPrinter, dryRunPrinterName } from './windows.js'
import { PrintWorker, serviceError } from './worker.js'

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const maxImageBytes = 15 * 1024 * 1024
const maxJsonBytes = 16 * 1024
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const requestIdPattern = /^[A-Za-z0-9-]{8,64}$/
const dryRun = process.env.KODAK_PRINT_DRY_RUN === '1'
const { owner: adminPin } = loadOperatorPins()
const allowedHosts = new Set([`127.0.0.1:${servicePort}`, `localhost:${servicePort}`])

const digestOf = value => createHash('sha256').update(value).digest()
const sameSecret = (a, b) => timingSafeEqual(digestOf(String(a ?? '')), digestOf(String(b ?? '')))

async function loadServiceToken() {
  const path = tokenFile()
  try {
    const token = (await readFile(path, 'utf8')).trim()
    if (/^[a-f0-9]{64}$/.test(token)) return token
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const { randomBytes } = await import('node:crypto')
  const token = randomBytes(32).toString('hex')
  await writeFile(path, token, { mode: 0o600 })
  return token
}

function respond(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  response.end(JSON.stringify(body))
}

async function readBody(request, limit) {
  const declared = Number(request.headers['content-length'] ?? 0)
  if (declared > limit) throw serviceError(413, 'payload_too_large')
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw serviceError(413, 'payload_too_large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

async function readJson(request) {
  const body = await readBody(request, maxJsonBytes)
  if (!body.length) return {}
  try {
    const value = JSON.parse(body.toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  throw serviceError(400, 'invalid_json')
}

function validatePng(image, layout) {
  const { width, height } = layouts[layout]
  if (image.length < 33 || !image.subarray(0, 8).equals(pngSignature) || image.toString('ascii', 12, 16) !== 'IHDR' ||
    image.readUInt32BE(16) !== width || image.readUInt32BE(20) !== height) {
    throw serviceError(400, 'invalid_print_sheet', `The ${layout} layout needs a ${width}x${height} PNG.`)
  }
}

function publicJob(job) {
  return {
    id: job.id, reference: job.reference, state: job.state, reason: job.reason, pages: job.pages, layout: job.layout,
    accepted: acceptedStates.has(job.state), inWindowsQueue: spoolerStates.has(job.state), physical: job.physical,
    windowsStatus: job.windowsStatus ?? null,
  }
}

function adminJob(job) {
  const { tokenHashes, digest, idempotencyKey, ...rest } = job
  return rest
}

// Five wrong PINs lock administrative routes for one minute.
const pinGuard = { failures: 0, lockedUntil: 0 }
function requireAdmin(request) {
  if (!adminPin) throw serviceError(503, 'admin_pin_unconfigured', 'Set KODAK_ADMIN_PIN to enable printer administration.')
  if (Date.now() < pinGuard.lockedUntil) throw serviceError(429, 'admin_locked', 'Too many wrong PINs. Wait one minute.')
  if (!sameSecret(request.headers['x-admin-pin'], adminPin)) {
    pinGuard.failures += 1
    if (pinGuard.failures >= 5) {
      pinGuard.failures = 0
      pinGuard.lockedUntil = Date.now() + 60_000
    }
    throw serviceError(401, 'admin_pin_required', 'Enter the print service administrator PIN.')
  }
  pinGuard.failures = 0
}

async function main() {
  const directory = dataDirectory()
  await mkdir(directory, { recursive: true })
  const serviceToken = await loadServiceToken()
  const store = new PrintStore(directory)
  await store.open()
  const windows = createWindowsPrinter({ dryRun, dataDir: directory })
  const worker = new PrintWorker(store, windows, { dryRun })
  await worker.start()

  async function status() {
    const printer = await worker.resolvePrinter().catch(error => ({ name: null, info: null, error: error.message }))
    const counts = {}
    for (const job of store.jobs) counts[job.state] = (counts[job.state] ?? 0) + 1
    return {
      service: { dryRun, dataDirectory: directory, platform: process.platform },
      config: store.config,
      printer: { name: printer.name, autoDetected: printer.autoDetected, installed: Boolean(printer.info), driver: printer.info?.driver ?? null, port: printer.info?.port ?? null, status: printer.info?.status ?? { ready: false, reason: printer.name ? 'printer_not_found' : 'printer_not_configured' } },
      counts,
    }
  }

  async function route(request, response, url) {
    const path = url.pathname
    const method = request.method

    if (method === 'GET' && path === '/v1/health') return respond(response, 200, { ok: true, dryRun })
    if (method === 'GET' && path === '/v1/config/public') {
      const { autoPrint, layout, cutGuide, copies } = store.config
      return respond(response, 200, { autoPrint, layout, cutGuide, copies })
    }

    if (method === 'POST' && path === '/v1/jobs') {
      const sessionId = request.headers['x-session-id']
      const layout = request.headers['x-layout']
      const strips = Number(request.headers['x-strips'])
      if (!uuid.test(sessionId ?? '') || !Object.hasOwn(layouts, layout ?? '') || !Number.isInteger(strips) || strips < 1 || strips > 300 ||
        request.headers['content-type'] !== 'image/png') {
        throw serviceError(400, 'invalid_print_sheet', 'Missing session, layout, strip count or PNG content type.')
      }
      const image = await readBody(request, maxImageBytes)
      validatePng(image, layout)
      const digest = createHash('sha256').update(`${layout}:${strips}:`).update(image).digest('hex')
      const job = await worker.createSessionJob({ sessionId, strips, layout, image, digest })
      const token = await store.addToken(job)
      return respond(response, 200, { job: publicJob(job), token })
    }

    const kioskJob = path.match(/^\/v1\/jobs\/([a-f0-9-]{36})$/)
    if (method === 'GET' && kioskJob) {
      const job = store.find(kioskJob[1])
      const token = request.headers['x-job-token']
      if (!job || typeof token !== 'string' || !(job.tokenHashes ?? []).includes(hashToken(token))) throw serviceError(404, 'job_not_found')
      return respond(response, 200, { job: publicJob(job) })
    }

    if (!path.startsWith('/v1/admin/')) throw serviceError(404, 'not_found')
    requireAdmin(request)

    if (method === 'GET' && path === '/v1/admin/status') return respond(response, 200, await status())
    if (method === 'GET' && path === '/v1/admin/printers') {
      return respond(response, 200, { printers: await worker.printers(url.searchParams.get('refresh') === '1'), dryRunPrinter: dryRun ? dryRunPrinterName : null })
    }
    if (method === 'GET' && path === '/v1/admin/capabilities') {
      const name = url.searchParams.get('printer') || (await worker.resolvePrinter()).name
      if (!name) throw serviceError(404, 'printer_not_configured')
      try {
        return respond(response, 200, await windows.capabilities(name))
      } catch {
        throw serviceError(404, 'printer_not_found', 'Windows could not read that printer’s capabilities.')
      }
    }
    if (method === 'PUT' && path === '/v1/admin/config') {
      const config = await store.saveConfig(await readJson(request))
      worker.printerCache = null
      return respond(response, 200, { config })
    }
    if (method === 'GET' && path === '/v1/admin/jobs') {
      const filter = url.searchParams.get('filter') || 'all'
      const groups = {
        pending: job => ['queued', 'held', 'submitting', 'spooled', 'printing', 'attention'].includes(job.state),
        failed: job => ['failed', 'ambiguous'].includes(job.state),
        history: () => true,
        all: () => true,
      }
      const matches = groups[filter] ?? groups.all
      return respond(response, 200, { jobs: store.jobs.filter(matches).slice(-300).reverse().map(adminJob) })
    }
    if (method === 'POST' && path === '/v1/admin/test') {
      const layout = request.headers['x-layout']
      const requestId = request.headers['x-request-id']
      if (!Object.hasOwn(layouts, layout ?? '') || !requestIdPattern.test(requestId ?? '') || request.headers['content-type'] !== 'image/png') {
        throw serviceError(400, 'invalid_print_sheet')
      }
      const image = await readBody(request, maxImageBytes)
      validatePng(image, layout)
      return respond(response, 200, { job: adminJob(await worker.createTestJob({ image, layout, requestId })) })
    }
    const action = path.match(/^\/v1\/admin\/jobs\/([a-f0-9-]{36})\/(retry|cancel|release|reprint|confirm)$/)
    if (method === 'POST' && action) {
      const [, id, verb] = action
      const body = await readJson(request)
      let job
      if (verb === 'retry') job = await worker.retry(id, { force: body.force === true })
      else if (verb === 'cancel') job = await worker.cancel(id)
      else if (verb === 'release') job = await worker.release(id)
      else if (verb === 'confirm') job = await worker.confirm(id)
      else {
        if (!requestIdPattern.test(body.requestId ?? '')) throw serviceError(400, 'request_id_required')
        job = await worker.reprint(id, body.requestId)
      }
      return respond(response, 200, { job: adminJob(job) })
    }
    throw serviceError(404, 'not_found')
  }

  const server = createServer(async (request, response) => {
    try {
      // Reject DNS-rebinding hosts, direct browser calls (which always send Origin) and anything without the service token.
      if (!allowedHosts.has(request.headers.host ?? '')) throw serviceError(403, 'forbidden_host')
      if (request.headers.origin) throw serviceError(403, 'browser_requests_not_allowed')
      const auth = request.headers.authorization ?? ''
      if (!sameSecret(auth.startsWith('Bearer ') ? auth.slice(7) : '', serviceToken)) throw serviceError(401, 'service_token_required')
      await route(request, response, new URL(request.url, `http://${request.headers.host}`))
    } catch (error) {
      if (!error.status) console.error('[print-service]', error)
      if (!response.headersSent) respond(response, error.status ?? 500, { code: error.code ?? 'print_service_error', message: error.status ? error.message : 'Unexpected print service error.' })
    }
  })
  server.requestTimeout = 120_000
  server.listen(servicePort, serviceHost, () => {
    console.log(`[print-service] Listening on http://${serviceHost}:${servicePort} (data: ${directory})${dryRun ? ' in DRY RUN mode' : ''}`)
    if (!adminPin) console.warn('[print-service] Set KODAK_ADMIN_PIN to enable printer administration.')
  })
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? `[print-service] Port ${servicePort} is already in use. Is another print service running?` : error)
    process.exit(1)
  })

  const shutdown = () => {
    worker.stop()
    server.close(() => store.writing.finally(() => process.exit(0)))
    setTimeout(() => process.exit(0), 3000).unref()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch(error => {
  console.error('[print-service] Failed to start.', error)
  process.exit(1)
})
