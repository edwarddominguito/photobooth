function poseUrl(index = 0) {
  const pose = ((index % 4) + 4) % 4 + 1
  return `${import.meta.env?.BASE_URL ?? '/'}samples/kodak-pose-${pose}.jpg`
}

export const mockCamera = {
  mode: 'mock',
  preview: poseUrl,
  capture: poseUrl,
}

export const mockPayments = {
  mode: 'mock',
  request({ id, sessionId, method, amountCents, createdAt }) {
    return {
      id,
      sessionId,
      reference: `PAY-${id.slice(0, 10).toUpperCase()}`,
      status: 'pending',
      method,
      amountCents,
      createdAt,
      confirmedAt: null,
      code: null,
      codeRedeemedAt: null,
    }
  },
  confirm(payment, code, confirmedAt) {
    return { ...payment, status: 'confirmed', code, confirmedAt }
  },
}

export function createPrintJob({ id, sessionId, strips, settings, kind, createdAt }, mode) {
  return {
    id,
    sessionId,
    reference: `PRN-${id.slice(0, 10).toUpperCase()}`,
    sheets: Math.ceil(strips / 2),
    kind,
    mode,
    status: 'queued',
    reason: null,
    uncut: settings.uncut,
    costCents: 0,
    createdAt,
    updatedAt: createdAt,
    completedAt: null,
  }
}

export const mockPrinter = {
  mode: 'mock',
  submit(options) {
    const { settings } = options
    const job = createPrintJob(options, 'mock')
    let reason = null
    if (!settings.printerOnline) reason = 'printer_offline'
    else if (job.sheets > settings.paperSheets) reason = 'paper_empty'
    else if (job.sheets > settings.inkSheets) reason = 'ink_empty'

    return {
      ...job,
      status: reason ? 'failed' : 'queued',
      reason,
      costCents: reason ? 0 : job.sheets * (settings.paperCostCents + settings.inkCostCents),
    }
  },
  complete(job, completedAt) {
    return { ...job, status: 'completed', completedAt, updatedAt: completedAt }
  },
}
