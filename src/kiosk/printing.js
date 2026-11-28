// Kiosk client for the local print service, reached through the same-origin /api/print proxy.
// Every retry for a session reuses its session ID and artwork, so the service never prints a session twice.

// Safe to retry from the kiosk: nothing reached the Windows spooler, or the request is idempotent.
export const retryablePrintFailures = new Set([
  'printer_not_configured', 'printer_not_found', 'printer_offline', 'printer_paused', 'printer_error', 'paper_out', 'paper_jam',
  'door_open', 'ink_out', 'paper_unavailable', 'print_submission_failed', 'print_service_unavailable', 'print_timeout',
])

export const defaultPrintConfig = Object.freeze({ autoPrint: true, layout: 'sheet-4x6', cutGuide: 'ticks', copies: 1 })
const acceptanceTimeoutMs = 120_000

const failure = code => Object.assign(new Error(code), { code })
const pause = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(failure('aborted')) }, { once: true })
})

async function call(path, options = {}) {
  let response
  try {
    response = await fetch(`/api/print/${path}`, { cache: 'no-store', ...options })
  } catch (error) {
    if (options.signal?.aborted) throw failure('aborted')
    throw failure('print_service_unavailable')
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw failure(body?.code || 'print_service_unavailable')
  return body
}

export async function getPrintConfig(signal) {
  try {
    return { ...defaultPrintConfig, ...(await call('config/public', { signal })) }
  } catch (error) {
    if (error.code === 'aborted') throw error
    return null
  }
}

export function getPrintJob(id, token, signal) {
  return call(`jobs/${id}`, { headers: { 'X-Job-Token': token }, signal }).then(body => body.job)
}

function outcome(job) {
  if (job.state === 'held') return { held: true }
  if (job.accepted) return { held: false }
  if (job.state === 'failed') return { failure: job.reason || 'print_submission_failed' }
  if (job.state === 'ambiguous') return { failure: 'print_submission_unknown' }
  if (job.state === 'canceled') return { failure: 'print_canceled' }
  return null
}

// Resolves once the Windows spooler accepted the job, the job is held for the attendant, or it failed.
// Spooler acceptance is not physical printing. The result screen keeps reporting the job status.
export async function sendToPrinter({ image, sessionId, strips, layout, signal, onUpdate }) {
  let created
  try {
    created = await call('jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'image/png', 'X-Session-Id': sessionId, 'X-Strips': String(strips), 'X-Layout': layout },
      body: image,
      signal,
    })
  } catch (error) {
    if (error.code === 'aborted') throw error
    return { failure: error.code === 'idempotency_conflict' ? 'print_submission_unknown' : error.code }
  }
  const { token } = created
  let job = created.job
  onUpdate?.(job)
  const deadline = Date.now() + acceptanceTimeoutMs
  while (!outcome(job)) {
    if (Date.now() > deadline) return { failure: 'print_timeout', job, token }
    await pause(1000, signal)
    try {
      job = await getPrintJob(job.id, token, signal)
      onUpdate?.(job)
    } catch (error) {
      if (error.code === 'aborted') throw error
    }
  }
  return { ...outcome(job), job, token }
}

// Follows an accepted job until it leaves the Windows queue.
// verified: the printer driver reported PRINTED or an attendant confirmed it.
// unverified: Windows finished with the job but the printer gave no completion signal, or the wait ran out.
export async function watchPrintJob({ job, token, signal, onUpdate }) {
  const deadline = Date.now() + Math.min(15 * 60_000, 60_000 + 150_000 * Math.max(1, job.pages ?? 1))
  let current = job
  for (;;) {
    if (current.physical === 'operator_confirmed' || current.state === 'printed' || current.state === 'confirmed') return { outcome: 'verified', job: current }
    if (current.state === 'left_queue') return { outcome: 'unverified', job: current }
    if (current.state === 'held') return { outcome: 'held', job: current }
    if (current.state === 'attention') return { failure: current.reason || 'printer_error', job: current }
    if (current.state === 'failed') return { failure: current.reason || 'print_submission_failed', job: current }
    if (current.state === 'ambiguous') return { failure: 'print_submission_unknown', job: current }
    if (current.state === 'canceled') return { failure: 'print_canceled', job: current }
    if (Date.now() > deadline) return { outcome: 'unverified', job: current }
    await pause(1500, signal)
    try {
      current = await getPrintJob(current.id, token, signal)
      onUpdate?.(current)
    } catch (error) {
      if (error.code === 'aborted') throw error
    }
  }
}
