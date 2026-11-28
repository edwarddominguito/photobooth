import { useSyncExternalStore } from 'react'
import { defaultBusinessName, defaultFrame, initialFrames, initialPackages, initialSettings } from './catalog.js'
import { createPrintJob, mockPayments, mockPrinter } from './adapters.js'
import { createId } from './ids.js'
import { boothError, normalizeFrame, normalizePackage, normalizePromotion, normalizeSettings } from './validation.js'

const storageKey = 'pitik.phase1.v1' // Preserve existing kiosk settings and history.
const schemaVersion = 4
const legacyFrameIds = new Set(['classic', 'burgundy', 'noir', 'sunset'])
const paymentStatuses = ['pending', 'confirmed', 'rejected']
const printStatuses = ['queued', 'completed', 'failed']
// held: the local print service accepted the job but automatic printing is off, so an attendant releases it.
const windowsPrintStatuses = ['queued', 'submitted', 'held']
const paymentMethods = ['demo', 'cash', 'gcash', 'instapay']
const transitions = {
  awaiting_payment: ['styling', 'canceled', 'recovery'],
  styling: ['ready', 'recovery'],
  ready: ['styling', 'capturing', 'recovery'],
  capturing: ['ready', 'review', 'recovery'],
  review: ['ready', 'capturing', 'processing', 'recovery'],
  processing: ['review', 'fulfilling', 'complete', 'recovery'],
  fulfilling: ['complete', 'recovery'],
  complete: [],
  canceled: [],
  recovery: ['styling', 'fulfilling', 'complete'],
}

const initialState = {
  version: schemaVersion,
  packages: initialPackages,
  frames: initialFrames,
  promotions: [],
  settings: initialSettings,
  sessions: [],
  payments: [],
  printJobs: [],
}

function invalidBackup() {
  return boothError('Select a valid Kodak prototype backup.', 'Pagpili og balidong Kodak prototype backup.', 'invalid_backup')
}

function isDate(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function requireRecords(items, check) {
  if (!Array.isArray(items) || !items.every(item => item && typeof item.id === 'string' && item.id.length > 0 && item.id === item.id.trim() && check(item))) throw invalidBackup()
  if (new Set(items.map(item => item.id)).size !== items.length) throw invalidBackup()
  return items
}

function fields(record, names) {
  return Object.fromEntries(names.filter(name => Object.hasOwn(record, name)).map(name => [name, record[name]]))
}

function migrateFrames(snapshot) {
  const frames = snapshot.frames.filter(frame => !legacyFrameIds.has(frame.id))
  if (!frames.some(frame => frame.id === defaultFrame.id)) frames.unshift(defaultFrame)

  const sessions = snapshot.sessions.map(session => (
    !['complete', 'canceled'].includes(session.status) && legacyFrameIds.has(session.frameId)
      ? { ...session, frameId: defaultFrame.id }
      : session
  ))
  return { ...snapshot, frames, sessions }
}

function readSnapshot(value) {
  if (![1, 2, 3, schemaVersion].includes(value?.version) || !value.settings || typeof value.settings !== 'object' || Array.isArray(value.settings)) throw invalidBackup()
  const packages = requireRecords(value.packages, () => true).map(item => normalizePackage(item, item.id))
  const frames = requireRecords(value.frames, () => true).map(item => normalizeFrame(item, item.id))
  const promotions = requireRecords(value.promotions, () => true).map(item => normalizePromotion(item, item.id))
  const sessions = requireRecords(value.sessions, item => (
    Object.hasOwn(transitions, item.status) && isDate(item.createdAt) && typeof item.reference === 'string' &&
    typeof item.plan?.name?.en === 'string' && typeof item.plan?.name?.ceb === 'string' && [4, 6].includes(item.plan.shots) &&
    Number.isSafeInteger(item.plan.priceCents) && Number.isSafeInteger(item.plan.strips) && Number.isSafeInteger(item.plan.retakes) &&
    (item.completedAt == null || isDate(item.completedAt))
  )).map(item => ({
    ...fields(item, ['id', 'reference', 'locale', 'status', 'createdAt', 'updatedAt', 'completedAt', 'failureReason', 'retakesUsed', 'frameId', 'filter']),
    plan: {
      ...fields(item.plan, ['packageId', 'priceCents', 'subtotalCents', 'discountCents', 'promoCode', 'strips', 'digital', 'shots', 'retakes', 'addOnQuantity']),
      name: fields(item.plan.name, ['en', 'ceb']),
    },
  }))
  const sessionIds = new Set(sessions.map(item => item.id))
  const payments = requireRecords(value.payments, item => (
    sessionIds.has(item.sessionId) && paymentMethods.includes(item.method) && paymentStatuses.includes(item.status) && isDate(item.createdAt) &&
    typeof item.reference === 'string' && Number.isSafeInteger(item.amountCents) && (item.confirmedAt == null || isDate(item.confirmedAt))
  )).map(item => fields(item, ['id', 'sessionId', 'reference', 'status', 'method', 'amountCents', 'createdAt', 'confirmedAt', 'code', 'codeRedeemedAt']))
  const printJobs = requireRecords(value.printJobs, item => (
    sessionIds.has(item.sessionId) && validPrintStatus(item) && isDate(item.createdAt) &&
    typeof item.reference === 'string' && Number.isSafeInteger(item.sheets) && item.sheets > 0 &&
    Number.isSafeInteger(item.costCents) && item.costCents >= 0
  )).map(item => fields(item, ['id', 'sessionId', 'reference', 'sheets', 'kind', 'mode', 'status', 'reason', 'uncut', 'costCents', 'createdAt', 'updatedAt', 'submittedAt', 'completedAt']))

  const settings = normalizeSettings(value.settings)
  if (value.version === 1 && settings.businessName === 'PITIK') settings.businessName = defaultBusinessName

  const snapshot = { version: schemaVersion, settings, packages, frames, promotions, sessions, payments, printJobs }
  return value.version < 3 ? migrateFrames(snapshot) : snapshot
}

function validPrintStatus(job) {
  if (job.mode === 'windows') {
    return windowsPrintStatuses.includes(job.status) && (job.status !== 'submitted' || isDate(job.submittedAt))
  }
  return (job.mode === undefined || job.mode === 'mock') && printStatuses.includes(job.status)
}

function markInterrupted(snapshot) {
  const interrupted = new Set(['styling', 'ready', 'capturing', 'review', 'processing', 'fulfilling'])
  const changedAt = new Date().toISOString()
  return {
    ...snapshot,
    sessions: snapshot.sessions.map(session => interrupted.has(session.status)
      ? { ...session, status: 'recovery', updatedAt: changedAt, failureReason: 'interrupted' }
      : session),
  }
}

function loadState() {
  try {
    const saved = globalThis.localStorage?.getItem(storageKey)
    return saved ? markInterrupted(readSnapshot(JSON.parse(saved))) : initialState
  } catch {
    return initialState
  }
}

let data = loadState()
const listeners = new Set()

function commit(next) {
  try {
    globalThis.localStorage?.setItem(storageKey, JSON.stringify(next))
  } catch {
    throw boothError('The browser could not save this change.', 'Dili ma-save sa browser kini nga kausaban.', 'storage_error')
  }
  data = next
  listeners.forEach(listener => listener())
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return data
}

function now() {
  return new Date().toISOString()
}

function replace(records, updated) {
  return records.map(record => record.id === updated.id ? updated : record)
}

function requireSession(id) {
  const session = data.sessions.find(item => item.id === id)
  if (!session) throw boothError('Session not found.', 'Wala makita ang sesyon.', 'session_missing')
  return session
}

function requirePayment(reference) {
  const payment = data.payments.find(item => item.reference === reference || item.id === reference)
  if (!payment) throw boothError('Payment reference not found.', 'Wala makita ang reference sa bayad.', 'payment_missing')
  return payment
}

function createCode() {
  const characters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const random = globalThis.crypto.getRandomValues(new Uint8Array(6))
  const code = Array.from(random, item => characters[item % characters.length]).join('')
  return data.payments.some(payment => payment.code === code) ? createCode() : code
}

function quote({ packageId, addOnQuantity = 0, promoCode = '' }) {
  const selected = data.packages.find(item => item.id === packageId && item.enabled && !item.addOn)
  if (!selected) throw boothError('Choose an available package.', 'Pagpili og available nga package.', 'package_unavailable')
  const addOn = data.packages.find(item => item.enabled && item.addOn)
  const quantity = Number(addOnQuantity)
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 10 || (quantity > 0 && !addOn)) {
    throw boothError('Choose an available add-on quantity.', 'Pagpili og available nga gidaghanon sa add-on.', 'addon_unavailable')
  }

  const code = promoCode.trim().toUpperCase()
  const promo = data.promotions.find(item => item.enabled && item.code === code)
  if (code && !promo) throw boothError('That promo code is unavailable.', 'Dili available ang promo code.', 'promo_unavailable')
  const subtotalCents = selected.priceCents + (addOn?.priceCents ?? 0) * quantity
  const discountCents = promo?.type === 'percent'
    ? Math.round(subtotalCents * promo.value / 100)
    : Math.min(subtotalCents, promo?.value ?? 0)

  return {
    packageId: selected.id,
    name: { ...selected.name },
    priceCents: subtotalCents - discountCents,
    subtotalCents,
    discountCents,
    promoCode: promo?.code ?? null,
    strips: selected.strips + (addOn?.strips ?? 0) * quantity,
    digital: selected.digital || (quantity > 0 && addOn.digital),
    shots: selected.shots,
    retakes: selected.retakes,
    addOnQuantity: quantity,
  }
}

function startSession({ packageId, addOnQuantity, promoCode, locale = 'en' }) {
  if (data.settings.maintenance) throw boothError('The booth is under maintenance.', 'Gi-maintain pa ang booth.', 'maintenance')
  const id = createId()
  const createdAt = now()
  const session = {
    id,
    reference: `${defaultBusinessName.toUpperCase()}-${id.slice(0, 10).toUpperCase()}`,
    plan: quote({ packageId, addOnQuantity, promoCode }),
    locale: locale === 'ceb' ? 'ceb' : 'en',
    status: 'awaiting_payment',
    createdAt,
    updatedAt: createdAt,
    completedAt: null,
    failureReason: null,
    retakesUsed: 0,
  }
  commit({ ...data, sessions: [...data.sessions, session] })
  return session
}

function requestPayment(sessionId, method) {
  const session = requireSession(sessionId)
  const existing = data.payments.find(item => item.sessionId === sessionId && item.status === 'confirmed')
  if (existing) return existing
  if (method === 'simulated') method = 'demo'
  if (session.status !== 'awaiting_payment' || !paymentMethods.includes(method)) {
    throw boothError('Payment cannot be requested for this session.', 'Dili makapangayo og bayad alang niini nga sesyon.', 'payment_invalid')
  }
  const pending = data.payments.find(item => item.sessionId === sessionId && item.status === 'pending')
  if (pending?.method === method) return pending
  const createdAt = now()
  const payment = mockPayments.request({ id: createId(), sessionId, method, amountCents: session.plan.priceCents, createdAt })
  const previous = pending ? replace(data.payments, { ...pending, status: 'rejected' }) : data.payments
  commit({ ...data, payments: [...previous, payment] })
  return payment
}

function confirmPayment(reference) {
  const payment = requirePayment(reference)
  const session = requireSession(payment.sessionId)
  if (payment.status === 'confirmed') return payment
  if (payment.status !== 'pending' || session.status !== 'awaiting_payment') {
    throw boothError('This payment is no longer pending.', 'Dili na pending kini nga bayad.', 'payment_invalid')
  }
  const confirmed = mockPayments.confirm(payment, createCode(), now())
  commit({ ...data, payments: replace(data.payments, confirmed) })
  return confirmed
}

function rejectPayment(reference) {
  const payment = requirePayment(reference)
  if (payment.status === 'rejected') return payment
  if (payment.status !== 'pending') throw boothError('Only pending payments can be declined.', 'Pending nga bayad ra ang mahimong balibaran.', 'payment_invalid')
  const rejected = { ...payment, status: 'rejected' }
  commit({ ...data, payments: replace(data.payments, rejected) })
  return rejected
}

function redeemCode(code, expectedSessionId) {
  if (data.settings.maintenance) throw boothError('The booth is under maintenance.', 'Gi-maintain pa ang booth.', 'maintenance')
  const normalized = String(code ?? '').trim().toUpperCase()
  const payment = data.payments.find(item => (
    item.code === normalized && item.status === 'confirmed' && !item.codeRedeemedAt &&
    (!expectedSessionId || item.sessionId === expectedSessionId)
  ))
  const prior = payment && data.sessions.find(item => item.id === payment.sessionId)
  if (!prior || !['awaiting_payment', 'recovery'].includes(prior.status)) {
    throw boothError('Enter an unused access code.', 'Isulat ang access code nga wala pa magamit.', 'code_invalid')
  }
  const redeemedAt = now()
  const session = { ...prior, status: 'styling', updatedAt: redeemedAt, failureReason: null }
  commit({
    ...data,
    sessions: replace(data.sessions, session),
    payments: replace(data.payments, { ...payment, codeRedeemedAt: redeemedAt }),
  })
  return session
}

function recoverSession(id) {
  const session = requireSession(id)
  const payment = data.payments.find(item => item.sessionId === id && item.status === 'confirmed')
  if (session.status !== 'recovery' || !payment) {
    throw boothError('This session is not ready for recovery.', 'Dili pa andam bawion kini nga sesyon.', 'recovery_unavailable')
  }
  if (!payment.codeRedeemedAt && payment.code) return payment.code
  const code = createCode()
  commit({ ...data, payments: replace(data.payments, { ...payment, code, codeRedeemedAt: null }) })
  return code
}

function setSessionStatus(id, status, patch = {}) {
  const previous = requireSession(id)
  if (status !== previous.status && !transitions[previous.status].includes(status)) {
    throw boothError('That session step is unavailable.', 'Dili available kana nga lakang.', 'session_transition')
  }
  const payment = data.payments.find(item => item.sessionId === id && item.status === 'confirmed')
  if ((status === 'styling' && ['awaiting_payment', 'recovery'].includes(previous.status)) ||
      (status === 'canceled' && payment) || (status === 'recovery' && !payment)) {
    throw boothError('Use the access code or maintenance recovery for this paid session.', 'Gamita ang access code o maintenance recovery sa nabayran nga sesyon.', 'session_transition')
  }
  if (status === 'complete' && previous.plan.strips) {
    const jobs = data.printJobs.filter(job => job.sessionId === id)
    const windowsJob = jobs.find(job => job.mode === 'windows')
    const printReady = windowsJob ? ['submitted', 'held'].includes(windowsJob.status) : jobs.some(job => job.status === 'completed')
    if (!printReady) throw boothError('The print job is still pending.', 'Pending pa ang pag-imprinta.', 'print_pending')
  }
  if (patch.retakesUsed !== undefined && (!Number.isSafeInteger(patch.retakesUsed) ||
      patch.retakesUsed < previous.retakesUsed || patch.retakesUsed > previous.plan.retakes)) {
    throw boothError('This package has no more retakes available.', 'Wala nay laing retake nga magamit sa package.', 'retake_limit')
  }

  const updatedAt = now()
  const session = { ...previous, status, updatedAt }
  if (typeof patch.frameId === 'string') session.frameId = patch.frameId
  if (typeof patch.filter === 'string') session.filter = patch.filter
  if (Number.isInteger(patch.retakesUsed)) session.retakesUsed = patch.retakesUsed
  if (typeof patch.failureReason === 'string' || patch.failureReason === null) session.failureReason = patch.failureReason
  if (status === 'complete') session.completedAt = previous.completedAt ?? updatedAt
  const payments = status === 'canceled' ? data.payments.map(item => (
    item.sessionId === id && item.status === 'pending' ? { ...item, status: 'rejected' } : item
  )) : data.payments
  commit({ ...data, sessions: replace(data.sessions, session), payments })
  return session
}

function usePrintSupplies(settings, sheets) {
  return {
    ...settings,
    paperSheets: Math.max(0, settings.paperSheets - sheets),
    inkSheets: Math.max(0, settings.inkSheets - sheets),
  }
}

function createPrint(session, kind, mode = 'mock') {
  const options = {
    id: createId(), sessionId: session.id, strips: session.plan.strips, settings: data.settings, kind, createdAt: now(),
  }
  const job = mode === 'windows' ? createPrintJob(options, mode) : mockPrinter.submit(options)
  const settings = mode === 'mock' && job.status === 'queued' ? usePrintSupplies(data.settings, job.sheets) : data.settings
  commit({ ...data, settings, printJobs: [...data.printJobs, job] })
  return job
}

function recordPrint(id, mode = 'mock') {
  const session = requireSession(id)
  if (session.plan.strips < 1 || !['processing', 'fulfilling', 'complete'].includes(session.status) || !['mock', 'windows'].includes(mode)) {
    throw boothError('Printing is unavailable for this session.', 'Dili available ang pag-print alang sa sesyon.', 'print_unavailable')
  }
  const jobs = data.printJobs.filter(job => job.sessionId === id)
  if (mode === 'mock' && jobs.some(job => job.mode === 'windows')) {
    throw boothError('Use Windows printing to resume this session.', 'Gamita ang Windows printing aron ipadayon kini nga sesyon.', 'print_unavailable')
  }
  const active = jobs.find(job => (job.mode ?? 'mock') === mode && job.status !== 'failed')
  return active ?? createPrint(session, 'automatic', mode)
}

function reprintSession(id) {
  const session = requireSession(id)
  const jobs = data.printJobs.filter(job => job.sessionId === id)
  const previousFailed = jobs.some(job => job.status === 'failed')
  if (session.plan.strips < 1 || jobs.some(job => job.mode === 'windows') || (session.status !== 'complete' && !(session.status === 'recovery' && previousFailed))) {
    throw boothError('This session is not available for reprinting.', 'Dili available ang pag-print pag-usab sa sesyon.', 'print_unavailable')
  }
  const active = jobs.find(job => job.status === 'queued')
  return active ?? createPrint(session, 'reprint')
}

function requirePrintJob(id) {
  const job = data.printJobs.find(item => item.id === id)
  if (!job) throw boothError('Print job not found.', 'Wala makita ang print job.', 'print_missing')
  return job
}

function confirmPrintSubmission(id, status = 'submitted') {
  const job = requirePrintJob(id)
  if (job.mode !== 'windows' || !['submitted', 'held'].includes(status)) {
    throw boothError('This job does not use Windows printing.', 'Wala mogamit og Windows printing kini nga trabaho.', 'print_unavailable')
  }
  if (job.status !== 'queued') return job
  const submittedAt = now()
  const submitted = {
    ...job,
    status,
    costCents: job.sheets * (data.settings.paperCostCents + data.settings.inkCostCents),
    submittedAt,
    updatedAt: submittedAt,
  }
  const settings = usePrintSupplies(data.settings, job.sheets)
  commit({ ...data, settings, printJobs: replace(data.printJobs, submitted) })
  return submitted
}

function completePrint(id) {
  const job = requirePrintJob(id)
  if (job.mode === 'windows') {
    throw boothError('Windows manages this print job.', 'Ang Windows nagdumala niini nga pag-imprinta.', 'print_unavailable')
  }
  if (job.status !== 'queued') return job
  const completed = mockPrinter.complete(job, now())
  const session = requireSession(job.sessionId)
  const usesWindows = data.printJobs.some(item => item.sessionId === session.id && item.mode === 'windows')
  const sessions = session.status === 'recovery' && !session.plan.digital && !usesWindows ? replace(data.sessions, {
    ...session, status: 'complete', updatedAt: completed.updatedAt, completedAt: completed.completedAt, failureReason: null,
  }) : data.sessions
  commit({ ...data, sessions, printJobs: replace(data.printJobs, completed) })
  return completed
}

function saveRecord(key, record, normalize) {
  const saved = normalize(record, record.id || createId())
  const { id } = saved
  const records = data[key]
  if (key === 'promotions' && records.some(item => item.id !== id && item.code === saved.code)) {
    throw boothError('This promo code already exists.', 'Gigamit na kini nga promo code.', 'duplicate_promo')
  }
  const updated = records.some(item => item.id === id) ? replace(records, saved) : [...records, saved]
  commit({ ...data, [key]: updated })
  return saved
}

const actions = {
  quote, startSession, requestPayment, confirmPayment, rejectPayment, redeemCode, recoverSession,
  setSessionStatus, recordPrint, reprintSession, confirmPrintSubmission, completePrint,
  savePackage: record => saveRecord('packages', record, normalizePackage),
  saveFrame: record => saveRecord('frames', record, normalizeFrame),
  savePromotion: record => saveRecord('promotions', record, normalizePromotion),
  updateSettings(patch) {
    const settings = normalizeSettings({ ...data.settings, ...patch })
    commit({ ...data, settings })
    return settings
  },
  exportBackup: () => JSON.stringify(data, null, 2),
  restoreBackup(raw) {
    let parsed
    try {
      parsed = readSnapshot(JSON.parse(raw))
    } catch {
      throw invalidBackup()
    }
    commit(markInterrupted(parsed))
  },
}

export function useBoothStore() {
  return { data: useSyncExternalStore(subscribe, getSnapshot, getSnapshot), actions }
}
