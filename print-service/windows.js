import { execFile } from 'node:child_process'
import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const toolsScript = join(here, 'ps', 'printer-tools.ps1')
const printScript = join(here, 'ps', 'print-image.ps1')
const virtualPrinter = /\b(pdf|onenote|xps|fax|document writer|send to)\b/i
const virtualPort = /^(portprompt:|nul:|file:|xps|microsoft\.office)/i
export const dryRunPrinterName = 'Kodak Dry Run (no paper)'

// Win32_PrintJob.StatusMask flags.
const job = { paused: 0x1, error: 0x2, deleting: 0x4, printing: 0x10, offline: 0x20, paperOut: 0x40, printed: 0x80, deleted: 0x100, blocked: 0x200, intervention: 0x400 }

function run(script, args, timeout) {
  return execute(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], {
    windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024,
  })
}

export function isVirtual(printer) {
  return virtualPrinter.test(printer.name) || virtualPrinter.test(printer.driver ?? '') || virtualPort.test(printer.port ?? '')
}

// Translate Win32_Printer fields into a booth reason. Many USB inkjet drivers only report some of these.
export function describePrinter(printer) {
  if (!printer) return { ready: false, reason: 'printer_not_found' }
  const { workOffline, printerStatus, extendedPrinterStatus: extended, detectedErrorState: detected, extendedDetectedErrorState: extendedDetected } = printer
  if (workOffline || printerStatus === 7 || extended === 7 || extended === 11 || detected === 9) return { ready: false, reason: 'printer_offline' }
  if (detected === 4 || extendedDetected === 4) return { ready: false, reason: 'paper_out' }
  if (detected === 8 || extendedDetected === 8) return { ready: false, reason: 'paper_jam' }
  if (detected === 7 || extendedDetected === 7) return { ready: false, reason: 'door_open' }
  if (detected === 6 || extendedDetected === 6) return { ready: false, reason: 'ink_out' }
  if (extended === 8) return { ready: false, reason: 'printer_paused' }
  if (extended === 9 || detected === 10 || detected === 11 || [9, 10, 11, 12, 13].includes(extendedDetected)) return { ready: false, reason: 'printer_error' }
  const warning = detected === 3 || extendedDetected === 3 ? 'paper_low' : detected === 5 || extendedDetected === 5 ? 'ink_low' : null
  return { ready: true, reason: null, warning, busy: printerStatus === 4 || extended === 4 }
}

export function describeSpoolerJob(mask) {
  if (mask & (job.deleting | job.deleted)) return { state: 'attention', reason: 'job_deleting', deleting: true }
  if (mask & job.paperOut) return { state: 'attention', reason: 'paper_out' }
  if (mask & job.offline) return { state: 'attention', reason: 'printer_offline' }
  if (mask & (job.error | job.blocked | job.intervention)) return { state: 'attention', reason: 'printer_error' }
  if (mask & job.paused) return { state: 'attention', reason: 'job_paused' }
  if (mask & job.printing) return { state: 'printing', reason: null }
  return { state: 'spooled', reason: null }
}

export const reportedPrinted = mask => Boolean(mask & job.printed)

function parse(stdout) {
  return JSON.parse(stdout.replace(/^\uFEFF/, '').trim() || 'null')
}

export function createWindowsPrinter({ dryRun, dataDir }) {
  const dryRunJobs = new Map()

  async function listPrinters() {
    const dry = dryRun ? [{ name: dryRunPrinterName, driver: 'Dry run', port: 'FILE', isDefault: false, workOffline: false, printerStatus: 3, extendedPrinterStatus: 2, detectedErrorState: 2, extendedDetectedErrorState: 2 }] : []
    if (process.platform !== 'win32') return dry
    const { stdout } = await run(toolsScript, ['-Action', 'list'], 30_000)
    return [...dry, ...(parse(stdout) ?? [])]
  }

  async function snapshot(printerName) {
    if (dryRun && printerName === dryRunPrinterName) {
      const now = Date.now()
      const jobs = [...dryRunJobs.entries()].filter(([, until]) => until > now).map(([document], index) => ({ id: index + 1, document, statusMask: job.printing | job.printed, status: 'Printing' }))
      return { printer: (await listPrinters())[0], jobs }
    }
    if (process.platform !== 'win32') return { printer: null, jobs: [] }
    const { stdout } = await run(toolsScript, ['-Action', 'snapshot', '-PrinterName', printerName], 30_000)
    const result = parse(stdout) ?? {}
    return { printer: result.printer?.name ? result.printer : null, jobs: Array.isArray(result.jobs) ? result.jobs : [] }
  }

  async function capabilities(printerName) {
    if (dryRun && printerName === dryRunPrinterName) {
      return { name: printerName, supportsColor: true, defaultPaper: '102 x 152 mm (4 x 6 in)', papers: [{ name: '102 x 152 mm (4 x 6 in)', width: 400, height: 600 }, { name: 'A4', width: 827, height: 1169 }], resolutions: [{ kind: 'High' }] }
    }
    const { stdout } = await run(toolsScript, ['-Action', 'capabilities', '-PrinterName', printerName], 30_000)
    return parse(stdout)
  }

  async function removeJob(printerName, document) {
    if (dryRun && printerName === dryRunPrinterName) {
      dryRunJobs.delete(document)
      return 1
    }
    const { stdout } = await run(toolsScript, ['-Action', 'remove', '-PrinterName', printerName, '-Document', document], 30_000)
    return parse(stdout)?.removed ?? 0
  }

  // Resolves when the spooler accepted the job. Rejects with { safe: true } when nothing reached the spooler.
  async function print({ imagePath, printerName, document, pages, paperName, paper, photo = paper, landscape, quality, fit, offsetX, offsetY, scalePercent, width, height }) {
    if (dryRun && printerName === dryRunPrinterName) {
      const folder = join(dataDir, 'dry-run-output')
      await mkdir(folder, { recursive: true })
      await copyFile(imagePath, join(folder, `${document.replace(/[^\w.-]+/g, '_')}.png`))
      dryRunJobs.set(document, Date.now() + 4000)
      return { paper: paperName || 'dry run', pages }
    }
    try {
      const { stdout } = await run(printScript, [
        '-ImagePath', imagePath, '-PrinterName', printerName, '-JobName', document, '-Pages', String(pages),
        '-PaperName', paperName, '-PaperWidth', String(paper.width), '-PaperHeight', String(paper.height),
        '-PhotoWidth', String(photo.width), '-PhotoHeight', String(photo.height),
        '-Landscape', landscape ? '1' : '0', '-Quality', quality, '-Fit', fit,
        '-OffsetX', String(offsetX), '-OffsetY', String(offsetY), '-ScalePercent', String(scalePercent),
        '-ExpectWidth', String(width), '-ExpectHeight', String(height),
      ], 180_000)
      try {
        return parse(stdout.split(/\r?\n/).filter(Boolean).pop() ?? 'null')
      } catch {
        return null
      }
    } catch (error) {
      const message = error.stderr?.trim() || error.message
      const safe = error.code === 2 || error.code === 'ENOENT'
      let reason = safe ? 'print_submission_failed' : 'print_submission_unknown'
      if (safe && /PRINTER_NOT_FOUND/.test(message)) reason = 'printer_not_found'
      else if (safe && /PAPER_UNAVAILABLE/.test(message)) reason = 'paper_unavailable'
      else if (safe && /INVALID_IMAGE/.test(message)) reason = 'invalid_print_sheet'
      throw Object.assign(new Error(message), { safe, reason })
    }
  }

  return { listPrinters, snapshot, capabilities, removeJob, print }
}
