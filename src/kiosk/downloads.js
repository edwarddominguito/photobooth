import { createId } from '../domain/ids.js'

const downloads = new Map()
const lifetime = 10 * 60 * 1000

export function createDownload(blob, reference) {
  const token = createId()
  const filename = `${reference}-strip.png`
  const expiresAt = Date.now() + lifetime
  const url = URL.createObjectURL(blob)
  const share = new URL(window.location.href)
  share.hash = `demo-download/${token}`
  const timer = setTimeout(() => revokeDownload(token), lifetime)
  downloads.set(token, { url, filename, expiresAt, timer })
  return { token, url, filename, expiresAt, qrTarget: share.href }
}

export function lookupDownload(token) {
  const entry = downloads.get(token)
  if (entry && entry.expiresAt > Date.now()) return entry
  revokeDownload(token)
  return null
}

export function revokeDownload(token) {
  const entry = downloads.get(token)
  if (!entry) return
  clearTimeout(entry.timer)
  URL.revokeObjectURL(entry.url)
  downloads.delete(token)
}
