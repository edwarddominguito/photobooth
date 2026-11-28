import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const layouts = {
  // Two 2x6 strips side by side on 4x6 photo paper (1200x1800 px at 300 DPI).
  'sheet-4x6': { width: 1200, height: 1800, paper: { width: 400, height: 600 }, stripsPerPage: 2 },
  // One 2x6 strip on a 2x6 driver paper size (600x1800 px at 300 DPI).
  'strip-2x6': { width: 600, height: 1800, paper: { width: 200, height: 600 }, stripsPerPage: 1 },
  // The original test mode: the 4x6 sheet at actual size, centered on A4.
  'a4-centered': { width: 1200, height: 1800, paper: { width: 827, height: 1169 }, photo: { width: 400, height: 600 }, stripsPerPage: 2, actualSize: true },
}

export const defaultConfig = Object.freeze({
  printerName: '',
  autoPrint: true,
  layout: 'sheet-4x6',
  paperName: '',
  orientation: 'portrait',
  quality: 'high',
  copies: 1,
  fit: 'fill',
  offsetXmm: 0,
  offsetYmm: 0,
  scalePercent: 100,
  cutGuide: 'ticks',
  imageRetentionDays: 3,
})

// Waiting in the booth queue.
export const pendingStates = new Set(['queued', 'held', 'submitting'])
// Windows spooler accepted the job and it is still in the Windows queue.
export const spoolerStates = new Set(['spooled', 'printing', 'attention'])
// Spooler acceptance happened at some point. Only `printed` (driver) and `confirmed` (operator) say anything about paper.
export const acceptedStates = new Set([...spoolerStates, 'printed', 'left_queue', 'confirmed'])
export const failedStates = new Set(['failed', 'ambiguous'])
export const allStates = new Set([...pendingStates, ...acceptedStates, ...failedStates, 'canceled'])

const maxJobs = 2000
const maxHistory = 40

export function configError(message) {
  return Object.assign(new Error(message), { status: 422, code: 'invalid_config' })
}

function pick(value, options, name) {
  if (!options.includes(value)) throw configError(`${name} must be one of ${options.join(', ')}.`)
  return value
}

function number(value, min, max, name, integer = true) {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof parsed !== 'number' || !Number.isFinite(parsed) || parsed < min || parsed > max || (integer && !Number.isInteger(parsed))) {
    throw configError(`${name} must be between ${min} and ${max}.`)
  }
  return parsed
}

export function normalizeConfig(input) {
  const value = { ...defaultConfig, ...input }
  const printerName = typeof value.printerName === 'string' ? value.printerName.trim() : ''
  const paperName = typeof value.paperName === 'string' ? value.paperName.trim() : ''
  if (printerName.length > 256 || paperName.length > 128) throw configError('Printer and paper names are too long.')
  if (typeof value.autoPrint !== 'boolean') throw configError('autoPrint must be true or false.')
  return {
    printerName,
    autoPrint: value.autoPrint,
    layout: pick(value.layout, Object.keys(layouts), 'layout'),
    paperName,
    orientation: pick(value.orientation, ['portrait', 'landscape'], 'orientation'),
    quality: pick(value.quality, ['draft', 'normal', 'high'], 'quality'),
    copies: number(value.copies, 1, 10, 'copies'),
    fit: pick(value.fit, ['fill', 'fit'], 'fit'),
    offsetXmm: number(value.offsetXmm, -10, 10, 'offsetXmm', false),
    offsetYmm: number(value.offsetYmm, -10, 10, 'offsetYmm', false),
    scalePercent: number(value.scalePercent, 90, 110, 'scalePercent', false),
    cutGuide: pick(value.cutGuide, ['none', 'ticks', 'line'], 'cutGuide'),
    imageRetentionDays: number(value.imageRetentionDays, 0, 90, 'imageRetentionDays'),
  }
}

export const hashToken = token => createHash('sha256').update(token).digest('hex')
export const newToken = () => randomBytes(32).toString('hex')

async function atomicWrite(path, contents) {
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(temporary, contents)
  // Antivirus and indexers can briefly lock the destination on Windows.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(temporary, path)
      return
    } catch (error) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) {
        await unlink(temporary).catch(() => {})
        throw error
      }
      await new Promise(resolve => setTimeout(resolve, 60 * (attempt + 1)))
    }
  }
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return fallback
    // Keep the unreadable file for inspection rather than silently replacing the queue.
    const aside = `${path}.corrupt-${Date.now()}`
    await rename(path, aside).catch(() => {})
    console.error(`[print-service] ${path} was unreadable and was moved to ${aside}.`)
    return fallback
  }
}

export class PrintStore {
  constructor(directory) {
    this.directory = directory
    this.imageDirectory = join(directory, 'images')
    this.jobsPath = join(directory, 'jobs.json')
    this.configPath = join(directory, 'config.json')
    this.jobs = []
    this.config = { ...defaultConfig }
    this.writing = Promise.resolve()
  }

  async open() {
    await mkdir(this.imageDirectory, { recursive: true })
    const saved = await readJson(this.jobsPath, { version: 1, jobs: [] })
    this.jobs = Array.isArray(saved.jobs) ? saved.jobs.filter(job => job && typeof job.id === 'string' && allStates.has(job.state)) : []
    try {
      this.config = normalizeConfig(await readJson(this.configPath, {}))
    } catch {
      console.error('[print-service] Saved printer configuration was invalid. Defaults are in use until an administrator saves new settings.')
      this.config = { ...defaultConfig }
    }
  }

  persist() {
    const snapshot = JSON.stringify({ version: 1, jobs: this.jobs.slice(-maxJobs) })
    this.writing = this.writing.catch(() => {}).then(() => atomicWrite(this.jobsPath, snapshot))
    return this.writing
  }

  async saveConfig(input) {
    const config = normalizeConfig({ ...this.config, ...input })
    await atomicWrite(this.configPath, JSON.stringify({ ...config, updatedAt: new Date().toISOString() }, null, 2))
    this.config = config
    return config
  }

  find(id) {
    return this.jobs.find(job => job.id === id)
  }

  findByKey(key) {
    return this.jobs.find(job => job.idempotencyKey === key)
  }

  imagePath(job) {
    return join(this.imageDirectory, `${job.id}.png`)
  }

  async create({ kind, sessionId = null, parentJobId = null, idempotencyKey, digest, layout, strips, pages, image, held = false, reference }) {
    const id = randomUUID()
    const now = new Date().toISOString()
    const job = {
      id,
      reference: reference || `PJ-${id.slice(0, 8).toUpperCase()}`,
      kind,
      sessionId,
      parentJobId,
      idempotencyKey,
      digest,
      layout,
      strips,
      pages,
      state: held ? 'held' : 'queued',
      reason: held ? 'auto_print_disabled' : null,
      message: null,
      attempts: 0,
      printerName: null,
      spoolerDocument: null,
      windowsJobId: null,
      windowsStatus: null,
      sawPrinted: false,
      physical: 'unknown',
      tokenHashes: [],
      imagePurged: false,
      createdAt: now,
      updatedAt: now,
      spooledAt: null,
      finishedAt: null,
      history: [{ at: now, state: held ? 'held' : 'queued', reason: held ? 'auto_print_disabled' : null }],
    }
    await writeFile(this.imagePath(job), image)
    this.jobs.push(job)
    await this.persist()
    return job
  }

  async update(job, patch, note) {
    const now = new Date().toISOString()
    const stateChanged = patch.state && patch.state !== job.state
    Object.assign(job, patch, { updatedAt: now })
    if (stateChanged || note) {
      job.history = [...(job.history ?? []), { at: now, state: job.state, reason: job.reason ?? null, ...(note ? { note } : {}) }].slice(-maxHistory)
    }
    await this.persist()
    return job
  }

  async addToken(job) {
    const token = newToken()
    job.tokenHashes = [...(job.tokenHashes ?? []), hashToken(token)].slice(-5)
    await this.persist()
    return token
  }

  async pruneImages() {
    const days = this.config.imageRetentionDays
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
    let changed = false
    for (const job of this.jobs) {
      const finished = ['printed', 'left_queue', 'confirmed', 'canceled'].includes(job.state)
      if (job.imagePurged || !finished || Date.parse(job.finishedAt ?? job.updatedAt) > cutoff) continue
      await unlink(this.imagePath(job)).catch(error => { if (error.code !== 'ENOENT') throw error })
      job.imagePurged = true
      changed = true
    }
    if (changed) await this.persist()
  }
}
