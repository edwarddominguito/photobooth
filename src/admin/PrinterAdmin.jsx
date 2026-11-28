import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, FlaskConical, Printer, RefreshCw, Save, X } from 'lucide-react'
import { mockCamera, renderTestSheet } from '../domain/index.js'
import { copy } from '../kiosk/copy.js'
import { createPrintAdmin } from './printService.js'

const dateTime = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })
const formatDate = value => Number.isFinite(Date.parse(value)) ? dateTime.format(new Date(value)) : '—'

function stateLabel(state, t) {
  const labels = {
    queued: ['Queued', 'Naa sa pila'],
    held: ['Held: auto print off', 'Gihuptan: off ang auto print'],
    submitting: ['Sending to Windows', 'Gipadala sa Windows'],
    spooled: ['Accepted by Windows spooler', 'Gidawat sa Windows spooler'],
    printing: ['Printing (spooler)', 'Nag-print (spooler)'],
    attention: ['Needs attention', 'Kinahanglan tan-awon'],
    printed: ['Driver reported printed', 'Ang driver nag-ingon na-print'],
    left_queue: ['Left Windows queue', 'Migawas sa Windows queue'],
    confirmed: ['Confirmed by operator', 'Gikumpirma sa operator'],
    failed: ['Failed: not sent', 'Napakyas: wala mapadala'],
    ambiguous: ['Uncertain: check Windows queue', 'Dili sigurado: susiha ang Windows queue'],
    canceled: ['Canceled', 'Gikansela'],
  }
  return t(...(labels[state] ?? [state, state]))
}

function reasonLabel(reason, t) {
  if (!reason) return null
  const extra = {
    auto_print_disabled: ['Automatic printing was off when this job arrived.', 'Off ang awtomatikong pag-print pag-abot niini nga trabaho.'],
    canceled_by_admin: ['Canceled by an administrator.', 'Gikansela sa administrator.'],
    removed_from_windows_queue: ['Removed from the Windows print queue.', 'Gitangtang sa Windows print queue.'],
    stuck_in_queue: ['In the Windows queue for over 30 minutes.', 'Kapin 30 minutos na sa Windows queue.'],
    job_paused: ['Paused in the Windows queue.', 'Naka-pause sa Windows queue.'],
    job_deleting: ['Windows is deleting this job.', 'Gitangtang sa Windows kini nga trabaho.'],
  }
  if (extra[reason]) return t(...extra[reason])
  const language = copy[t('en', 'ceb')]
  return typeof language[reason] === 'string' ? language[reason] : reason
}

function physicalLabel(job, t) {
  if (job.physical === 'operator_confirmed') return t('Paper output confirmed by operator', 'Gikumpirma sa operator ang papel')
  if (job.physical === 'driver_reported') return t('Printer driver reported printed. Not verified at the outlet.', 'Ang driver nag-ingon na-print. Wala masusi sa outlet.')
  if (['spooled', 'printing', 'attention', 'left_queue'].includes(job.state)) return t('Paper output unverified', 'Wala makumpirma ang papel')
  return null
}

function printerStatusLabel(status, t) {
  if (!status) return t('Unknown', 'Wala mahibal-i')
  if (status.ready) {
    const warning = status.warning === 'paper_low' ? t(' · paper low', ' · gamay na lang ang papel') : status.warning === 'ink_low' ? t(' · ink low', ' · gamay na lang ang tinta') : ''
    return (status.busy ? t('Ready · printing', 'Andam · nag-print') : t('Ready', 'Andam')) + warning
  }
  return reasonLabel(status.reason, t)
}

function PinForm({ t, onSubmit, message }) {
  const [pin, setPin] = useState('')
  return <section className="admin-panel">
    <h2>{t('Print service access', 'Access sa print service')}</h2>
    <p className="admin-hint">{message}</p>
    <form className="admin-backup-form" onSubmit={event => { event.preventDefault(); onSubmit(pin) }}>
      <label className="admin-field">{t('Print service administrator PIN', 'Administrator PIN sa print service')}
        <input type="password" value={pin} onChange={event => setPin(event.target.value)} autoComplete="off" required />
      </label>
      <button className="admin-button admin-button--primary" type="submit">{t('Unlock printer settings', 'Ablihi ang printer settings')}</button>
    </form>
  </section>
}

function Select({ label, name, value, options, onChange }) {
  return <label className="admin-field">{label}
    <select name={name} defaultValue={value} onChange={onChange}>
      {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
    </select>
  </label>
}

function NumberField({ label, name, value, ...props }) {
  return <label className="admin-field">{label}<input name={name} type="number" defaultValue={value} required {...props} /></label>
}

function SettingsForm({ status, printers, api, run, busy, t }) {
  const { config } = status
  const [printer, setPrinter] = useState(config.printerName)
  const [papers, setPapers] = useState(null)
  const effectivePrinter = printer || status.printer.name

  useEffect(() => {
    let current = true
    setPapers(null)
    if (effectivePrinter) api.capabilities(effectivePrinter).then(result => current && setPapers(result.papers ?? []), () => current && setPapers([]))
    return () => { current = false }
  }, [api, effectivePrinter])

  function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    run('save', () => api.saveConfig({
      printerName: values.get('printerName'),
      autoPrint: values.has('autoPrint'),
      layout: values.get('layout'),
      paperName: values.get('paperName'),
      orientation: values.get('orientation'),
      quality: values.get('quality'),
      copies: Number(values.get('copies')),
      fit: values.get('fit'),
      cutGuide: values.get('cutGuide'),
      offsetXmm: Number(values.get('offsetXmm')),
      offsetYmm: Number(values.get('offsetYmm')),
      scalePercent: Number(values.get('scalePercent')),
      imageRetentionDays: Number(values.get('imageRetentionDays')),
    }), t('Printer settings saved.', 'Natipigan ang printer settings.'))
  }

  const printerOptions = [['', t('Automatic: Epson L3210, else the Windows default', 'Awtomatiko: Epson L3210, o ang default sa Windows')],
    ...printers.map(item => [item.name, `${item.name}${item.virtual ? t(' (virtual)', ' (virtual)') : ''}${item.status?.ready ? '' : ` · ${printerStatusLabel(item.status, t)}`}`])]
  if (config.printerName && !printers.some(item => item.name === config.printerName)) printerOptions.push([config.printerName, `${config.printerName} · ${t('not installed', 'wala ma-install')}`])
  const paperOptions = [['', t('Automatic: match the layout size', 'Awtomatiko: ipares sa gidak-on sa layout')], ...(papers ?? []).map(paper => [paper.name, `${paper.name} (${(paper.width / 100).toFixed(2)}×${(paper.height / 100).toFixed(2)} in)`])]
  if (config.paperName && !(papers ?? []).some(paper => paper.name === config.paperName)) paperOptions.push([config.paperName, config.paperName])

  return <section className="admin-panel"><h2>{t('Printer settings', 'Printer settings')}</h2>
    <form className="admin-editor admin-settings-form" onSubmit={submit}>
      <fieldset><legend>{t('Printer', 'Printer')}</legend>
        <div className="admin-form-grid">
          <Select label={t('Windows printer', 'Windows printer')} name="printerName" value={config.printerName} options={printerOptions} onChange={event => setPrinter(event.target.value)} />
          <Select key={papers ? 'loaded' : 'loading'} label={t('Driver paper size', 'Gidak-on sa papel sa driver')} name="paperName" value={config.paperName} options={paperOptions} />
        </div>
        <div className="admin-toggle-group"><label className="admin-toggle"><input name="autoPrint" type="checkbox" defaultChecked={config.autoPrint} />{t('Send to the printer when the customer presses Print Photo (off: hold for the attendant)', 'Ipadala sa printer inig pindot sa customer sa Print Photo (off: huptan para sa attendant)')}</label></div>
      </fieldset>
      <fieldset><legend>{t('Layout and quality', 'Layout ug kalidad')}</legend>
        <div className="admin-form-grid">
          <Select label={t('Print layout', 'Layout sa print')} name="layout" value={config.layout} options={[
            ['sheet-4x6', t('4×6 in photo paper with two 2×6 strips', '4×6 nga photo paper nga may duha ka 2×6 strip')],
            ['strip-2x6', t('Single 2×6 in strip (needs a 2×6 driver size)', 'Usa ka 2×6 nga strip (kinahanglan og 2×6 sa driver)')],
            ['a4-centered', t('4×6 sheet centered on A4 (testing)', '4×6 sa tunga sa A4 (pagsulay)')],
          ]} />
          <Select label={t('Image placement', 'Pagbutang sa hulagway')} name="fit" value={config.fit} options={[
            ['fill', t('Fill the paper edge to edge (borderless)', 'Pun-a ang papel hangtod sa kilid (borderless)')],
            ['fit', t('Fit inside the printable area (may leave margins)', 'Isulod sa printable area (basin adunay margin)')],
          ]} />
          <Select label={t('Print quality', 'Kalidad sa print')} name="quality" value={config.quality} options={[['high', t('High (photo)', 'Taas (photo)')], ['normal', t('Normal', 'Normal')], ['draft', t('Draft', 'Draft')]]} />
          <Select label={t('Orientation', 'Oryentasyon')} name="orientation" value={config.orientation} options={[['portrait', t('Portrait', 'Portrait')], ['landscape', t('Landscape (rotates the artwork)', 'Landscape (iliko ang hulagway)')]]} />
          <NumberField label={t('Copies of each sheet', 'Kopya sa matag papel')} name="copies" value={config.copies} min="1" max="10" />
          <Select label={t('Cutting guide on 4×6 sheets', 'Giya sa pagputol sa 4×6')} name="cutGuide" value={config.cutGuide} options={[['ticks', t('Small marks at the top and bottom', 'Gagmay nga marka sa ibabaw ug ubos')], ['line', t('Dashed line down the center', 'Putol-putol nga linya sa tunga')], ['none', t('None', 'Wala')]]} />
        </div>
        <p className="admin-hint">{t('Booth settings still control whether a cutting guide appears at all. Paper type (glossy) and the Epson borderless expansion are set in the Windows printing preferences.', 'Ang Booth settings gihapon ang modesisyon kung makita ang giya sa pagputol. Ang klase sa papel (glossy) ug Epson borderless expansion gi-set sa Windows printing preferences.')}</p>
      </fieldset>
      <fieldset><legend>{t('Calibration', 'Kalibrasyon')}</legend>
        <div className="admin-form-grid">
          <NumberField label={t('Horizontal offset (mm)', 'Pahigda nga offset (mm)')} name="offsetXmm" value={config.offsetXmm} min="-10" max="10" step="0.1" />
          <NumberField label={t('Vertical offset (mm)', 'Patindog nga offset (mm)')} name="offsetYmm" value={config.offsetYmm} min="-10" max="10" step="0.1" />
          <NumberField label={t('Scale (%)', 'Gidak-on (%)')} name="scalePercent" value={config.scalePercent} min="90" max="110" step="0.1" />
          <NumberField label={t('Keep print images for reprints (days)', 'Tipigi ang mga hulagway para sa reprint (adlaw)')} name="imageRetentionDays" value={config.imageRetentionDays} min="0" max="90" />
        </div>
      </fieldset>
      <div className="admin-savebar">
        <button type="submit" className="admin-button admin-button--primary" disabled={Boolean(busy)}><Save size={17} aria-hidden="true" />{t('Save printer settings', 'Tipigi ang printer settings')}</button>
      </div>
    </form>
  </section>
}

function JobActions({ job, run, api, busy, t }) {
  const key = action => `${action}:${job.id}`
  const button = (action, label, handler, message, confirmText) => <button key={action} className="admin-button admin-button--small" disabled={Boolean(busy)} onClick={() => {
    if (confirmText && !window.confirm(confirmText)) return
    run(key(action), handler, message)
  }}>{label}</button>
  const actions = []
  if (job.state === 'held') actions.push(button('release', t('Print now', 'I-print karon'), () => api.release(job.id), t('Job released to the printer.', 'Gipadala na sa printer ang trabaho.')))
  if (job.state === 'failed') actions.push(button('retry', t('Retry', 'Sulayi pag-usab'), () => api.retry(job.id), t('Job queued again.', 'Gibalik sa pila ang trabaho.')))
  if (job.state === 'ambiguous') {
    actions.push(button('retry', t('Retry anyway', 'Sulayi gihapon'), () => api.retry(job.id, true), t('Job queued again.', 'Gibalik sa pila ang trabaho.'),
      t('Windows may already have this job. Check the Windows print queue and the printer outlet first. Retry anyway?', 'Basin naa na sa Windows kini nga trabaho. Susiha una ang Windows print queue ug ang outlet sa printer. Sulayi gihapon?')))
  }
  if (['spooled', 'printing', 'attention', 'printed', 'left_queue'].includes(job.state) && job.physical !== 'operator_confirmed') {
    actions.push(button('confirm', t('Mark printed', 'Markahi nga na-print'), () => api.confirm(job.id), t('Marked as physically printed.', 'Gimarkahan nga na-print sa papel.')))
  }
  if (['queued', 'held', 'failed', 'ambiguous', 'spooled', 'printing', 'attention'].includes(job.state)) {
    const inWindows = ['spooled', 'printing', 'attention'].includes(job.state)
    actions.push(button('cancel', inWindows ? t('Cancel in Windows', 'Kanselaha sa Windows') : t('Cancel', 'Kanselaha'), () => api.cancel(job.id), t('Job canceled.', 'Gikansela ang trabaho.'),
      t('Cancel this print job? The customer is not charged again if you reprint later.', 'Kanselahon kini nga print job? Dili na pabayron pag-usab ang customer kung mag-reprint ka.')))
  }
  if (['printed', 'left_queue', 'confirmed', 'canceled'].includes(job.state) && !job.imagePurged && job.kind !== 'test') {
    actions.push(button('reprint', t('Reprint', 'I-print pag-usab'), () => api.reprint(job.id), t('Reprint queued. The customer was not charged.', 'Gipila ang reprint. Wala pabayra ang customer.'),
      t('Print this job again? This uses paper and ink but does not charge the customer.', 'I-print pag-usab kini? Mogamit kini og papel ug tinta apan dili pabayran ang customer.')))
  }
  return actions.length ? <div className="admin-table-actions">{actions}</div> : '—'
}

function Jobs({ jobs, filter, setFilter, sessions, api, run, busy, t }) {
  const references = useMemo(() => new Map(sessions.map(session => [session.id, session.reference])), [sessions])
  const filters = [['pending', t('Pending and printing', 'Naghulat ug nag-print')], ['failed', t('Failed', 'Napakyas')], ['history', t('Print history', 'Kasaysayan sa pag-print')]]
  const kinds = { session: t('Session', 'Sesyon'), reprint: t('Admin reprint', 'Reprint sa admin'), test: t('Test print', 'Test print') }
  return <section className="admin-panel">
    <div className="admin-panel-heading"><h2>{t('Print queue', 'Pila sa pag-print')}</h2>
      <div className="admin-segmented" role="group" aria-label={t('Filter jobs', 'Salaon ang mga trabaho')}>
        {filters.map(([value, label]) => <button key={value} type="button" className="admin-button admin-button--small" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
      </div>
    </div>
    <div className="admin-table-wrap">
      {jobs.length ? <table className="admin-table">
        <thead><tr><th scope="col">{t('Job', 'Trabaho')}</th><th scope="col">{t('Pages', 'Pahina')}</th><th scope="col">{t('Status', 'Kahimtang')}</th><th scope="col">{t('Actions', 'Aksyon')}</th></tr></thead>
        <tbody>{jobs.map(job => <tr key={job.id}>
          <td><strong>{job.reference}</strong>
            <small>{kinds[job.kind] ?? job.kind}{job.sessionId && references.has(job.sessionId) ? ` · ${references.get(job.sessionId)}` : ''}</small>
            <small>{formatDate(job.createdAt)}{job.attempts > 1 ? ` · ${t('attempts', 'pagsulay')}: ${job.attempts}` : ''}</small>
          </td>
          <td>{job.pages}<small>{job.layout}</small></td>
          <td><span className={`admin-status admin-status--print-${job.state}`}>{stateLabel(job.state, t)}</span>
            {job.reason && <small>{reasonLabel(job.reason, t)}</small>}
            {physicalLabel(job, t) && <small>{physicalLabel(job, t)}</small>}
            {job.windowsStatus && <small>{t('Windows', 'Windows')}: {job.windowsStatus}</small>}
            {job.message && <small>{job.message}</small>}
            {job.printerName && <small>{job.printerName}</small>}
          </td>
          <td><JobActions job={job} api={api} run={run} busy={busy} t={t} /></td>
        </tr>)}</tbody>
      </table> : <p className="admin-empty">{t('No print jobs in this list.', 'Walay print job niini nga lista.')}</p>}
    </div>
  </section>
}

export default function PrinterAdmin({ pin: initialPin, data, t }) {
  const [pin, setPin] = useState(initialPin)
  const api = useMemo(() => createPrintAdmin(pin), [pin])
  const [status, setStatus] = useState(null)
  const [printers, setPrinters] = useState([])
  const [jobs, setJobs] = useState([])
  const [filter, setFilter] = useState('pending')
  const [notice, setNotice] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [busy, setBusy] = useState(null)
  const busyRef = useRef(null)

  const load = useCallback(async (refreshPrinters = false) => {
    try {
      const [nextStatus, nextPrinters, nextJobs] = await Promise.all([api.status(), api.printers(refreshPrinters), api.jobs(filter)])
      setStatus(nextStatus)
      setPrinters(nextPrinters.printers)
      setJobs(nextJobs.jobs)
      setLoadError(null)
    } catch (error) {
      setLoadError(error)
    }
  }, [api, filter])

  useEffect(() => {
    load()
    const timer = setInterval(() => { if (!busyRef.current) load() }, 4000)
    return () => clearInterval(timer)
  }, [load])

  // One action at a time, so repeated taps cannot send duplicate requests.
  async function run(key, action, message) {
    if (busyRef.current) return
    busyRef.current = key
    setBusy(key)
    try {
      await action()
      setNotice({ message })
      await load()
    } catch (error) {
      setNotice({ error: true, message: error.message })
    } finally {
      busyRef.current = null
      setBusy(null)
    }
  }

  async function testPrint() {
    const layout = status.config.layout
    const photos = [0, 1, 2, 3].map(index => mockCamera.capture(index))
    run('test', async () => {
      const image = await renderTestSheet({ layout, cutGuideStyle: status.config.cutGuide, photos, businessName: data.settings.businessName })
      await api.test(image, layout)
    }, t('Test photo sent to the print queue.', 'Gipadala sa pila ang test photo.'))
  }

  if (loadError?.status === 401 || loadError?.status === 429) {
    return <PinForm t={t} message={loadError.status === 429 ? loadError.message : t('The print service uses its own administrator PIN (KODAK_ADMIN_PIN). Enter it to manage printing.', 'Ang print service adunay kaugalingong administrator PIN (KODAK_ADMIN_PIN). Isulod kini aron madumala ang pag-print.')} onSubmit={setPin} />
  }
  if (loadError?.code === 'admin_pin_unconfigured') {
    return <section className="admin-panel"><h2>{t('Printer', 'Printer')}</h2>
      <p className="admin-error" role="alert">{t('Set KODAK_ADMIN_PIN in the local configuration and restart the print service.', 'I-set ang KODAK_ADMIN_PIN sa lokal nga configuration ug i-restart ang print service.')}</p>
    </section>
  }
  if (!status) {
    return <section className="admin-panel"><h2>{t('Printer', 'Printer')}</h2>
      <p className={loadError ? 'admin-error' : 'admin-hint'} role={loadError ? 'alert' : 'status'}>{loadError
        ? t('The local print service is not running. On the booth PC run "npm.cmd run print-service" (or "npm.cmd run booth"), then reopen this page.', 'Wala nagdagan ang local print service. Sa booth PC, i-run ang "npm.cmd run print-service" (o "npm.cmd run booth"), dayon ablihi pag-usab kini nga page.')
        : t('Connecting to the print service…', 'Nagkonektar sa print service…')}</p>
    </section>
  }

  const printer = status.printer
  return <>
    {notice && <div className={`admin-notice${notice.error ? ' admin-notice--error' : ''}`} role={notice.error ? 'alert' : 'status'}>{!notice.error && <Check size={19} aria-hidden="true" />}<span>{notice.message}</span><button type="button" aria-label={t('Dismiss message', 'Sirad-i ang mensahe')} onClick={() => setNotice(null)}><X size={18} /></button></div>}
    {loadError && <div className="admin-notice admin-notice--error" role="alert"><span>{t('Lost contact with the print service. Showing the last known status.', 'Naputol ang koneksyon sa print service. Gipakita ang katapusang nahibal-an nga kahimtang.')}</span></div>}
    <div className="admin-grid-two">
      <section className="admin-panel">
        <div className="admin-panel-heading"><h2>{t('Printer status', 'Kahimtang sa printer')}</h2>
          <button className="admin-button admin-button--small" disabled={Boolean(busy)} onClick={() => run('refresh', () => load(true), t('Printer list refreshed.', 'Na-refresh ang lista sa printer.'))}><RefreshCw size={16} aria-hidden="true" />{t('Detect printers', 'Pangitaa ang mga printer')}</button>
        </div>
        <dl className="admin-summary">
          <div><dt><Printer size={19} aria-hidden="true" />{t('Printer', 'Printer')}</dt><dd>{printer.name ?? t('None selected', 'Walay napili')}{printer.autoDetected && printer.name ? t(' (auto)', ' (awto)') : ''}</dd></div>
          <div><dt>{t('Windows status', 'Kahimtang sa Windows')}</dt><dd><span className={`admin-status admin-status--${printer.status?.ready ? 'online' : 'offline'}`}>{printerStatusLabel(printer.status, t)}</span></dd></div>
          <div><dt>{t('Driver and port', 'Driver ug port')}</dt><dd>{printer.driver ? `${printer.driver} · ${printer.port}` : '—'}</dd></div>
          <div><dt>{t('Automatic printing', 'Awtomatikong pag-print')}</dt><dd>{status.config.autoPrint ? t('On', 'On') : t('Off: jobs wait for release', 'Off: maghulat ang mga trabaho')}</dd></div>
          <div><dt>{t('Pending · failed', 'Naghulat · napakyas')}</dt><dd>{['queued', 'held', 'submitting', 'spooled', 'printing', 'attention'].reduce((sum, key) => sum + (status.counts[key] ?? 0), 0)} · {(status.counts.failed ?? 0) + (status.counts.ambiguous ?? 0)}</dd></div>
        </dl>
        {status.service.dryRun && <p className="admin-hint">{t('Dry-run mode: jobs are saved as PNG files and nothing reaches a printer.', 'Dry-run mode: ang mga trabaho gitipigan isip PNG ug walay moabot sa printer.')}</p>}
        <p className="admin-hint">{t('Windows reports that the spooler accepted a job. Many USB inkjet drivers cannot confirm that paper came out, so check the outlet and use Mark printed.', 'Ang Windows nag-report kung gidawat sa spooler ang trabaho. Daghang USB inkjet driver dili makakumpirma nga migawas ang papel, busa susiha ang outlet ug gamita ang Markahi nga na-print.')}</p>
      </section>
      <section className="admin-panel"><h2>{t('Test print', 'Test print')}</h2>
        <p className="admin-hint">{t('Prints the sample portraits with a red edge line and 3 mm / 5 mm guides. If the red line is fully visible, the output is truly borderless. Adjust offset and scale until the guides look even.', 'Mag-print sa sample nga litrato nga may pula nga linya sa kilid ug 3 mm / 5 mm nga giya. Kung makita ang tibuok pula nga linya, tinuod nga borderless ang output. Usba ang offset ug scale hangtod managsama ang mga giya.')}</p>
        <div className="admin-savebar"><button className="admin-button admin-button--primary" disabled={Boolean(busy)} onClick={testPrint}><FlaskConical size={17} aria-hidden="true" />{busy === 'test' ? t('Sending…', 'Gipadala…') : t('Print test photo', 'I-print ang test photo')}</button></div>
      </section>
    </div>
    <SettingsForm key={JSON.stringify(status.config)} status={status} printers={printers} api={api} run={run} busy={busy} t={t} />
    <Jobs jobs={jobs} filter={filter} setFilter={setFilter} sessions={data.sessions} api={api} run={run} busy={busy} t={t} />
  </>
}
