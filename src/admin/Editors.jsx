import { Save } from 'lucide-react'
import { defaultFrame } from '../domain/catalog.js'

function Input({ label, name, value, type = 'text', ...props }) {
  return <label className="admin-field">{label}<input name={name} type={type} defaultValue={value} {...props} /></label>
}

function Toggle({ label, name, checked }) {
  return <label className="admin-toggle"><input name={name} type="checkbox" defaultChecked={checked} />{label}</label>
}

function SaveBar({ onCancel, t }) {
  return <div className="admin-savebar">
    {onCancel && <button type="button" className="admin-button" onClick={onCancel}>{t('Cancel', 'Kanselahon')}</button>}
    <button type="submit" className="admin-button admin-button--primary"><Save size={17} aria-hidden="true" />{t('Save changes', 'Tipigi ang kausaban')}</button>
  </div>
}

function NameFields({ name, t }) {
  return <>
    <Input label={t('English name', 'English nga ngalan')} name="english" value={name?.en} maxLength={64} required />
    <Input label={t('Bisaya name', 'Bisaya nga ngalan')} name="bisaya" value={name?.ceb} maxLength={64} required />
  </>
}

function localizedName(values) {
  return { en: values.get('english'), ceb: values.get('bisaya') }
}

export function PackageEditor({ item, onSave, onCancel, t }) {
  function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    onSave({
      ...item,
      name: localizedName(values),
      priceCents: Math.round(Number(values.get('price')) * 100),
      strips: Number(values.get('strips')),
      digital: values.has('digital'),
      shots: Number(values.get('shots')),
      retakes: Number(values.get('retakes')),
      enabled: values.has('enabled'),
      addOn: values.has('addOn'),
    })
  }

  return <form className="admin-editor" onSubmit={submit}>
    <div className="admin-form-grid">
      <NameFields name={item.name} t={t} />
      <Input label={t('Price in pesos', 'Presyo sa pesos')} name="price" type="number" value={(item.priceCents ?? 0) / 100} min="0" max="100000" step="0.01" required />
      <Input label={t('Printed strips', 'Imprintadong strip')} name="strips" type="number" value={item.strips ?? 2} min="0" max="50" step="2" required />
      <label className="admin-field">{t('Photos per session', 'Mga litrato matag sesyon')}<select name="shots" defaultValue={item.shots ?? 4}><option value="4">4</option><option value="6">6</option></select></label>
      <Input label={t('Retake attempts', 'Mga higayon sa pagbalik og kuha')} name="retakes" type="number" value={item.retakes ?? 1} min="0" max="12" required />
    </div>
    <div className="admin-toggle-group">
      <Toggle label={t('Includes digital copy', 'Apil ang digital copy')} name="digital" checked={item.digital} />
      <Toggle label={t('Visible to customers', 'Makita sa customer')} name="enabled" checked={item.enabled ?? true} />
      <Toggle label={t('Extra strips add-on', 'Opsyon sa dugang strip')} name="addOn" checked={item.addOn} />
    </div>
    <SaveBar onCancel={onCancel} t={t} />
  </form>
}

export function FrameEditor({ item, onSave, onCancel, t }) {
  function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    onSave({ ...item, name: localizedName(values), background: values.get('background'), foreground: values.get('foreground'), accent: values.get('accent'), enabled: values.has('enabled') })
  }

  return <form className="admin-editor" onSubmit={submit}>
    <div className="admin-form-grid">
      <NameFields name={item.name} t={t} />
      <Input label={t('Strip background', 'Background sa strip')} name="background" type="color" value={item.background ?? defaultFrame.background} />
      <Input label={t('Footer text', 'Teksto sa footer')} name="foreground" type="color" value={item.foreground ?? defaultFrame.foreground} />
      <Input label={t('Cut guide color', 'Kolor sa giya sa pagputol')} name="accent" type="color" value={item.accent ?? defaultFrame.accent} />
    </div>
    <div className="admin-toggle-group"><Toggle label={t('Visible to customers', 'Makita sa customer')} name="enabled" checked={item.enabled ?? true} /></div>
    <SaveBar onCancel={onCancel} t={t} />
  </form>
}

export function PromotionEditor({ item, onSave, onCancel, t }) {
  function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const type = values.get('type')
    const amount = Number(values.get('amount'))
    onSave({ ...item, label: values.get('label'), code: values.get('code'), type, value: type === 'fixed' ? Math.round(amount * 100) : amount, enabled: values.has('enabled') })
  }

  return <form className="admin-editor" onSubmit={submit}>
    <div className="admin-form-grid">
      <Input label={t('Promotion name', 'Ngalan sa promo')} name="label" value={item.label} maxLength={64} required />
      <Input label={t('Promo code', 'Promo code')} name="code" value={item.code} maxLength={24} pattern="[A-Za-z0-9_\-]{2,24}" required />
      <label className="admin-field">{t('Discount type', 'Matang sa diskwento')}<select name="type" defaultValue={item.type ?? 'percent'}><option value="percent">{t('Percent', 'Porsiyento')}</option><option value="fixed">{t('Fixed pesos', 'Takdang kantidad sa pesos')}</option></select></label>
      <Input label={t('Amount (percent or pesos)', 'Kantidad (porsiyento o pesos)')} name="amount" type="number" value={item.type === 'fixed' ? item.value / 100 : item.value} min="0.01" step="0.01" required />
    </div>
    <div className="admin-toggle-group"><Toggle label={t('Enabled', 'Aktibo')} name="enabled" checked={item.enabled ?? true} /></div>
    <SaveBar onCancel={onCancel} t={t} />
  </form>
}

export function BoothSettings({ settings, onSave, t }) {
  function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    onSave({
      businessName: values.get('businessName'),
      location: values.get('location'),
      countdownSeconds: Number(values.get('countdownSeconds')),
      intervalSeconds: Number(values.get('intervalSeconds')),
      resetSeconds: Number(values.get('resetSeconds')),
      retentionHours: Number(values.get('retentionHours')),
      paperSheets: Number(values.get('paperSheets')),
      inkSheets: Number(values.get('inkSheets')),
      paperCostCents: Math.round(Number(values.get('paperCost')) * 100),
      inkCostCents: Math.round(Number(values.get('inkCost')) * 100),
      mirror: values.has('mirror'),
      uncut: values.has('uncut'),
      cutGuide: values.has('cutGuide'),
      cameraOnline: values.has('cameraOnline'),
      printerOnline: values.has('printerOnline'),
      maintenance: values.has('maintenance'),
    })
  }

  return <section className="admin-panel"><h2>{t('Business and booth settings', 'Settings sa negosyo ug booth')}</h2>
    <form className="admin-editor admin-settings-form" onSubmit={submit}>
      <div className="admin-form-grid">
        <Input label={t('Business name', 'Ngalan sa negosyo')} name="businessName" value={settings.businessName} maxLength={54} required />
        <Input label={t('Location', 'Lokasyon')} name="location" value={settings.location} maxLength={100} required />
      </div>
      <fieldset><legend>{t('Photo session', 'Sesyon sa litrato')}</legend>
        <div className="admin-form-grid">
          <Input label={t('Initial countdown (seconds)', 'Unang pag-ihap (segundo)')} name="countdownSeconds" type="number" min="1" max="30" value={settings.countdownSeconds} required />
          <Input label={t('Time between photos (seconds)', 'Panahon tali sa mga litrato (segundo)')} name="intervalSeconds" type="number" min="1" max="30" value={settings.intervalSeconds} required />
          <Input label={t('Automatic reset (seconds)', 'Awtomatikong reset (segundo)')} name="resetSeconds" type="number" min="5" max="300" value={settings.resetSeconds} required />
          <Input label={t('Photo retention target (hours)', 'Panahon sa pagtipig sa litrato (oras)')} name="retentionHours" type="number" min="1" max="8760" value={settings.retentionHours} required />
        </div>
        <div className="admin-toggle-group"><Toggle label={t('Mirror camera preview', 'I-mirror ang preview sa camera')} name="mirror" checked={settings.mirror} /><Toggle label={t('Maintenance mode', 'Maintenance mode')} name="maintenance" checked={settings.maintenance} /></div>
      </fieldset>
      <fieldset><legend>{t('Print supplies and layout', 'Suplay ug layout sa pag-imprinta')}</legend>
        <div className="admin-form-grid">
          <Input label={t('Paper sheets available', 'Magamit nga mga papel')} name="paperSheets" type="number" min="0" max="100000" value={settings.paperSheets} required />
          <Input label={t('Estimated sheets from ink', 'Gibanabanang maimprinta sa tinta')} name="inkSheets" type="number" min="0" max="100000" value={settings.inkSheets} required />
          <Input label={t('Paper cost per sheet (₱)', 'Gasto sa papel matag usa (₱)')} name="paperCost" type="number" min="0" max="1000" step="0.01" value={settings.paperCostCents / 100} required />
          <Input label={t('Ink cost per sheet (₱)', 'Gasto sa tinta matag papel (₱)')} name="inkCost" type="number" min="0" max="1000" step="0.01" value={settings.inkCostCents / 100} required />
        </div>
        <div className="admin-toggle-group"><Toggle label={t('Keep 4×6 as an uncut card', 'Ibilin ang 4×6 nga usa ka card')} name="uncut" checked={settings.uncut} /><Toggle label={t('Show cutting guide', 'Ipakita ang giya sa pagputol')} name="cutGuide" checked={settings.cutGuide} /></div>
      </fieldset>
      <fieldset><legend>{t('Device simulation', 'Simulation sa mga device')}</legend>
        <div className="admin-toggle-group"><Toggle label={t('Camera connected', 'Konektado ang camera')} name="cameraOnline" checked={settings.cameraOnline} /><Toggle label={t('Printer connected', 'Konektado ang printer')} name="printerOnline" checked={settings.printerOnline} /></div>
      </fieldset>
      <SaveBar t={t} />
    </form>
  </section>
}
