import { createId } from '../domain/ids.js'

export async function verifyOperator(pin) {
  const response = await fetch('/api/operators/verify', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => null)

  if (response?.status === 401) return { error: 'operatorInvalidPin' }
  if (response?.status === 429) return { error: 'operatorLocked' }
  if (response?.ok) {
    const result = await response.json().catch(() => null)
    if (result?.role === 'owner' || result?.role === 'staff') return { role: result.role }
  }
  return { error: 'operatorUnavailable' }
}

export class PrintServiceError extends Error {
  constructor(code, message, status) {
    super(message || code)
    this.code = code
    this.status = status
  }
}

export function createPrintAdmin(pin) {
  async function call(path, { method = 'GET', body, headers = {} } = {}) {
    let response
    try {
      response = await fetch(`/api/print/admin/${path}`, {
        method,
        cache: 'no-store',
        headers: { 'X-Admin-Pin': pin, ...(body && !(body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
      })
    } catch {
      throw new PrintServiceError('print_service_unavailable', 'The print service is not reachable.')
    }
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new PrintServiceError(result.code || 'print_service_unavailable', result.message, response.status)
    return result
  }

  return {
    status: () => call('status'),
    printers: (refresh = false) => call(`printers${refresh ? '?refresh=1' : ''}`),
    capabilities: printer => call(`capabilities?printer=${encodeURIComponent(printer)}`),
    saveConfig: config => call('config', { method: 'PUT', body: config }),
    jobs: filter => call(`jobs?filter=${filter}`),
    retry: (id, force = false) => call(`jobs/${id}/retry`, { method: 'POST', body: { force } }),
    cancel: id => call(`jobs/${id}/cancel`, { method: 'POST', body: {} }),
    release: id => call(`jobs/${id}/release`, { method: 'POST', body: {} }),
    confirm: id => call(`jobs/${id}/confirm`, { method: 'POST', body: {} }),
    reprint: (id, requestId = createId()) => call(`jobs/${id}/reprint`, { method: 'POST', body: { requestId } }),
    test: (image, layout, requestId = createId()) => call('test', { method: 'POST', body: image, headers: { 'Content-Type': 'image/png', 'X-Layout': layout, 'X-Request-Id': requestId } }),
  }
}
