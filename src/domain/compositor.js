import { defaultBusinessName, defaultFrame, defaultPhotoFilter, filterStyles } from './catalog.js'

const stripWidth = 600
const stripHeight = 1800
const photoAreaHeight = 1606
const photoGap = 2
const pixelsPerMetre = Math.round(300 / 0.0254)
const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila', month: 'numeric', day: 'numeric', year: '2-digit',
})
const romanNumerals = [[90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]

function canvas(width, element = document.createElement('canvas')) {
  element.width = width
  element.height = stripHeight
  return element
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('A photo could not be opened.'))
    image.src = url
  })
}

function drawCover(context, image, x, y, width, height) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight)
  const sourceWidth = width / scale
  const sourceHeight = height / scale
  context.drawImage(image, (image.naturalWidth - sourceWidth) / 2, (image.naturalHeight - sourceHeight) / 2,
    sourceWidth, sourceHeight, x, y, width, height)
}

function toRoman(value) {
  let number = Number(value)
  let result = ''
  for (const [amount, letters] of romanNumerals) {
    result += letters.repeat(Math.floor(number / amount))
    number %= amount
  }
  return result || 'N'
}

function stripDate(date) {
  return dateFormat.formatToParts(new Date(date))
    .filter(part => part.type !== 'literal')
    .map(part => toRoman(part.value))
    .join('-')
}

function drawStrip(context, photos, frame, filter, businessName, date) {
  context.fillStyle = frame.background
  context.fillRect(0, 0, stripWidth, stripHeight)
  context.filter = Object.hasOwn(filterStyles, filter) ? filterStyles[filter] : 'none'
  const rowHeight = (photoAreaHeight + photoGap) / photos.length
  photos.forEach((photo, index) => {
    const top = Math.round(index * rowHeight)
    const bottom = Math.round((index + 1) * rowHeight) - photoGap
    drawCover(context, photo, 0, top, stripWidth, bottom - top)
  })
  context.filter = 'none'

  context.textAlign = 'center'
  context.fillStyle = frame.foreground
  const textWidth = stripWidth - 80
  context.font = 'italic bold 80px Georgia, serif'
  context.fillText(businessName, stripWidth / 2, 1730, textWidth)
  context.font = '30px Arial, sans-serif'
  context.fillText(stripDate(date), stripWidth / 2, 1769, textWidth)
}

export async function renderStrip({ photos, frame = defaultFrame, filter = defaultPhotoFilter, businessName = defaultBusinessName, date = new Date() }, target, signal) {
  if (![4, 6].includes(photos.length) || photos.some(photo => typeof photo !== 'string' || !photo)) {
    throw new Error('Four or six photos are required to compose the strip.')
  }
  const images = await Promise.all(photos.map(loadImage))
  signal?.throwIfAborted()
  const element = canvas(stripWidth, target)
  drawStrip(element.getContext('2d'), images, frame, filter, businessName, date)
  return element
}

function physicalDimensionChunk() {
  const chunk = new Uint8Array(21)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, 9)
  chunk.set([112, 72, 89, 115], 4) // PNG pHYs chunk type
  view.setUint32(8, pixelsPerMetre)
  view.setUint32(12, pixelsPerMetre)
  chunk[16] = 1 // Measurement unit is metres.
  let crc = 0xffffffff
  for (const byte of chunk.subarray(4, 17)) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  view.setUint32(17, (crc ^ 0xffffffff) >>> 0)
  return chunk
}

async function pngAt300Dpi(element) {
  const png = await new Promise((resolve, reject) => element.toBlob(blob => {
    if (blob) resolve(blob)
    else reject(new Error('The photo strip could not be exported.'))
  }, 'image/png'))
  const bytes = new Uint8Array(await png.arrayBuffer())
  const view = new DataView(bytes.buffer)
  const firstChunkAfterHeader = 33
  const physical = 0x70485973
  const imageData = 0x49444154
  const parts = [bytes.subarray(0, firstChunkAfterHeader), physicalDimensionChunk()]
  let offset = firstChunkAfterHeader
  while (offset + 12 <= bytes.length) {
    const next = offset + 12 + view.getUint32(offset)
    const type = view.getUint32(offset + 4)
    if (type === physical) {
      parts.push(bytes.subarray(firstChunkAfterHeader, offset), bytes.subarray(next))
      return new Blob(parts, { type: 'image/png' })
    }
    if (type === imageData) break
    offset = next
  }
  parts.push(bytes.subarray(firstChunkAfterHeader))
  return new Blob(parts, { type: 'image/png' })
}

function drawCutGuide(context, style, color) {
  if (style === 'none') return
  context.fillStyle = color
  if (style === 'line') {
    // A thin dashed line through the full height, centered on the cut between the two strips.
    for (let y = 0; y < stripHeight; y += 36) context.fillRect(stripWidth - 1, y, 2, 18)
    return
  }
  context.fillRect(stripWidth - 2, 12, 4, 24)
  context.fillRect(stripWidth - 2, stripHeight - 36, 4, 24)
}

async function composeSheet({ cutGuide = true, cutGuideStyle = 'ticks', frame = defaultFrame, ...stripOptions }) {
  const stripCanvas = await renderStrip({ ...stripOptions, frame })
  const sheetCanvas = canvas(stripWidth * 2)
  const context = sheetCanvas.getContext('2d')
  context.drawImage(stripCanvas, 0, 0)
  context.drawImage(stripCanvas, stripWidth, 0)
  if (cutGuide) drawCutGuide(context, cutGuideStyle, frame.accent)
  return { sheetCanvas, stripCanvas }
}

export async function renderSheet(options) {
  const { sheetCanvas, stripCanvas } = await composeSheet(options)
  const [sheet, strip] = await Promise.all([pngAt300Dpi(sheetCanvas), pngAt300Dpi(stripCanvas)])
  return { sheet, strip }
}

function drawCalibration(element, label) {
  const context = element.getContext('2d')
  const { width, height } = element
  const mm = 300 / 25.4
  // Edge line: visible only if the printer reproduces the very edge (true borderless output).
  context.strokeStyle = '#D7263D'
  context.lineWidth = 4
  context.strokeRect(2, 2, width - 4, height - 4)
  // Safe-area guides at 3 mm and 5 mm show how much the driver crops or expands.
  context.setLineDash([12, 10])
  context.lineWidth = 2
  for (const [inset, colour] of [[3 * mm, '#1B998B'], [5 * mm, '#2E86AB']]) {
    context.strokeStyle = colour
    context.strokeRect(inset, inset, width - inset * 2, height - inset * 2)
  }
  context.setLineDash([])
  context.fillStyle = 'rgba(255,255,255,.86)'
  context.fillRect(width / 2 - 260, 80, 520, 76)
  context.fillStyle = '#23211E'
  context.textAlign = 'center'
  context.font = 'bold 30px Arial, sans-serif'
  context.fillText('TEST PRINT', width / 2, 114, 500)
  context.font = '20px Arial, sans-serif'
  context.fillText(label, width / 2, 142, 500)
}

// Calibration artwork for the administrator's test print. It uses the bundled sample portraits.
export async function renderTestSheet({ layout = 'sheet-4x6', cutGuideStyle = 'ticks', photos, businessName, date = new Date() }) {
  const { sheetCanvas, stripCanvas } = await composeSheet({ photos, businessName, date, cutGuide: cutGuideStyle !== 'none', cutGuideStyle })
  const target = layout === 'strip-2x6' ? stripCanvas : sheetCanvas
  drawCalibration(target, `${layout} · ${target.width}×${target.height}px @ 300 DPI`)
  return pngAt300Dpi(target)
}
