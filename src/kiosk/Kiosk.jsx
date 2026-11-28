import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, CircleCheck, TriangleAlert } from 'lucide-react'
import QRCode from 'qrcode'
import { defaultPhotoFilter, mockCamera, renderSheet } from '../domain/index.js'
import Dialog from './Dialog.jsx'
import { copy } from './copy.js'
import { createDownload, revokeDownload } from './downloads.js'
import { getPrintConfig, sendToPrinter, watchPrintJob } from './printing.js'
import { PrintCompleteView, PrintErrorView, PrintingView, PrintPreviewView } from './printViews.jsx'
import { AccessForm, CameraView, Heading, PackageView, PaymentView, Progress, ResultView, ReviewView, StyleView, WorkingView } from './views.jsx'

const steps = { package: 0, payment: 1, style: 2, ready: 3, capturing: 3, review: 3, working: 4, preview: 4, printing: 4, complete: 4, 'print-error': 4, result: 4, thanks: 4, error: 4 }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const firstShot = { index: 0, poseIndex: 0 }

export default function Kiosk({ data, actions, locale, initialStep, active, onExit }) {
  const t = copy[locale]
  const packages = data.packages.filter(pkg => pkg.enabled && !pkg.addOn)
  const addOn = data.packages.find(pkg => pkg.enabled && pkg.addOn)
  const frames = data.frames.filter(frame => frame.enabled)
  const [screen, setScreen] = useState(initialStep)
  const [session, setSession] = useState(null)
  const [method, setMethod] = useState('simulated')
  const [reference, setReference] = useState(null)
  const [packageId, setPackageId] = useState(null)
  const [quantity, setQuantity] = useState(0)
  const [promo, setPromo] = useState('')
  const [appliedPromo, setAppliedPromo] = useState('')
  const [frameId, setFrameId] = useState(null)
  const [filter, setFilter] = useState(defaultPhotoFilter)
  const [photos, setPhotos] = useState([])
  const [selected, setSelected] = useState(0)
  const [count, setCount] = useState(0)
  const [shot, setShot] = useState(firstShot)
  const [flashing, setFlashing] = useState(false)
  const [printJob, setPrintJob] = useState(null)
  const [printOutcome, setPrintOutcome] = useState(null)
  const [printStored, setPrintStored] = useState(false)
  const [preview, setPreview] = useState(null)
  const [printBusy, setPrintBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [qr, setQr] = useState(null)
  const [digitalAvailable, setDigitalAvailable] = useState(true)
  const [remainingReset, setRemainingReset] = useState(0)
  const [dialog, setDialog] = useState(null)
  const [issue, setIssue] = useState(null)
  const mainRef = useRef(null)
  const dataRef = useRef(data)
  const operation = useRef(null)
  const artwork = useRef(null)
  const assets = useRef(null)
  const printTracking = useRef(null)
  const printLock = useRef(false)
  const previewUrls = useRef(null)
  dataRef.current = data

  const frame = frames.find(item => item.id === frameId) || frames[0]
  const chosen = packages.some(pkg => pkg.id === packageId) ? packageId : null
  const payment = data.payments.find(item => item.reference === reference)
  const confirmed = session && data.payments.find(item => item.sessionId === session.id && item.status === 'confirmed')
  const remaining = session ? Math.max(0, session.plan.retakes - session.retakesUsed) : 0
  const form = { packageId: chosen, addOnQuantity: addOn ? quantity : 0 }
  let quote = null
  if (chosen) {
    try {
      quote = actions.quote({ ...form, promoCode: appliedPromo })
    } catch {
      quote = actions.quote(form)
    }
  }

  useEffect(() => {
    if (active) mainRef.current.querySelector('h1')?.focus({ preventScroll: true })
  }, [screen, active])

  useEffect(() => () => {
    operation.current?.abort()
    if (assets.current?.sheet) URL.revokeObjectURL(assets.current.sheet)
    if (assets.current?.digital) revokeDownload(assets.current.digital.token)
    if (previewUrls.current) Object.values(previewUrls.current).forEach(url => URL.revokeObjectURL(url))
  }, [])

  useEffect(() => {
    if (!result?.digital) return
    const timer = setTimeout(() => setDigitalAvailable(false), Math.max(0, result.digital.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [result])

  useEffect(() => {
    if (screen !== 'result' && screen !== 'complete') return
    const timer = setTimeout(() => {
      setDialog(null)
      setScreen('thanks')
    }, 45000)
    return () => clearTimeout(timer)
  }, [screen])

  useEffect(() => {
    if (screen !== 'thanks') return
    const expiresAt = Date.now() + data.settings.resetSeconds * 1000
    function tick() {
      const seconds = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
      setRemainingReset(seconds)
      if (!seconds) onExit()
    }
    tick()
    const timer = setInterval(tick, 250)
    return () => clearInterval(timer)
  }, [screen, data.settings.resetSeconds, onExit])

  function go(next) {
    setIssue(null)
    setScreen(next)
  }

  function report(error) {
    setIssue(locale === 'ceb' ? error.ceb || error.message : error.message)
  }

  function setStatus(status, patch) {
    const updated = actions.setSessionStatus(session.id, status, patch)
    setSession(updated)
    return updated
  }

  function choose(id) {
    setPackageId(id)
    setIssue(null)
  }

  function applyPromo() {
    try {
      const plan = actions.quote({ ...form, promoCode: promo })
      setAppliedPromo(plan.promoCode || '')
      setIssue(null)
    } catch (error) {
      setAppliedPromo('')
      report(error)
    }
  }

  function startSession() {
    try {
      setSession(actions.startSession({ ...form, promoCode: appliedPromo, locale }))
      go('payment')
    } catch (error) {
      report(error)
    }
  }

  function redeem(code) {
    try {
      const updated = actions.redeemCode(code, screen === 'payment' ? session.id : undefined)
      setSession(updated)
      setFrameId(updated.frameId || null)
      setFilter(updated.filter || defaultPhotoFilter)
      go('style')
    } catch (error) {
      report(error)
    }
  }

  function requestPayment() {
    try {
      const pending = actions.requestPayment(session.id, method)
      setReference(pending.reference)
      if (method === 'simulated') redeem(actions.confirmPayment(pending.reference).code)
      else setIssue(null)
    } catch (error) {
      report(error)
    }
  }

  function back() {
    try {
      if (screen === 'payment') {
        setStatus('canceled')
        setSession(null)
        setReference(null)
        setMethod('simulated')
        go('package')
      } else if (screen === 'ready') {
        setStatus('styling')
        go('style')
      } else {
        onExit()
      }
    } catch (error) {
      report(error)
    }
  }

  function cancel() {
    setDialog(null)
    try {
      if (session && session.status !== 'recovery') setStatus(confirmed ? 'recovery' : 'canceled', { failureReason: confirmed ? 'interrupted' : null })
      operation.current?.abort()
      onExit()
    } catch (error) {
      report(error)
    }
  }

  function ready() {
    try {
      setStatus('ready', { frameId: frame.id, filter })
      setShot(firstShot)
      go('ready')
    } catch (error) {
      report(error)
    }
  }

  function fail(reason) {
    try {
      setStatus('recovery', { failureReason: reason })
      setScreen('error')
    } catch (error) {
      report(error)
      setScreen('error')
    }
  }

  async function capture(retake = false) {
    if (operation.current || !data.settings.cameraOnline) return
    const controller = new AbortController()
    operation.current = controller
    const config = data.settings
    try {
      setStatus('capturing')
      go('capturing')
      const images = retake ? [...photos] : []
      const indices = retake ? [selected] : Array.from({ length: session.plan.shots }, (_, index) => index)
      const poseOffset = retake ? session.retakesUsed + 1 : 0
      for (const [position, index] of indices.entries()) {
        const poseIndex = index + poseOffset
        setShot({ index, poseIndex })
        const seconds = position ? config.intervalSeconds : config.countdownSeconds
        const deadline = performance.now() + seconds * 1000
        for (let second = seconds; second > 0; second--) {
          setCount(second)
          await delay(Math.max(0, deadline - (second - 1) * 1000 - performance.now()))
          if (controller.signal.aborted) return
        }
        if (!dataRef.current.settings.cameraOnline) {
          fail('camera_offline')
          return
        }
        images[index] = mockCamera.capture(poseIndex)
        setFlashing(true)
        await delay(180)
        if (controller.signal.aborted) return
        setFlashing(false)
      }
      setStatus('review', { retakesUsed: session.retakesUsed + Number(retake) })
      setPhotos(images)
      go('review')
    } catch (error) {
      if (!controller.signal.aborted) {
        fail('camera_offline')
        report(error)
      }
    } finally {
      if (operation.current === controller) operation.current = null
    }
  }

  // Registers downloads, completes the session and shows the final screen.
  async function completeSession(nextScreen, signal) {
    const { sheet, strip, uncut, cutGuide, layout } = artwork.current
    const registered = {
      sheet: previewUrls.current?.sheet ?? URL.createObjectURL(sheet),
      digital: session.plan.digital ? createDownload(strip, session.reference) : null,
      uncut,
      cutGuide,
      layout,
    }
    assets.current = registered
    setStatus('complete', { failureReason: null })
    setResult(registered)
    go(nextScreen)
    if (registered.digital) {
      try {
        const image = await QRCode.toDataURL(registered.digital.qrTarget, { margin: 2, width: 192 })
        if (!signal?.aborted) setQr(image)
      } catch {
        // The visible download button remains available if QR generation fails.
      }
    }
  }

  // Builds the final artwork. Printed packages stop at the preview until the customer presses Print Photo.
  async function compose() {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    try {
      setStatus('processing')
      go('working')
      if (!artwork.current) {
        const config = data.settings
        const printConfig = session.plan.strips ? await getPrintConfig(controller.signal) : null
        if (controller.signal.aborted) return
        const layout = printConfig?.layout ?? 'sheet-4x6'
        const guide = config.cutGuide && !config.uncut ? printConfig?.cutGuide ?? 'ticks' : 'none'
        const composed = await renderSheet({
          photos, frame, filter, cutGuide: guide !== 'none', cutGuideStyle: guide,
          businessName: config.businessName, date: session.createdAt,
        })
        if (controller.signal.aborted) return
        // Every print attempt must send the same artwork the print service may already hold.
        artwork.current = { ...composed, uncut: config.uncut, cutGuide: config.cutGuide, layout }
      }
      if (session.plan.strips) {
        if (!previewUrls.current) {
          previewUrls.current = { strip: URL.createObjectURL(artwork.current.strip), sheet: URL.createObjectURL(artwork.current.sheet) }
        }
        setPreview(previewUrls.current)
        go('preview')
      } else {
        await completeSession('result', controller.signal)
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        fail('processing_error')
        report(error)
      }
    } finally {
      if (operation.current === controller) operation.current = null
    }
  }

  function printFailed(reason, stored) {
    setPrintStored(stored)
    try {
      setStatus('recovery', { failureReason: reason })
    } catch (error) {
      report(error)
    }
    setScreen('print-error')
  }

  // Sends the artwork once per press and follows the real Windows job status.
  async function printPhoto() {
    if (printLock.current || operation.current || !artwork.current) return
    printLock.current = true
    setPrintBusy(true)
    const controller = new AbortController()
    operation.current = controller
    try {
      setPrintJob(null)
      go('printing')
      setStatus('fulfilling')
      const { sheet, strip, layout } = artwork.current
      const local = actions.recordPrint(session.id, 'windows')
      let tracking = printTracking.current
      if (local.status === 'queued' || !tracking) {
        const sent = await sendToPrinter({
          image: layout === 'strip-2x6' ? strip : sheet, sessionId: session.id, strips: session.plan.strips, layout,
          signal: controller.signal, onUpdate: setPrintJob,
        })
        if (controller.signal.aborted) return
        if (sent.job) printTracking.current = { job: sent.job, token: sent.token }
        if (sent.failure) {
          printFailed(sent.failure, Boolean(sent.job))
          return
        }
        // The Windows spooler (or the attendant queue) accepted the job. Paper output is followed below.
        if (local.status === 'queued') actions.confirmPrintSubmission(local.id, sent.held ? 'held' : 'submitted')
        tracking = printTracking.current
        if (sent.held) {
          setPrintOutcome('held')
          await completeSession('complete', controller.signal)
          return
        }
      }
      const watched = await watchPrintJob({ job: tracking.job, token: tracking.token, signal: controller.signal, onUpdate: setPrintJob })
      if (controller.signal.aborted) return
      if (watched.failure) {
        printFailed(watched.failure, true)
        return
      }
      setPrintOutcome(watched.outcome)
      await completeSession('complete', controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) {
        printFailed(error.code || 'print_service_unavailable', Boolean(printTracking.current))
        if (!error.code) report(error)
      }
    } finally {
      if (operation.current === controller) operation.current = null
      printLock.current = false
      setPrintBusy(false)
    }
  }

  function dismissResult() {
    setRemainingReset(data.settings.resetSeconds)
    go('thanks')
  }

  const backVisible = ['package', 'access', 'ready'].includes(screen) || (screen === 'payment' && !confirmed)
  const cancelVisible = ['payment', 'style', 'ready', 'capturing', 'review', 'preview'].includes(screen)
  const cameraOnline = data.settings.cameraOnline

  return (
    <main className={`page-width flow flow-${screen}`} ref={mainRef}>
      <div className="flow-top">
        {backVisible ? <button className="text-button back-button" onClick={back}><ChevronLeft size={19} aria-hidden="true" />{t.back}</button> : <span />}
        {screen in steps && <Progress t={t} current={steps[screen]} />}
        {cancelVisible ? <button className="text-button cancel-button" onClick={() => setDialog('cancel')}>{t.cancel}</button> : <span />}
      </div>
      {issue && <p className="notice error" role="alert">{issue}</p>}
      {screen === 'package' && <PackageView t={t} locale={locale} packages={packages} addOn={addOn} chosen={chosen} onChoose={choose} quantity={quantity} setQuantity={setQuantity} promo={promo} setPromo={setPromo} onApply={applyPromo} onClear={() => { setPromo(''); setAppliedPromo(''); setIssue(null) }} quote={quote} onNext={startSession} />}
      {screen === 'access' && <div className="access-stage"><Heading title={t.accessTitle} hint={t.accessHint} /><AccessForm t={t} onSubmit={redeem} /></div>}
      {screen === 'payment' && <PaymentView t={t} session={session} payment={payment} method={method} setMethod={setMethod} onRequest={requestPayment} onRedeem={redeem} />}
      {screen === 'style' && <StyleView t={t} locale={locale} frames={frames} frame={frame} setFrame={setFrameId} filter={filter} setFilter={setFilter} shots={session.plan.shots} businessName={data.settings.businessName} date={session.createdAt} onNext={ready} />}
      {['ready', 'capturing'].includes(screen) && <CameraView t={t} capturing={screen === 'capturing'} count={count} shot={shot} shots={session.plan.shots} mirror={data.settings.mirror} online={cameraOnline} filter={filter} onStart={() => capture()} flashing={flashing} />}
      {screen === 'review' && (
        <ReviewView
          t={t} photos={photos} filter={filter} selected={selected} setSelected={setSelected} remaining={remaining}
          autoPrint={session.plan.strips > 0} printPaused={!active || Boolean(dialog)}
          onRetake={() => cameraOnline ? capture(true) : setIssue(t.cameraOffline)} onKeep={compose}
        />
      )}
      {screen === 'working' && <WorkingView t={t} printing={false} />}
      {screen === 'preview' && <PrintPreviewView t={t} preview={preview} busy={printBusy} onPrint={printPhoto} onSheet={() => setDialog('sheet')} />}
      {screen === 'printing' && <PrintingView t={t} job={printJob} preview={preview} />}
      {screen === 'complete' && <PrintCompleteView t={t} outcome={printOutcome} preview={preview} digital={result?.digital} digitalAvailable={digitalAvailable} qr={qr} onFinish={onExit} />}
      {screen === 'print-error' && (
        <PrintErrorView t={t} reason={session.failureReason} reference={confirmed?.reference || session.reference} preview={preview}
          stored={printStored} busy={printBusy} onRetry={printPhoto} onEnd={onExit} />
      )}
      {screen === 'result' && <ResultView t={t} result={result} qr={qr} digitalAvailable={digitalAvailable} strips={session.plan.strips} onSheet={() => setDialog('sheet')} onDone={dismissResult} />}
      {screen === 'error' && (
        <div className="centered-state">
          <TriangleAlert size={44} strokeWidth={1.5} aria-hidden="true" />
          <Heading title={t.printError} hint={t[session.failureReason] || t.genericError} />
          <p>{t.printHelp}</p><strong className="reference">{confirmed?.reference || session.reference}</strong>
          <button className="button button-primary" onClick={onExit}>{t.home}</button>
        </div>
      )}
      {screen === 'thanks' && (
        <div className="centered-state">
          <CircleCheck size={54} strokeWidth={1.4} aria-hidden="true" />
          <Heading title={t.thanks} hint={t.thanksHint(data.settings.businessName)} />
          <button className="button button-primary" onClick={onExit}>{t.done}</button>
          <p>{t.resetIn} {remainingReset}s</p>
        </div>
      )}
      {dialog === 'cancel' && (
        <Dialog title={t.cancelQuestion} onClose={() => setDialog(null)} closeLabel={t.close}>
          <p>{confirmed ? t.cancelPaid : t.cancelHint}</p>
          {confirmed && <p className="reference">{confirmed.reference}</p>}
          <div className="flow-actions flow-actions-end"><button className="button button-secondary" onClick={cancel}>{t.end}</button><button className="button button-primary" onClick={() => setDialog(null)}>{t.stay}</button></div>
        </Dialog>
      )}
      {dialog === 'sheet' && (
        <Dialog title={t.previewSheet} onClose={() => setDialog(null)} closeLabel={t.close}>
          <img className="dialog-sheet" src={result?.sheet ?? preview?.sheet} alt={t.previewSheet} />
          <a className="text-button" href={result?.sheet ?? preview?.sheet} download={`${session.reference}-4R.png`}>{t.downloadSheet}</a>
        </Dialog>
      )}
    </main>
  )
}
