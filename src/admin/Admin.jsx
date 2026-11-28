import { useState } from 'react'
import { Activity, Archive, ArrowLeft, Camera, Check, ChevronRight, CircleDollarSign, Download, Image, LockKeyhole, Package, Plus, Printer, PrinterCheck, Settings, X } from 'lucide-react'
import { copy } from '../kiosk/copy.js'
import { BoothSettings, FrameEditor, PackageEditor, PromotionEditor } from './Editors.jsx'
import PrinterAdmin from './PrinterAdmin.jsx'
import { verifyOperator } from './printService.js'
import './admin.css'

const prices = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' })
const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' })
const dateTime = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })
const money = (cents) => prices.format((cents ?? 0) / 100)
const formatDate = (value) => Number.isFinite(Date.parse(value)) ? dateTime.format(new Date(value)) : '—'

function dayKey(value) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const fields = Object.fromEntries(dateParts.formatToParts(date).map(({ type, value }) => [type, value]))
  return `${fields.year}-${fields.month}-${fields.day}`
}

const fileDate = () => dayKey(new Date())

function downloadFile(contents, type, name) {
  const url = URL.createObjectURL(new Blob([contents], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function csvCell(value) {
  const raw = String(value ?? '')
  const cell = typeof value === 'string' && /^[=+@\-\t\r\n]/.test(raw) ? `'${raw}` : raw
  return `"${cell.replaceAll('"', '""')}"`
}

function exportSales(payments, sessions) {
  const rows = payments.map((payment) => [
    payment.reference,
    sessions.find(({ id }) => id === payment.sessionId)?.plan?.name?.en,
    payment.method,
    payment.status,
    (payment.amountCents ?? 0) / 100,
    payment.createdAt,
    payment.confirmedAt,
  ])
  rows.unshift(['Reference', 'Package', 'Method', 'Status', 'Amount (PHP)', 'Created (UTC)', 'Confirmed (UTC)'])
  downloadFile('\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n'), 'text/csv;charset=utf-8', `kodak-sales-${fileDate()}.csv`)
}

function BoothMark({ name }) {
  return <span className="admin-mark"><Camera aria-hidden="true" size={24} /><span>{name}<span>PHOTO BOOTH</span></span></span>
}

function Gate({ onAuth, onExit, name, t, messages }) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  async function submit(event) {
    event.preventDefault()
    if (checking) return
    const enteredPin = pin.trim()
    setChecking(true)
    setError('')
    const result = await verifyOperator(enteredPin)
    setChecking(false)
    setPin('')
    if (result.role) onAuth(result.role, enteredPin)
    else setError(result.error)
  }

  return <main className="admin-gate admin-area">
    <div className="admin-gate-top"><BoothMark name={name} /><button className="admin-button admin-button--quiet" onClick={onExit}><ArrowLeft size={18} />{t('Back to booth', 'Balik sa booth')}</button></div>
    <div className="admin-login">
      <div className="admin-login-icon"><LockKeyhole size={25} aria-hidden="true" /></div>
      <h1>{t('Maintenance access', 'Maintenance access')}</h1>
      <p>{t('Enter your operator PIN to open the booth controls.', 'Isulod ang operator PIN aron maablihan ang mga kontrol sa booth.')}</p>
      <form onSubmit={submit}>
        <label className="admin-field">{t('Operator PIN', 'Operator PIN')}<input type="password" value={pin} onChange={(event) => { setPin(event.target.value); setError('') }} inputMode="numeric" autoComplete="off" maxLength={32} readOnly={checking} aria-invalid={error === 'operatorInvalidPin'} aria-describedby={error ? 'admin-pin-error' : undefined} autoFocus required /></label>
        {error && <p className="admin-error" id="admin-pin-error" role="alert">{messages[error]}</p>}
        <button className="admin-button admin-button--primary" type="submit" disabled={checking}>{checking ? messages.operatorChecking : t('Unlock controls', 'Ablihi ang mga kontrol')}<ChevronRight size={18} aria-hidden="true" /></button>
      </form>
    </div>
  </main>
}

function Status({ value, t }) {
  const options = {
    confirmed: ['Confirmed', 'Nakumpirma'], paid: ['Paid', 'Bayad na'], pending: ['Pending', 'Naghulat'],
    awaiting_payment: ['Awaiting payment', 'Naghulat sa bayad'],
    rejected: ['Rejected', 'Gibalibaran'], queued: ['Queued', 'Naghulat sa pila'],
    submitted: ['Accepted by Windows', 'Gidawat sa Windows'], held: ['Waiting for attendant', 'Naghulat sa attendant'],
    completed: ['Completed', 'Nahuman'], complete: ['Complete', 'Nahuman'], failed: ['Failed', 'Napakyas'],
    recovery: ['Needs recovery', 'Kinahanglang ibalik'], canceled: ['Canceled', 'Gikansela'],
    online: ['Connected', 'Konektado'], offline: ['Disconnected', 'Naputol ang koneksyon'],
  }
  return <span className={`admin-status admin-status--${value}`}>{t(...(options[value] ?? [value, value]))}</span>
}

function DataTable({ headings, children, empty }) {
  return <div className="admin-table-wrap">
    {children.length ? <table className="admin-table">
      <thead><tr>{headings.map((heading, index) => <th scope="col" key={index}>{heading}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table> : <p className="admin-empty">{empty}</p>}
  </div>
}

function Overview({ data, t }) {
  const now = fileDate()
  const date = new Date(`${now}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  const week = date.toISOString().slice(0, 10)
  const month = now.slice(0, 7)
  const paid = data.payments.filter((payment) => payment.confirmedAt && ['confirmed', 'paid'].includes(payment.status))
  const revenue = (matches) => paid.filter((payment) => matches(dayKey(payment.confirmedAt)))
    .reduce((total, payment) => total + payment.amountCents, 0)
  const monthRevenue = revenue((stamp) => stamp.startsWith(month))
  const expense = data.printJobs.filter((job) => dayKey(job.createdAt).startsWith(month))
    .reduce((total, job) => total + (job.costCents ?? 0), 0)
  const sessionsById = new Map(data.sessions.map((session) => [session.id, session]))
  const packagesById = new Map(data.packages.map((item) => [item.id, item]))
  const totals = new Map()
  for (const payment of paid) {
    const plan = sessionsById.get(payment.sessionId)?.plan
    if (plan?.name) {
      const id = plan.packageId ?? plan.name.en
      const name = packagesById.get(id)?.name ?? plan.name
      const count = (totals.get(id)?.count ?? 0) + 1
      totals.set(id, { id, name: name[t('en', 'ceb')] ?? name.en, count })
    }
  }
  const best = [...totals.values()].sort((a, b) => b.count - a.count).slice(0, 4)

  return <>
    <div className="admin-metrics">
      {[[t('Today', 'Karong adlawa'), revenue((stamp) => stamp === now)], [t('This week', 'Karong semanaha'), revenue((stamp) => stamp >= week && stamp <= now)], [t('This month', 'Karong bulana'), monthRevenue]].map(([label, total]) => <article className="admin-metric" key={label}><span>{label}</span><strong>{money(total)}</strong></article>)}
    </div>
    <div className="admin-grid-two">
      <section className="admin-panel"><h2>{t('Operating summary', 'Kinatibuk-ang operasyon')}</h2>
        <dl className="admin-summary">
          <div><dt>{t('Completed sessions', 'Nahuman nga mga sesyon')}</dt><dd>{data.sessions.filter(({ status }) => status === 'complete').length}</dd></div>
          <div><dt>{t('Estimated consumables this month', 'Gibanabanang gasto sa suplay karong bulana')}</dt><dd>{money(expense)}</dd></div>
          <div><dt>{t('Estimated operating profit this month', 'Gibanabanang ganansya karong bulana')}</dt><dd>{money(monthRevenue - expense)}</dd></div>
        </dl>
        <p className="admin-hint">{t('Estimated profit subtracts paper and ink costs from confirmed sales.', 'Gikuhaan sa gibanabanang gasto sa papel ug tinta ang nakumpirmang halin.')}</p>
      </section>
      <section className="admin-panel"><h2>{t('Best-selling packages', 'Pinakahalin nga mga package')}</h2>
        {best.length ? <dl className="admin-summary">{best.map(({ id, name, count }) => <div key={id}><dt>{name}</dt><dd>{count}</dd></div>)}</dl> : <p className="admin-empty">{t('Confirmed sales will appear here.', 'Dinhi makita ang nakumpirmang halin.')}</p>}
      </section>
    </div>
  </>
}

function Sales({ data, actions, run, t }) {
  const payments = [...data.payments].reverse()
  const sessionPlans = new Map(data.sessions.map((session) => [session.id, session.plan]))
  const methods = {
    cash: t('Cash', 'Cash'), gcash: 'GCash', instapay: 'InstaPay QR', demo: t('Demo', 'Demo'), simulated: t('Demo', 'Demo'),
  }
  return <section className="admin-panel">
    <div className="admin-panel-heading"><h2>{t('Transaction history', 'Kasaysayan sa bayad')}</h2><button className="admin-button" onClick={() => exportSales(payments, data.sessions)}><Download size={17} />{t('Export CSV', 'I-export ang CSV')}</button></div>
    <DataTable headings={[t('Reference', 'Reperensiya'), t('Package', 'Package'), t('Method', 'Paagi'), t('Amount', 'Kantidad'), t('Status', 'Kahimtang'), t('Activity', 'Kalihokan')]} empty={t('No transactions yet.', 'Wala pay mga transaksyon.')}>
      {payments.map((payment) => <tr key={payment.id}>
        <td><strong>{payment.reference}</strong><small>{formatDate(payment.createdAt)}</small></td>
        <td>{sessionPlans.get(payment.sessionId)?.name?.[t('en', 'ceb')] ?? '—'}</td>
        <td>
          {methods[payment.method] ?? payment.method}
          {payment.method === 'instapay' && payment.status === 'pending' && <small>{t('Verify the amount received before confirming.', 'Susiha ang kantidad nga nadawat sa dili pa mokumpirma.')}</small>}
        </td><td>{money(payment.amountCents)}</td><td><Status value={payment.status} t={t} /></td>
        <td>{payment.status === 'pending' && payment.method !== 'demo' && payment.method !== 'simulated' ? <div className="admin-table-actions">
          <button className="admin-button admin-button--small" onClick={() => run(() => actions.confirmPayment(payment.reference), (result) => t(`Payment confirmed. Access code ${result.code}.`, `Nakumpirma ang bayad. Access code ${result.code}.`))}>{t('Confirm payment', 'Kumpirmaha ang bayad')}</button>
          {actions.rejectPayment && <button className="admin-button admin-button--small" onClick={() => run(() => actions.rejectPayment(payment.reference), t('Payment rejected.', 'Gibalibaran ang bayad.'))}>{t('Reject', 'Balibari')}</button>}
        </div> : payment.code && !payment.codeRedeemedAt ? <span>{t('Access code', 'Access code')} <code>{payment.code}</code></span> : '—'}</td>
      </tr>)}
    </DataTable>
  </section>
}

function reasonLabel(reason, t) {
  if (reason === 'interrupted') return t('Session interrupted.', 'Naputol ang sesyon.')
  if (reason === 'camera_offline') return t('Simulated camera disconnected.', 'Naputol ang koneksyon sa simulated camera.')
  const language = copy[t('en', 'ceb')]
  return Object.hasOwn(language, reason) && typeof language[reason] === 'string'
    ? language[reason]
    : t('See the session record.', 'Tan-awa ang record sa sesyon.')
}

function PrintJobActivity({ job, actions, run, role, t }) {
  if (job.mode === 'windows') {
    return <>{t('Automatic Windows print', 'Awtomatikong pag-imprinta sa Windows')}
      {job.submittedAt && <small>{formatDate(job.submittedAt)}</small>}
    </>
  }
  if (job.status === 'queued' && (job.kind !== 'reprint' || role === 'owner')) {
    return <button className="admin-button admin-button--small" onClick={() => run(() => actions.completePrint(job.id), t('Simulated print updated.', 'Na-update ang simulated nga pag-imprinta.'))}>{t('Finish simulation', 'Humanon ang simulation')}</button>
  }
  return job.kind === 'reprint' ? t('Simulated reprint', 'Simulated nga pag-imprinta pag-usab') : t('Automatic simulation', 'Awtomatikong simulation')
}

function Operations({ data, actions, run, role, t }) {
  const { settings } = data
  const jobs = [...data.printJobs].reverse()
  const sessions = [...data.sessions].reverse()
  const recoverable = sessions.filter(({ status }) => ['recovery', 'failed', 'canceled'].includes(status))
  const confirmedReferences = new Map(data.payments.filter(({ status }) => status === 'confirmed').map(({ sessionId, reference }) => [sessionId, reference]))
  const failedPrints = new Set(jobs.filter(({ status }) => status === 'failed').map(({ sessionId }) => sessionId))
  const windowsPrints = new Set(jobs.filter(({ mode }) => mode === 'windows').map(({ sessionId }) => sessionId))
  const reprintable = sessions.filter(({ id, plan, status }) =>
    plan.strips > 0 && !windowsPrints.has(id) && (status === 'complete' || (status === 'recovery' && failedPrints.has(id))),
  )

  function reprint(event) {
    event.preventDefault()
    const id = new FormData(event.currentTarget).get('session')
    run(() => actions.reprintSession(id), (job) => job.status === 'failed'
      ? t('Simulated reprint failed. Check print history.', 'Napakyas ang simulated reprint. Susiha ang print history.')
      : t('Simulated reprint queued.', 'Gipila na ang simulated nga pag-imprinta pag-usab.'))
  }

  return <>
    <div className="admin-grid-two">
      <section className="admin-panel"><h2>{t('Device status', 'Kahimtang sa mga device')}</h2><dl className="admin-summary">
        <div><dt><Camera size={19} />{t('Simulated camera', 'Simulated nga camera')}</dt><dd><Status value={settings.cameraOnline ? 'online' : 'offline'} t={t} /></dd></div>
        <div><dt><Printer size={19} />{t('Demo printer setting', 'Setting sa demo printer')}</dt><dd><Status value={settings.printerOnline ? 'online' : 'offline'} t={t} /></dd></div>
      </dl></section>
      <section className="admin-panel"><h2>{t('Inventory estimate', 'Gibanabanang suplay')}</h2><dl className="admin-summary">
        <div><dt>{t('Estimated paper sheets remaining', 'Gibanabanang nahibiling papel')}</dt><dd>{settings.paperSheets}</dd></div>
        <div><dt>{t('Estimated sheets from remaining ink', 'Gibanabanang maimprinta sa nahibiling tinta')}</dt><dd>{settings.inkSheets}</dd></div>
      </dl></section>
    </div>
    <section className="admin-panel"><h2>{t('Print history', 'Kasaysayan sa pag-imprinta')}</h2>
      <DataTable headings={[t('Reference', 'Reperensiya'), t('Sheets', 'Mga papel'), t('Status', 'Kahimtang'), t('Activity', 'Kalihokan')]} empty={t('No print jobs yet.', 'Wala pay giimprinta.')}>
        {jobs.map((job) => <tr key={job.id}>
          <td><strong>{job.reference}</strong><small>{formatDate(job.createdAt)}</small></td>
          <td>{job.sheets}</td>
          <td><Status value={job.status} t={t} />
            {job.mode === 'windows' && job.status === 'submitted' && <small>{t('Paper output unverified', 'Wala makumpirma ang pag-imprinta sa papel')}</small>}
            {job.reason && <small>{reasonLabel(job.reason, t)}</small>}
          </td>
          <td><PrintJobActivity job={job} actions={actions} run={run} role={role} t={t} /></td>
        </tr>)}
      </DataTable>
      {role === 'owner' && reprintable.length > 0 && <div className="admin-reprint"><h3>{t('Simulated reprint', 'Simulated nga pag-imprinta pag-usab')}</h3>
        <form onSubmit={reprint}>
          <div className="admin-field">
            <label htmlFor="admin-reprint-session">{t('Session', 'Sesyon')}</label>
            <select id="admin-reprint-session" name="session" defaultValue="" required>
              <option value="" disabled>{t('Select a session', 'Pagpili og sesyon')}</option>
              {reprintable.map((session) => <option key={session.id} value={session.id}>{session.reference}</option>)}
            </select>
          </div>
          <button className="admin-button" type="submit"><Printer size={16} />{t('Queue demo reprint', 'Ipila ang demo nga reprint')}</button>
        </form>
      </div>}
    </section>
    <section className="admin-panel"><h2>{t('Interrupted sessions', 'Naputol nga mga sesyon')}</h2>
      <DataTable headings={[t('Session', 'Sesyon'), t('Status', 'Kahimtang'), t('Recovery', 'Pagbawi')]} empty={t('No interrupted sessions.', 'Walay naputol nga sesyon.')}>
        {recoverable.map((session) => <tr key={session.id}>
          <td>
            <strong>{session.reference}</strong>
            {confirmedReferences.has(session.id) && <small>{t('Payment', 'Bayad')} {confirmedReferences.get(session.id)}</small>}
            <small>{formatDate(session.createdAt)}</small>
          </td>
          <td><Status value={session.status} t={t} />{session.failureReason && <small>{reasonLabel(session.failureReason, t)}</small>}</td>
          <td>{session.status === 'recovery'
            ? <button className="admin-button admin-button--small" onClick={() => run(() => actions.recoverSession(session.id), (code) => t(`New access code ${code}.`, `Bag-ong access code ${code}.`))}>{t('Issue access code', 'Paghatag og access code')}</button>
            : '—'}
          </td>
        </tr>)}
      </DataTable>
    </section>
  </>
}

function Catalog({ mode, data, actions, run, t, locale }) {
  const [editing, setEditing] = useState(null)
  const isPackages = mode === 'packages'
  const isFrames = mode === 'frames'
  const list = data[mode]
  const Editor = isPackages ? PackageEditor : isFrames ? FrameEditor : PromotionEditor
  const save = isPackages ? actions.savePackage : isFrames ? actions.saveFrame : actions.savePromotion
  const addLabel = isPackages ? t('Add package', 'Dugang package') : isFrames ? t('Add frame', 'Dugang frame') : t('Add discount', 'Dugang diskwento')
  return <section className="admin-panel">
    <div className="admin-panel-heading"><h2>{isPackages ? t('Package list', 'Lista sa mga package') : isFrames ? t('Frame library', 'Koleksyon sa frame') : t('Promotional discounts', 'Mga promotional discount')}</h2>
      {editing === null && <button className="admin-button" onClick={() => setEditing({})}><Plus size={18} />{addLabel}</button>}</div>
    {editing !== null && <Editor key={editing.id ?? 'new'} item={editing} t={t} onCancel={() => setEditing(null)} onSave={(record) => run(() => { save(record); setEditing(null) }, t('Changes saved.', 'Natipigan ang mga kausaban.'))} />}
    <div className="admin-catalog-list">
      {list.length ? list.map((item) => <article className="admin-catalog-row" key={item.id}>
        <div className="admin-catalog-symbol" style={isFrames ? { backgroundColor: item.background, color: item.foreground, borderColor: item.accent } : undefined}>
          {isPackages ? <Package size={21} /> : isFrames ? <Image size={21} /> : <CircleDollarSign size={21} />}
        </div>
        <div className="admin-catalog-name"><strong>{item.name?.[locale] ?? item.name?.en ?? item.label}</strong>
          {isPackages && <small>{item.strips} {t('strips', 'ka strip')} · {item.digital ? t('Digital included', 'Naay digital') : t('Print only', 'Print ra')}</small>}
          {!isPackages && !isFrames && <small>{item.code}</small>}
        </div>
        <span className="admin-catalog-value">{isPackages ? money(item.priceCents) : isFrames ? '' : item.type === 'percent' ? `${item.value}%` : money(item.value)}</span>
        <span className="admin-catalog-state">{item.enabled ? t('Active', 'Aktibo') : t('Hidden', 'Gitago')}</span>
        <button className="admin-button admin-button--small" onClick={() => setEditing(item)}>{t('Edit', 'Usba')}</button>
      </article>) : <p className="admin-empty">{t('No entries yet.', 'Wala pay entry.')}</p>}
    </div>
  </section>
}

function Backups({ actions, run, t }) {
  const [file, setFile] = useState(null)
  return <section className="admin-panel">
    <div className="admin-panel-heading"><h2>{t('Prototype backup', 'Backup sa prototype')}</h2><button className="admin-button" onClick={() => run(() => downloadFile(actions.exportBackup(), 'application/json', `kodak-backup-${fileDate()}.json`), t('Backup exported.', 'Na-export ang backup.'))}><Archive size={17} />{t('Download backup', 'I-download ang backup')}</button></div>
    <p className="admin-hint">{t('Restore replaces the current local prototype records.', 'Ang pag-restore mopuli sa kasamtangang mga record sa prototype.')}</p>
    <form className="admin-backup-form" onSubmit={async (event) => { event.preventDefault(); const form = event.currentTarget; if (file) await run(async () => { actions.restoreBackup(await file.text()); form.reset(); setFile(null) }, t('Backup restored.', 'Na-restore ang backup.')) }}>
      <label className="admin-field">{t('Backup file', 'Backup file')}<input type="file" accept=".json,application/json" onChange={(event) => setFile(event.target.files[0] ?? null)} required /></label>
      <button className="admin-button" type="submit" disabled={!file}>{t('Restore backup', 'Ibalik ang backup')}</button>
    </form>
  </section>
}

export default function Admin({ data, actions, locale, onExit }) {
  const [role, setRole] = useState(null)
  const [pin, setPin] = useState('')
  const [tab, setTab] = useState('overview')
  const [notice, setNotice] = useState(null)
  const t = (english, bisaya) => locale === 'ceb' ? (bisaya ?? english) : english
  const name = data.settings.businessName

  async function run(action, message) {
    try {
      const result = await action()
      setNotice({ message: typeof message === 'function' ? message(result) : message })
    } catch (error) {
      setNotice({ error: true, message: t(error.message, error.ceb) })
    }
  }

  if (!role) return <Gate onAuth={(nextRole, nextPin) => { setRole(nextRole); if (nextRole === 'owner') setPin(nextPin) }} onExit={onExit} name={name} t={t} messages={copy[locale]} />

  const nav = [
    ['overview', t('Overview', 'Kinatibuk-an'), Activity], ['sales', t('Transactions', 'Mga transaksyon'), CircleDollarSign], ['operations', t('Operations', 'Operasyon'), Printer],
    ...(role === 'owner' ? [['packages', t('Packages', 'Mga package'), Package], ['frames', t('Frames', 'Mga frame'), Image], ['promotions', t('Discounts', 'Mga diskwento'), Plus], ['printer', t('Printer', 'Printer'), PrinterCheck], ['settings', t('Booth settings', 'Settings sa booth'), Settings]] : []),
  ]
  const heading = nav.find(([id]) => id === tab)?.[1]

  return <main className="admin-dashboard admin-area">
    <aside className="admin-sidebar">
      <BoothMark name={name} />
      <nav aria-label={t('Booth controls', 'Mga kontrol sa booth')}>
        {nav.map(([id, label, Icon]) => <button type="button" key={id} aria-current={id === tab ? 'page' : undefined} onClick={() => { setTab(id); setNotice(null) }}><Icon size={19} aria-hidden="true" />{label}</button>)}
      </nav>
      <button type="button" className="admin-exit" onClick={onExit}><ArrowLeft size={18} />{t('Back to booth', 'Balik sa booth')}</button>
    </aside>
    <div className="admin-content">
      <header className="admin-page-heading"><div><span>{t(`${name} maintenance`, `Maintenance sa ${name}`)}</span><h1>{heading}</h1></div><span className="admin-role">{role === 'owner' ? t('Owner', 'Tag-iya') : t('Staff', 'Staff')}</span></header>
      {notice?.message && <div className={`admin-notice${notice.error ? ' admin-notice--error' : ''}`} role={notice.error ? 'alert' : 'status'}>{!notice.error && <Check size={19} aria-hidden="true" />}<span>{notice.message}</span><button type="button" aria-label={t('Dismiss message', 'Sirad-i ang mensahe')} onClick={() => setNotice(null)}><X size={18} /></button></div>}
      {tab === 'overview' && <Overview data={data} t={t} />}
      {tab === 'sales' && <Sales data={data} actions={actions} run={run} t={t} />}
      {tab === 'operations' && <Operations data={data} actions={actions} run={run} role={role} t={t} />}
      {role === 'owner' && ['packages', 'frames', 'promotions'].includes(tab) && <Catalog key={tab} mode={tab} data={data} actions={actions} run={run} t={t} locale={locale} />}
      {role === 'owner' && tab === 'printer' && <PrinterAdmin pin={pin} data={data} t={t} />}
      {role === 'owner' && tab === 'settings' && <><BoothSettings key={JSON.stringify(data.settings)} settings={data.settings} t={t} onSave={(patch) => run(() => actions.updateSettings(patch), t('Booth settings saved.', 'Natipigan ang settings sa booth.'))} /><Backups actions={actions} run={run} t={t} /></>}
    </div>
  </main>
}
