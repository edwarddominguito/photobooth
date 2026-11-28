export const defaultBusinessName = 'Kodak'
export const defaultPhotoFilter = 'natural'

const packageDefaults = { shots: 4, enabled: true, addOn: false }

export const initialPackages = [
  { ...packageDefaults, id: 'digital', name: { en: 'Digital Only', ceb: 'Digital Lamang' }, priceCents: 3900, strips: 0, digital: true, retakes: 1 },
  { ...packageDefaults, id: 'classic', name: { en: 'Classic Package', ceb: 'Classic Package' }, priceCents: 7900, strips: 2, digital: false, retakes: 1 },
  { ...packageDefaults, id: 'premium', name: { en: 'Premium Package', ceb: 'Premium Package' }, priceCents: 9900, strips: 2, digital: true, retakes: 2 },
  { ...packageDefaults, id: 'group', name: { en: 'Group Package', ceb: 'Package sa Grupo' }, priceCents: 14900, strips: 4, digital: true, retakes: 2 },
  { ...packageDefaults, id: 'extra-strips', name: { en: 'Additional two photo strips', ceb: 'Dugang nga duha ka photo strip' }, priceCents: 3900, strips: 2, digital: false, retakes: 0, addOn: true },
]

export const defaultFrame = {
  id: 'kodak-borderless',
  name: { en: 'Classic Borderless', ceb: 'Classic Borderless' },
  background: '#23211E',
  foreground: '#EFE1C7',
  accent: '#EFE1C7',
  enabled: true,
}

export const initialFrames = [defaultFrame]

export const initialSettings = {
  businessName: defaultBusinessName,
  location: 'Lianga, Surigao del Sur',
  countdownSeconds: 3,
  intervalSeconds: 2,
  resetSeconds: 20,
  retentionHours: 24,
  mirror: true,
  cutGuide: true,
  uncut: false,
  maintenance: false,
  cameraOnline: true,
  printerOnline: true,
  paperSheets: 50,
  inkSheets: 100,
  paperCostCents: 600,
  inkCostCents: 400,
}

export const filterStyles = {
  natural: 'none',
  monochrome: 'grayscale(1) contrast(1.08)',
  vintage: 'sepia(0.25) saturate(0.78) contrast(0.93)',
  warm: 'sepia(0.18) saturate(1.14) brightness(1.03)',
  soft: 'contrast(0.87) brightness(1.05) saturate(0.92)',
  sepia: 'sepia(0.82) saturate(0.72)',
}

Object.defineProperty(filterStyles, 'bw', { value: filterStyles.monochrome })
