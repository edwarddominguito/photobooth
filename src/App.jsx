import { useCallback, useEffect, useState } from 'react'
import { Camera, Download, Maximize, Printer, ScanFace, Ticket, Wrench } from 'lucide-react'
import Admin from './admin/Admin.jsx'
import stripExample from './assets/kodak-classic-borderless.png'
import { defaultBusinessName, useBoothStore } from './domain/index.js'
import Kiosk from './kiosk/Kiosk.jsx'
import Dialog from './kiosk/Dialog.jsx'
import { copy } from './kiosk/copy.js'
import { lookupDownload } from './kiosk/downloads.js'

function Brand({ name, label }) {
  return (
    <div className="brand">
      <div className="brand-icon"><Camera aria-hidden="true" size={25} strokeWidth={1.6} /></div>
      <div className="brand-type"><span>{name}</span><span>{label}</span></div>
    </div>
  )
}

function Welcome({ t, onStart, onCode, paused, location }) {
  const steps = [[Ticket, t.pick, t.pickHint], [ScanFace, t.pose, t.poseHint], [Printer, t.take, t.takeHint]]
  return (
    <main className="welcome page-width">
      <section className="welcome-hero" aria-labelledby="welcome-title">
        <div className="hero-copy">
          <p className="eyebrow hero-location"><span aria-hidden="true" />{location?.toUpperCase() || t.location}</p>
          <h1 id="welcome-title">{t.title1}<br /><em>{t.title2}</em></h1>
          <p className="hero-intro">{t.welcome}</p>
          {paused ? (
            <div className="notice" role="status"><strong>{t.maintenanceNotice}</strong><p>{t.maintenanceHint}</p></div>
          ) : (
            <div className="hero-actions">
              <button className="button button-primary hero-start" onClick={onStart}>
                <Camera aria-hidden="true" size={21} /> {t.start}
              </button>
              <button className="text-button access-link" onClick={onCode}>{t.codeLink}</button>
            </div>
          )}
        </div>
        <figure className="hero-art">
          <img src={stripExample} width={600} height={1800} alt="" fetchPriority="high" />
        </figure>
      </section>
      <ul className="welcome-steps" aria-label={t.boothLabel}>
        {steps.map(([Icon, title, description]) => (
          <li key={title}>
            <span className="step-icon"><Icon size={23} strokeWidth={1.6} aria-hidden="true" /></span>
            <span><strong>{title}</strong><span>{description}</span></span>
          </li>
        ))}
      </ul>
    </main>
  )
}

function DigitalLink({ token, t }) {
  const [available, setAvailable] = useState(() => lookupDownload(token))
  useEffect(() => {
    if (!available) return
    const timer = setTimeout(() => setAvailable(null), Math.max(0, available.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [available])
  return (
    <main className="page-width flow standalone-link">
      <h1>{t.digitalTitle}</h1>
      {available ? (
        <a className="button button-primary" href={available.url} download={available.filename}><Download size={19} />{t.download}</a>
      ) : <p>{t.qrExpired}</p>}
      <a className="text-button" href="#">{t.home}</a>
    </main>
  )
}

export default function App() {
  const { data, actions } = useBoothStore()
  const [locale, setLocale] = useState('en')
  const [flow, setFlow] = useState(null)
  const [admin, setAdmin] = useState(false)
  const [privacy, setPrivacy] = useState(false)
  const [fullscreenError, setFullscreenError] = useState(false)
  const [hash, setHash] = useState(() => window.location.hash)
  const exitFlow = useCallback(() => setFlow(null), [])
  const t = copy[locale]
  const token = hash.startsWith('#demo-download/') ? hash.slice('#demo-download/'.length) : ''
  const name = data.settings.businessName || defaultBusinessName

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  useEffect(() => {
    const syncHash = () => setHash(window.location.hash)
    window.addEventListener('hashchange', syncHash)
    return () => window.removeEventListener('hashchange', syncHash)
  }, [])

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
      setFullscreenError(false)
    } catch {
      setFullscreenError(true)
    }
  }

  return (
    <div className="app-shell">
      <header className="site-header" hidden={admin}>
        <div className="page-width header-inner">
          <Brand name={name} label={t.boothLabel} />
          <div className="language-picker" role="group" aria-label="Language / Pinulongan">
            <button className={locale === 'en' ? 'selected' : ''} lang="en" aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>English</button>
            <button className={locale === 'ceb' ? 'selected' : ''} lang="ceb" aria-pressed={locale === 'ceb'} onClick={() => setLocale('ceb')}>Bisaya</button>
          </div>
        </div>
      </header>
      {token && !admin && <DigitalLink key={token} token={token} t={t} />}
      {admin && <Admin data={data} actions={actions} locale={locale} onExit={() => setAdmin(false)} />}
      {!flow && !admin && !token && <Welcome t={t} paused={data.settings.maintenance} location={data.settings.location} onStart={() => setFlow('package')} onCode={() => setFlow('access')} />}
      {flow && (
        <div className="kiosk-host" hidden={admin || Boolean(token)}>
          <Kiosk data={data} actions={actions} locale={locale} initialStep={flow} active={!admin && !token} onExit={exitFlow} />
        </div>
      )}
      <footer className="site-footer" hidden={admin}>
        <div className="page-width footer-inner">
          <span className="demo-indicator"><span aria-hidden="true" />{t.demo}</span>
          <nav aria-label="Booth controls">
            <button className="footer-action" onClick={() => setPrivacy(true)}>{t.privacy}</button>
            <button className="footer-action footer-icon" onClick={toggleFullscreen} aria-label={t.fullscreen} title={t.fullscreen}><Maximize aria-hidden="true" size={17} /></button>
            {!admin && <button className="footer-action" onClick={() => setAdmin(true)}><Wrench aria-hidden="true" size={15} />{t.maintenance}</button>}
          </nav>
        </div>
        {fullscreenError && <div className="page-width fullscreen-notice" role="status">{t.genericError}</div>}
      </footer>
      {privacy && (
        <Dialog title={t.privacy} onClose={() => setPrivacy(false)} closeLabel={t.close}>
          <p>{t.privacyBody}</p>
          <button className="button button-primary" onClick={() => setPrivacy(false)}>{t.close}</button>
        </Dialog>
      )}
    </div>
  )
}
