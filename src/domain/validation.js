import { initialSettings } from './catalog.js'

export function boothError(message, ceb, code = 'invalid_input') {
  return Object.assign(new Error(message), { ceb, code })
}

function invalidRecord() {
  return boothError('Check the values and try again.', 'Susiha ang mga value ug sulayi pag-usab.')
}

function text(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw invalidRecord()
  return value.trim()
}

function flag(value) {
  if (typeof value !== 'boolean') throw invalidRecord()
  return value
}

function integer(value, min, max) {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value
  if (!Number.isSafeInteger(number) || number < min || number > max) throw invalidRecord()
  return number
}

function label(value) {
  return { en: text(value?.en, 64), ceb: text(value?.ceb || value?.en, 64) }
}

function color(value) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw invalidRecord()
  return value.toUpperCase()
}

export function normalizePackage(record, id) {
  const addOn = flag(record.addOn ?? false)
  const strips = integer(record.strips, 0, 50)
  const digital = flag(record.digital)
  const shots = integer(record.shots ?? 4, 4, 6)
  if (strips % 2 || (shots !== 4 && shots !== 6) || (!strips && (!digital || addOn))) {
    throw boothError('Choose four or six shots and an even number of strips. A package needs strips or a digital copy.', 'Pilia ang upat o unom ka litrato ug pares nga mga strip. Kinahanglan og strip o digital copy ang package.')
  }
  return {
    id: text(id, 80), name: label(record.name), priceCents: integer(record.priceCents, 0, 10000000),
    strips, digital, shots, retakes: integer(record.retakes ?? 0, 0, 12), enabled: flag(record.enabled ?? true), addOn,
  }
}

export function normalizeFrame(record, id) {
  return {
    id: text(id, 80), name: label(record.name), background: color(record.background),
    foreground: color(record.foreground), accent: color(record.accent), enabled: flag(record.enabled ?? true),
  }
}

export function normalizePromotion(record, id) {
  const code = text(record.code, 24).toUpperCase()
  const type = record.type
  if (!/^[A-Z0-9_-]{2,24}$/.test(code) || !['fixed', 'percent'].includes(type)) throw invalidRecord()
  const value = type === 'fixed' ? integer(record.value, 1, 10000000) : integer(Math.round(Number(record.value) * 100), 1, 10000) / 100
  return {
    id: text(id, 80), code, label: text(record.label || code, 64), type,
    value, enabled: flag(record.enabled ?? true),
  }
}

export function normalizeSettings(settings) {
  const value = { ...initialSettings, ...settings }
  return {
    businessName: text(value.businessName, 54),
    location: text(value.location, 100),
    countdownSeconds: integer(value.countdownSeconds, 1, 30),
    intervalSeconds: integer(value.intervalSeconds, 1, 30),
    resetSeconds: integer(value.resetSeconds, 5, 300),
    retentionHours: integer(value.retentionHours, 1, 8760),
    mirror: flag(value.mirror),
    cutGuide: flag(value.cutGuide),
    uncut: flag(value.uncut),
    maintenance: flag(value.maintenance),
    cameraOnline: flag(value.cameraOnline),
    printerOnline: flag(value.printerOnline),
    paperSheets: integer(value.paperSheets, 0, 100000),
    inkSheets: integer(value.inkSheets, 0, 100000),
    paperCostCents: integer(value.paperCostCents, 0, 100000),
    inkCostCents: integer(value.inkCostCents, 0, 100000),
  }
}
