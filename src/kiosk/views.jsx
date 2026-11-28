import { useEffect, useRef, useState } from 'react'
import { Camera, Check, CircleDollarSign, CreditCard, Download, Film, Image, Minus, Plus, Printer, QrCode, RotateCcw, Smartphone, Ticket } from 'lucide-react'
import paymentQr from '../assets/instapay-qr.jpg'
import { filterStyles, mockCamera, renderStrip } from '../domain/index.js'
import { pesos, textFor } from './copy.js'

export function Progress({ t, current }) {
  return (
    <ol className="progress" aria-label={t.boothLabel}>
      {[t.stagePackage, t.stagePay, t.stageStyle, t.stageShoot, t.stageResult].map((label, index) => (
        <li key={label} className={index <= current ? 'reached' : ''} aria-current={index === current ? 'step' : undefined}>
          <span>{index < current ? <Check size={15} aria-hidden="true" /> : index + 1}</span>{label}
        </li>
      ))}
    </ol>
  )
}

export function Heading({ title, hint }) {
  return <div className="flow-heading"><h1 tabIndex={-1}>{title}</h1>{hint && <p>{hint}</p>}</div>
}

export function AccessForm({ t, onSubmit }) {
  return (
    <form className="access-form" onSubmit={event => {
      event.preventDefault()
      onSubmit(new FormData(event.currentTarget).get('code'))
    }}>
      <label htmlFor="access-code">{t.accessCode}</label>
      <div className="input-action">
        <input id="access-code" name="code" placeholder={t.accessPlaceholder} autoComplete="off" autoCapitalize="characters" required maxLength={32} />
        <button className="button button-primary">{t.redeem}</button>
      </div>
    </form>
  )
}

export function PackageView({ t, locale, packages, addOn, chosen, onChoose, quantity, setQuantity, promo, setPromo, onApply, onClear, quote, onNext }) {
  return (
    <>
      <Heading title={t.packageTitle} hint={t.packageHint} />
      {packages.length === 0 && <p className="notice">{t.packageEmpty}</p>}
      <div className="package-grid">
        {packages.map(pkg => (
          <button type="button" className={`choice package-card ${chosen === pkg.id ? 'selected' : ''}`} aria-pressed={chosen === pkg.id} key={pkg.id} onClick={() => onChoose(pkg.id)}>
            <span className="package-icon">{pkg.strips ? <Printer size={23} /> : <Smartphone size={23} />}</span>
            <span className="selection-icon">{chosen === pkg.id && <Check size={13} aria-hidden="true" />}</span>
            <strong>{textFor(pkg.name, locale)}</strong>
            <span className="package-price">{pesos(pkg.priceCents)}</span>
            <span>{pkg.strips ? `${pkg.strips} ${t.strips}` : t.digital}</span>
            {pkg.digital && pkg.strips > 0 && <span>{t.digitalIncluded}</span>}
            <small>{pkg.shots} {t.shots} · {pkg.retakes} {pkg.retakes === 1 ? t.oneRetake : t.retakes}</small>
          </button>
        ))}
      </div>
      <div className="package-options">
        {addOn && (
          <div className="option-panel">
            <Ticket size={22} aria-hidden="true" />
            <div><strong>{textFor(addOn.name, locale)}</strong><span>{addOn.strips} {t.strips} · {pesos(addOn.priceCents)}</span>{addOn.digital && <span>{t.digitalIncluded}</span>}</div>
            <div className="quantity">
              <button type="button" className="icon-button" aria-label={t.subtract} disabled={quantity === 0} onClick={() => setQuantity(quantity - 1)}><Minus size={19} /></button>
              <output>{quantity}</output>
              <button type="button" className="icon-button" aria-label={t.add} disabled={quantity >= 10} onClick={() => setQuantity(quantity + 1)}><Plus size={19} /></button>
            </div>
          </div>
        )}
        <form className="option-panel" onSubmit={event => { event.preventDefault(); onApply() }}>
          <label htmlFor="promo">{t.promo}</label>
          <input id="promo" autoComplete="off" value={promo} onChange={event => setPromo(event.target.value)} maxLength={30} />
          <button type="submit" className="text-button">{t.apply}</button>
          {promo && <button type="button" className="text-button" onClick={onClear}>{t.clear}</button>}
        </form>
      </div>
      <div className="flow-actions flow-actions-end">
        {quote?.promoCode && <span className="discount-applied" role="status">{quote.promoCode} · {t.discount} {pesos(quote.discountCents)}</span>}
        <span className="total">{t.total} <strong>{pesos(quote?.priceCents ?? 0)}</strong></span>
        <button className="button button-primary" disabled={!chosen} onClick={onNext}>{t.pay}</button>
      </div>
    </>
  )
}

export function PaymentView({ t, session, payment, method, setMethod, onRequest, onRedeem }) {
  const methods = [['simulated', CreditCard, t.demoPayment, t.demoPaymentHint], ['cash', CircleDollarSign, t.cash, t.cashHint], ['instapay', QrCode, t.instapay, t.instapayHint]]
  const isConfirmed = payment?.status === 'confirmed'
  const showPaymentQr = payment?.method === 'instapay' && !isConfirmed
  const paymentAction = { simulated: t.payDemo, cash: t.request, instapay: t.showPaymentQr }
  return (
    <>
      <Heading title={t.paymentTitle} hint={t.paymentHint} />
      <div className="payment-summary"><span>{t.total}</span><strong>{pesos(session.plan.priceCents)}</strong></div>
      {payment && payment.status !== 'rejected' ? (
        <section className="waiting-panel">
          <h2>{isConfirmed ? t.paymentConfirmed : t.waitingTitle}</h2>
          <p>{t.paymentRef} <strong className="reference">{payment.reference}</strong></p>
          {showPaymentQr ? (
            <div className="payment-qr">
              <img src={paymentQr} alt={t.paymentQrAlt} width={1284} height={1401} />
              <p>{t.paymentQrHint}</p>
            </div>
          ) : <p>{isConfirmed ? t.accessHint : t.referenceHint}</p>}
          <AccessForm t={t} onSubmit={onRedeem} />
        </section>
      ) : (
        <>
          {payment?.status === 'rejected' && <p className="notice">{t.paymentDeclined}</p>}
          <div className="payment-grid">
            {methods.map(([value, Icon, label, hint]) => (
              <button className={`choice method-card ${method === value ? 'selected' : ''}`} key={value} aria-pressed={method === value} onClick={() => setMethod(value)}>
                <Icon size={27} aria-hidden="true" /><strong>{label}</strong><span>{hint}</span>
              </button>
            ))}
          </div>
          <div className="flow-actions flow-actions-end"><button className="button button-primary" onClick={onRequest}>{paymentAction[method]}</button></div>
        </>
      )}
    </>
  )
}

function StyleStrip({ frame, filter, shots, businessName, date }) {
  const canvas = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    const photos = Array.from({ length: shots }, (_, index) => mockCamera.preview(index))
    renderStrip({ photos, frame, filter, businessName, date }, canvas.current, controller.signal).catch(error => {
      if (!controller.signal.aborted) console.error(error)
    })
    return () => controller.abort()
  }, [frame, filter, shots, businessName, date])

  return <canvas ref={canvas} className="style-sample" aria-hidden="true" />
}

export function StyleView({ t, locale, frames, frame, setFrame, filter, setFilter, shots, onNext, businessName, date }) {
  const filters = ['natural', 'monochrome', 'vintage', 'warm', 'soft', 'sepia']
  const hasFrameChoice = frames.length > 1
  const FrameOption = hasFrameChoice ? 'button' : 'div'
  return (
    <>
      <Heading title={t.styleTitle} hint={t.styleHint} />
      <div className="style-layout">
        <div className="style-stage">
          {frame && <StyleStrip frame={frame} filter={filter} shots={shots} businessName={businessName} date={date} />}
        </div>
        <div className="style-controls">
          <h2>{t.frame}</h2>
          {frames.length === 0 && <p>{t.noFrames}</p>}
          <div className="frame-grid">
            {frames.map(option => (
              <FrameOption key={option.id} className={`choice frame-choice ${hasFrameChoice && option.id === frame?.id ? 'selected' : ''}`} aria-pressed={hasFrameChoice ? option.id === frame?.id : undefined} onClick={hasFrameChoice ? () => setFrame(option.id) : undefined}>
                <span className="frame-swatch" style={{ background: option.background, borderColor: option.accent, color: option.foreground }}><Image size={18} aria-hidden="true" /></span>
                {textFor(option.name, locale)}
              </FrameOption>
            ))}
          </div>
          <h2>{t.filter}</h2>
          <div className="filter-grid">
            {filters.map(option => (
              <button key={option} className={`choice filter-choice ${option === filter ? 'selected' : ''}`} aria-pressed={option === filter} onClick={() => setFilter(option)}>
                <img src={mockCamera.preview(0)} alt="" style={{ filter: filterStyles[option] }} />{t[option]}
              </button>
            ))}
          </div>
          <div className="flow-actions flow-actions-end"><button className="button button-primary" disabled={!frame} onClick={onNext}>{t.continue}</button></div>
        </div>
      </div>
    </>
  )
}

export function CameraView({ t, capturing, count, shot, shots, mirror, online, filter, onStart, flashing }) {
  return (
    <div className="camera-stage">
      <Heading title={capturing ? t.capturing : t.cameraTitle} hint={capturing ? t.look : t.cameraHint} />
      <div className={`camera-preview ${flashing ? 'is-flashing' : ''}`}>
        {online ? <img src={mockCamera.preview(shot.poseIndex)} alt={t.samplePreview} className={mirror ? 'mirrored' : ''} style={{ filter: filterStyles[filter] }} /> :
          <div className="camera-offline" role="status"><Camera size={35} aria-hidden="true" />{t.cameraOffline}</div>}
        {online && <span className="preview-badge"><span />{t.samplePreview}</span>}
        {capturing && <strong className="countdown" aria-live="polite">{flashing ? <Camera size={52} aria-label={t.photo} /> : count}</strong>}
        <span className="shot-count">{t.photo} {shot.index + 1} / {shots}</span>
      </div>
      {!capturing && <div className="flow-actions"><button className="button button-primary" disabled={!online} onClick={onStart}><Camera size={20} aria-hidden="true" />{t.startCamera}</button></div>}
    </div>
  )
}

const printReviewSeconds = 15

export function ReviewView({ t, photos, filter, selected, setSelected, remaining, autoPrint, printPaused, onRetake, onKeep }) {
  const [printSeconds, setPrintSeconds] = useState(printReviewSeconds)

  useEffect(() => {
    if (!autoPrint || printPaused || printSeconds === 0) return
    const timer = setTimeout(() => setPrintSeconds(seconds => seconds - 1), 1000)
    return () => clearTimeout(timer)
  }, [autoPrint, printPaused, printSeconds])

  useEffect(() => {
    if (autoPrint && !printPaused && printSeconds === 0) onKeep()
  }, [autoPrint, printPaused, printSeconds, onKeep])

  return (
    <>
      <Heading title={t.reviewTitle} hint={t.reviewHint} />
      <div className={`review-grid ${photos.length === 6 ? 'six' : ''}`}>
        {photos.map((photo, index) => (
          <button className={`choice photo-choice ${selected === index ? 'selected' : ''}`} aria-pressed={selected === index} key={index} onClick={() => setSelected(index)}>
            <img src={photo} alt={`${t.photoAlt} ${index + 1}`} style={{ filter: filterStyles[filter] }} />
            <span>{t.photo} {index + 1}{selected === index && <Check size={17} aria-hidden="true" />}</span>
          </button>
        ))}
      </div>
      <div className="flow-actions flow-actions-end review-actions">
        {autoPrint && <span role="timer">{t.autoPrintIn(printSeconds)}</span>}
        <span role="status">{remaining ? `${t.retakesLeft} · ${remaining}` : t.noRetakes}</span>
        <button className="button button-secondary" disabled={!remaining} onClick={onRetake}><RotateCcw size={19} aria-hidden="true" />{t.retake}</button>
        <button className="button button-primary" onClick={onKeep}><Check size={19} aria-hidden="true" />{t.keep}</button>
      </div>
    </>
  )
}

function printMessage(t, status) {
  if (!status) return { title: t.printDone, detail: t.printInProgress }
  if (status.state === 'held') return { title: t.printHeld, detail: t.printHeldHint }
  if (status.state === 'attention') return { title: t.printAttention, detail: t.printAttentionHint }
  if (status.physical === 'operator_confirmed' || status.state === 'printed') return { title: t.printDone, detail: t.printReported }
  if (status.state === 'left_queue' || status.state === 'confirmed') return { title: t.printDone, detail: t.printSent }
  return { title: t.printDone, detail: t.printInProgress }
}

export function ResultView({ t, result, qr, digitalAvailable, strips, printStatus, onSheet, onDone }) {
  const handling = result.layout === 'strip-2x6' ? t.stripReady : result.uncut ? t.uncut : result.cutGuide ? t.cut : t.cutAtCenter
  const digitalOnly = strips === 0 && result.digital
  const message = printMessage(t, printStatus)
  const pages = printStatus?.pages ?? Math.ceil(strips / 2)
  return (
    <>
      <Heading title={t.resultTitle} hint={t.resultHint} />
      <div className="result-layout">
        <div className="result-preview"><img src={digitalOnly ? result.digital.url : result.sheet} alt={digitalOnly ? t.digitalTitle : t.previewSheet} /></div>
        <div className="result-options">
          {strips > 0 && <div className="result-item">
            <Printer size={24} aria-hidden="true" />
            <div><h2 role="status">{message.title}</h2><p>{message.detail}</p><p>{strips} {t.strips} · {pages} {pages === 1 ? t.oneSheet : t.sheets}</p><p>{handling}</p><button className="text-button" onClick={onSheet}>{t.previewSheet}</button></div>
          </div>}
          {result.digital && <div className="result-item">
            {digitalAvailable && qr ? <img className="download-qr" src={qr} alt={t.qrAlt} /> : <QrCode size={24} aria-hidden="true" />}
            <div><h2>{t.digitalTitle}</h2><p>{digitalAvailable ? t.qrHint : t.qrExpired}</p>
              {digitalAvailable && <a className="text-button result-download" href={result.digital.url} download={result.digital.filename}><Download size={17} aria-hidden="true" />{t.download}</a>}
            </div>
          </div>}
          <div className="flow-actions"><button className="button button-primary" onClick={onDone}>{t.continue}</button></div>
        </div>
      </div>
    </>
  )
}

export function WorkingView({ t, printing }) {
  const Icon = printing ? Printer : Film
  return <div className="centered-state" role="status">
    <Icon size={44} strokeWidth={1.4} className="working-icon" aria-hidden="true" />
    <Heading title={printing ? t.printWorkingTitle : t.workingTitle} hint={printing ? t.printWorking : t.workingHint} />
  </div>
}
