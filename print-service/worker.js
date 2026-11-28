import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { describePrinter, describeSpoolerJob, dryRunPrinterName, isVirtual, reportedPrinted } from './windows.js'
import { acceptedStates, failedStates, layouts, spoolerStates } from './store.js'

const monitorMs = 3000
const printerCacheMs = 15_000
const stuckMs = 30 * 60 * 1000

export function serviceError(status, code, message = code) {
  return Object.assign(new Error(message), { status, code })
}

const mmToHundredths = mm => Math.round(mm / 25.4 * 100 * 10) / 10

export class PrintWorker {
  constructor(store, windows, { dryRun = false } = {}) {
    this.store = store
    this.windows = windows
    this.dryRun = dryRun
    this.processing = false
    this.monitoring = false
    this.printerCache = null
    this.timers = []
  }

  async start() {
    // A crash between handing the job to PowerShell and recording the result leaves the outcome unknown.
    for (const job of this.store.jobs.filter(item => item.state === 'submitting')) {
      await this.store.update(job, { state: 'ambiguous', reason: 'print_submission_unknown', message: 'The print service stopped while this job was being sent to Windows. Check the Windows print queue before retrying.' })
    }
    await this.store.pruneImages().catch(error => console.error('[print-service] Image cleanup failed.', error.message))
    this.timers.push(setInterval(() => this.monitor(), monitorMs))
    this.timers.push(setInterval(() => this.store.pruneImages().catch(() => {}), 60 * 60 * 1000))
    this.kick()
    this.monitor()
  }

  stop() {
    this.timers.forEach(clearInterval)
  }

  async printers(refresh = false) {
    if (!refresh && this.printerCache && Date.now() - this.printerCache.at < printerCacheMs) return this.printerCache.list
    const list = (await this.windows.listPrinters()).map(printer => ({ ...printer, virtual: printer.name !== dryRunPrinterName && isVirtual(printer), status: describePrinter(printer) }))
    this.printerCache = { at: Date.now(), list }
    return list
  }

  // Use the saved printer, or pick the Epson L3210, the default physical printer or the only physical printer.
  async resolvePrinter() {
    // KODAK_PRINTER keeps working for installs configured before the printer settings screen existed.
    const configured = this.store.config.printerName || process.env.KODAK_PRINTER?.trim() || ''
    const list = await this.printers()
    if (configured) {
      const match = list.find(printer => printer.name.toLowerCase() === configured.toLowerCase())
      return { name: match?.name ?? configured, info: match ?? null, autoDetected: false }
    }
    const physical = list.filter(printer => !printer.virtual)
    const choice = physical.find(printer => /L3210/i.test(printer.name) || /L3210/i.test(printer.driver ?? '')) ??
      physical.find(printer => printer.isDefault) ?? (physical.length === 1 ? physical[0] : null)
    return choice ? { name: choice.name, info: choice, autoDetected: true } : { name: null, info: null, autoDetected: true }
  }

  pagesFor(layout, strips, copies) {
    return Math.max(1, Math.ceil(strips / layouts[layout].stripsPerPage)) * copies
  }

  async createSessionJob({ sessionId, strips, layout, image, digest }) {
    const key = `session:${sessionId}`
    const existing = this.store.findByKey(key)
    if (existing) {
      if (existing.digest !== digest) throw serviceError(409, 'idempotency_conflict', 'This session already has a different print image.')
      // A kiosk retry may only resubmit when the earlier attempt never reached the Windows spooler.
      if (existing.state === 'failed') {
        await this.store.update(existing, { state: 'queued', reason: null, message: null }, 'kiosk retry')
        this.kick()
      }
      return existing
    }
    const held = !this.store.config.autoPrint
    const job = await this.store.create({
      kind: 'session', sessionId, idempotencyKey: key, digest, layout, strips,
      pages: this.pagesFor(layout, strips, this.store.config.copies), image, held,
    })
    this.kick()
    return job
  }

  async createTestJob({ image, layout, requestId }) {
    const key = `test:${requestId}`
    const existing = this.store.findByKey(key)
    if (existing) return existing
    const job = await this.store.create({ kind: 'test', idempotencyKey: key, digest: null, layout, strips: layouts[layout].stripsPerPage, pages: 1, image, reference: `TEST-${randomUUID().slice(0, 6).toUpperCase()}` })
    this.kick()
    return job
  }

  require(id) {
    const job = this.store.find(id)
    if (!job) throw serviceError(404, 'job_not_found', 'Print job not found.')
    return job
  }

  async retry(id, { force = false } = {}) {
    const job = this.require(id)
    if (job.state === 'ambiguous' && !force) {
      throw serviceError(409, 'confirm_ambiguous_retry', 'Windows may already have this job. Check the Windows print queue and printer output, then confirm the retry.')
    }
    if (!failedStates.has(job.state)) throw serviceError(409, 'not_retryable', 'Only failed or uncertain jobs can be retried.')
    if (job.imagePurged) throw serviceError(409, 'image_purged', 'The print image was removed by the retention policy.')
    await this.store.update(job, { state: 'queued', reason: null, message: null }, force ? 'administrator retry after uncertain submission' : 'administrator retry')
    this.kick()
    return job
  }

  async release(id) {
    const job = this.require(id)
    if (job.state !== 'held') throw serviceError(409, 'not_held', 'Only held jobs can be released.')
    await this.store.update(job, { state: 'queued', reason: null }, 'released by administrator')
    this.kick()
    return job
  }

  async cancel(id) {
    const job = this.require(id)
    if (job.state === 'submitting') throw serviceError(409, 'job_busy', 'The job is being sent to Windows. Try again in a few seconds.')
    if (spoolerStates.has(job.state)) {
      try {
        await this.windows.removeJob(job.printerName, job.spoolerDocument)
      } catch (error) {
        throw serviceError(503, 'cancel_failed', `Windows could not remove the job: ${error.message}`)
      }
    } else if (!['queued', 'held', 'failed', 'ambiguous'].includes(job.state)) {
      throw serviceError(409, 'not_cancelable', 'This job can no longer be canceled.')
    }
    await this.store.update(job, { state: 'canceled', reason: 'canceled_by_admin', finishedAt: new Date().toISOString() })
    return job
  }

  async confirm(id) {
    const job = this.require(id)
    if (!acceptedStates.has(job.state)) throw serviceError(409, 'not_confirmable', 'Only jobs accepted by Windows can be confirmed as printed.')
    await this.store.update(job, { state: spoolerStates.has(job.state) ? job.state : 'confirmed', physical: 'operator_confirmed', finishedAt: job.finishedAt ?? new Date().toISOString() }, 'operator confirmed physical print')
    return job
  }

  async reprint(id, requestId) {
    const key = `reprint:${id}:${requestId}`
    const existing = this.store.findByKey(key)
    if (existing) return existing
    const parent = this.require(id)
    if (parent.imagePurged) throw serviceError(409, 'image_purged', 'The print image was removed by the retention policy.')
    if (!acceptedStates.has(parent.state) && parent.state !== 'canceled') {
      throw serviceError(409, 'not_reprintable', 'Retry or cancel this job instead of reprinting it.')
    }
    const job = await this.store.create({
      kind: 'reprint', sessionId: parent.sessionId, parentJobId: parent.id, idempotencyKey: key, digest: parent.digest,
      layout: parent.layout, strips: parent.strips, pages: parent.pages, image: await readFile(this.store.imagePath(parent)),
    })
    this.kick()
    return job
  }

  kick() {
    if (this.processing) return
    this.processing = true
    this.drain().catch(error => console.error('[print-service] Queue processing failed.', error)).finally(() => {
      this.processing = false
      if (this.store.jobs.some(job => job.state === 'queued')) setTimeout(() => this.kick(), 1000)
    })
  }

  async drain() {
    for (let job = this.nextQueued(); job; job = this.nextQueued()) await this.submit(job)
  }

  nextQueued() {
    return this.store.jobs.find(job => job.state === 'queued')
  }

  async submit(job) {
    const config = this.store.config
    const layout = layouts[job.layout]
    let printer
    try {
      printer = await this.resolvePrinter()
    } catch (error) {
      await this.store.update(job, { state: 'failed', reason: 'printer_not_configured', message: `Windows printers could not be read: ${error.message}` })
      return
    }
    if (!printer.name) {
      await this.store.update(job, { state: 'failed', reason: 'printer_not_configured', message: 'Select a printer in Maintenance → Printer.' })
      return
    }

    // Check the printer before handing anything to Windows so an obvious fault never creates a spooler job.
    try {
      const { printer: info } = await this.windows.snapshot(printer.name)
      const status = describePrinter(info)
      if (!status.ready) {
        this.printerCache = null
        await this.store.update(job, { state: 'failed', reason: status.reason, printerName: printer.name, message: null })
        return
      }
    } catch (error) {
      await this.store.update(job, { state: 'failed', reason: 'printer_not_configured', message: `Printer status unavailable: ${error.message}` })
      return
    }

    const attempts = (job.attempts ?? 0) + 1
    const document = `Kodak ${job.reference} #${attempts}`
    const settings = {
      printer: printer.name, layout: job.layout, paperName: config.paperName || 'auto', orientation: config.orientation, quality: config.quality,
      fit: layout.actualSize ? 'actual' : config.fit, offsetXmm: config.offsetXmm, offsetYmm: config.offsetYmm, scalePercent: config.scalePercent,
    }
    // Persist the intent first. A crash after this point is reported as uncertain, never silently resent.
    await this.store.update(job, { state: 'submitting', attempts, printerName: printer.name, spoolerDocument: document, windowsJobId: null, windowsStatus: null, sawPrinted: false, reason: null, message: null, printSettings: settings })
    try {
      const result = await this.windows.print({
        imagePath: this.store.imagePath(job), printerName: printer.name, document, pages: job.pages,
        paperName: config.paperName, paper: layout.paper, photo: layout.photo ?? layout.paper, landscape: config.orientation === 'landscape', quality: config.quality,
        fit: settings.fit, offsetX: mmToHundredths(config.offsetXmm), offsetY: mmToHundredths(config.offsetYmm),
        scalePercent: config.scalePercent, width: layout.width, height: layout.height,
      })
      const paper = result?.paper ? `Paper: ${result.paper}${result.paperSource === 'custom' ? ' (custom size, verify output)' : ''}. Quality: ${result.resolution ?? 'driver default'}.` : null
      await this.store.update(job, { state: 'spooled', spooledAt: new Date().toISOString(), message: paper })
      setTimeout(() => this.monitor(), 500)
    } catch (error) {
      console.error(`[print-service] ${job.reference} was not accepted by Windows.`, error.message)
      await this.store.update(job, error.safe
        ? { state: 'failed', reason: error.reason, message: error.message.slice(0, 500) }
        : { state: 'ambiguous', reason: 'print_submission_unknown', message: `Windows may have received part of this job. ${error.message}`.slice(0, 500) })
    }
  }

  async monitor() {
    if (this.monitoring) return
    const active = this.store.jobs.filter(job => spoolerStates.has(job.state))
    if (!active.length) return
    this.monitoring = true
    try {
      for (const printerName of new Set(active.map(job => job.printerName))) {
        let snapshot
        try {
          snapshot = await this.windows.snapshot(printerName)
        } catch (error) {
          console.error('[print-service] Could not read the Windows print queue.', error.message)
          continue
        }
        const printerStatus = describePrinter(snapshot.printer)
        for (const job of active.filter(item => item.printerName === printerName)) await this.track(job, snapshot, printerStatus)
      }
    } finally {
      this.monitoring = false
    }
  }

  async track(job, snapshot, printerStatus) {
    const entry = snapshot.jobs.find(item => item.document === job.spoolerDocument)
    const now = new Date().toISOString()
    if (!entry) {
      if (!snapshot.printer) {
        if (job.reason !== 'printer_not_found') await this.store.update(job, { state: 'attention', reason: 'printer_not_found' })
        return
      }
      // The job left the Windows queue. Only the driver's PRINTED flag or an operator says anything about paper.
      if (job.windowsDeleting) await this.store.update(job, { state: 'canceled', reason: 'removed_from_windows_queue', finishedAt: now })
      else if (job.sawPrinted) await this.store.update(job, { state: 'printed', reason: null, physical: job.physical === 'operator_confirmed' ? job.physical : 'driver_reported', finishedAt: now })
      else await this.store.update(job, { state: 'left_queue', reason: null, finishedAt: now })
      return
    }
    const described = describeSpoolerJob(entry.statusMask)
    let { state, reason } = described
    // Some drivers keep the job status clean and only flag the printer itself.
    if (state !== 'attention' && !printerStatus.ready) {
      state = 'attention'
      reason = printerStatus.reason
    }
    if (state !== 'attention' && Date.now() - Date.parse(job.spooledAt) > stuckMs) {
      state = 'attention'
      reason = 'stuck_in_queue'
    }
    const patch = {
      state, reason, windowsJobId: entry.id, windowsStatus: entry.status || null,
      sawPrinted: job.sawPrinted || reportedPrinted(entry.statusMask), windowsDeleting: Boolean(described.deleting),
    }
    if (patch.state !== job.state || patch.reason !== job.reason || patch.windowsStatus !== job.windowsStatus || patch.sawPrinted !== job.sawPrinted || patch.windowsJobId !== job.windowsJobId) {
      await this.store.update(job, patch)
    }
  }
}
