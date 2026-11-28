import { useState } from 'react'
import { Check, CircleCheck, Download, Printer, QrCode, TriangleAlert, UserRound } from 'lucide-react'
import { verifyOperator } from '../admin/printService.js'
import { Heading } from './views.jsx'

function StripFigure({ src, alt, small = false }) {
  return <figure className={`print-strip${small ? ' print-strip--small' : ''}`}><img src={src} alt={alt} /></figure>
}

export function PrintPreviewView({ t, preview, onPrint, onSheet, busy }) {
  return (
    <div className="print-stage">
      <StripFigure src={preview.strip} alt={t.finalStripAlt} />
      <div className="print-panel">
        <Heading title={t.previewTitle} hint={t.previewHint} />
        <button className="button button-primary print-button" onClick={onPrint} disabled={busy} aria-disabled={busy}>
          <Printer size={30} strokeWidth={1.8} aria-hidden="true" />{t.printPhoto}
        </button>
        <button className="text-button" onClick={onSheet}>{t.previewSheet}</button>
      </div>
    </div>
  )
}

// Real Windows spooler states only. Nothing here is a timed or invented progress value.
function stageOf(job) {
  if (!job || ['queued', 'held', 'submitting'].includes(job.state)) return 0
  if (job.state === 'spooled') return 1
  return 2
}

function statusText(t, job) {
  if (!job) return t.stageSending
  if (job.state === 'queued') return t.stageWaiting
  if (job.state === 'submitting') return t.stageSending
  if (job.state === 'spooled') return t.stageReceived
  return t.stagePrinting
}

export function PrintingView({ t, job, preview }) {
  const stage = stageOf(job)
  const steps = [t.stepSent, t.stepReceived, t.stepPrinting]
  return (
    <div className="print-stage">
      <StripFigure src={preview.strip} alt={t.finalStripAlt} small />
      <div className="print-panel">
        <div className="printer-animation" aria-hidden="true">
          <Printer size={76} strokeWidth={1.3} />
          <span className="printer-paper" />
        </div>
        <Heading title={t.printWorkingTitle} hint={t.printingHint} />
        <div className="print-loading" aria-hidden="true"><span /></div>
        <p className="print-status" role="status" aria-live="polite">{statusText(t, job)}
          {job?.windowsStatus && <small>{t.windowsStatus} {job.windowsStatus}</small>}
        </p>
        <ol className="print-steps">
          {steps.map((label, index) => (
            <li key={label} className={index < stage ? 'done' : index === stage ? 'current' : ''} aria-current={index === stage ? 'step' : undefined}>
              <span>{index < stage ? <Check size={16} aria-hidden="true" /> : index + 1}</span>{label}
            </li>
          ))}
        </ol>
        <button className="button button-primary print-button" disabled aria-disabled="true"><Printer size={30} strokeWidth={1.8} aria-hidden="true" />{t.printPhoto}</button>
      </div>
    </div>
  )
}

export function PrintCompleteView({ t, outcome, preview, digital, digitalAvailable, qr, onFinish }) {
  const messages = {
    verified: [t.completeVerifiedTitle, t.completeVerifiedHint],
    unverified: [t.completeSentTitle, t.completeSentHint],
    held: [t.printHeld, t.printHeldHint],
  }
  const [title, hint] = messages[outcome] ?? messages.unverified
  return (
    <div className="print-stage">
      <StripFigure src={preview.strip} alt={t.finalStripAlt} small />
      <div className="print-panel">
        <CircleCheck className="print-done-icon" size={64} strokeWidth={1.3} aria-hidden="true" />
        <Heading title={title} hint={hint} />
        {digital && (
          <div className="result-item print-digital">
            {digitalAvailable && qr ? <img className="download-qr" src={qr} alt={t.qrAlt} /> : <QrCode size={24} aria-hidden="true" />}
            <div><h2>{t.digitalTitle}</h2><p>{digitalAvailable ? t.qrHint : t.qrExpired}</p>
              {digitalAvailable && <a className="text-button result-download" href={digital.url} download={digital.filename}><Download size={17} aria-hidden="true" />{t.download}</a>}
            </div>
          </div>
        )}
        <button className="button button-primary print-button" onClick={onFinish}>{t.finishSession}</button>
      </div>
    </div>
  )
}

export function PrintErrorView({ t, reason, reference, preview, stored, onRetry, onEnd, busy }) {
  const [unlocked, setUnlocked] = useState(false)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [open, setOpen] = useState(false)

  async function submit(event) {
    event.preventDefault()
    if (checking) return
    setChecking(true)
    setError('')
    const result = await verifyOperator(pin.trim())
    setChecking(false)
    setPin('')
    if (result.role) setUnlocked(true)
    else setError(result.error)
  }

  return (
    <div className="print-stage">
      {preview && <StripFigure src={preview.strip} alt={t.finalStripAlt} small />}
      <div className="print-panel">
        <TriangleAlert className="print-error-icon" size={60} strokeWidth={1.4} aria-hidden="true" />
        <Heading title={t.printUnavailableTitle} hint={t.printUnavailableHint} />
        <p className="print-safe">{t.photosSafe}</p>
        <p className="print-reference">{t.paymentRef} <strong className="reference">{reference}</strong></p>
        {!open && <button className="button button-secondary attendant-button" onClick={() => setOpen(true)}><UserRound size={20} aria-hidden="true" />{t.attendantOptions}</button>}
        {open && !unlocked && (
          <form className="attendant-form" onSubmit={submit}>
            <label htmlFor="attendant-pin">{t.attendantPin}</label>
            <div className="input-action">
              <input id="attendant-pin" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={event => { setPin(event.target.value); setError('') }} readOnly={checking} aria-invalid={error === 'operatorInvalidPin'} aria-describedby={error ? 'attendant-pin-error' : undefined} autoFocus required maxLength={32} />
              <button className="button button-primary" disabled={checking}>{checking ? t.operatorChecking : t.attendantUnlock}</button>
            </div>
            {error && <p className="admin-error" id="attendant-pin-error" role="alert">{t[error]}</p>}
          </form>
        )}
        {unlocked && (
          <div className="attendant-panel">
            <p><strong>{t[reason] || t.genericError}</strong></p>
            <p>{stored ? t.storedNote : t.notStoredWarning}</p>
            <div className="flow-actions">
              <button className="button button-primary" onClick={onRetry} disabled={busy}><Printer size={19} aria-hidden="true" />{t.retryPrintAttendant}</button>
              <button className="button button-secondary" onClick={onEnd} disabled={busy}>{t.endSessionAttendant}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
