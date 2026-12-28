import { test, expect } from '@playwright/test'
import {
  PDFDict,
  PDFDocument,
  PDFArray,
  PDFName,
  PDFRawStream,
  PDFNumber,
  PDFString,
  StandardFonts,
  rgb
} from 'pdf-lib'
import { readFile } from 'node:fs/promises'

async function fixture(w = 1200, h = 1000) {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const page = doc.addPage([600, 500])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  page.drawText('Searchable retained text', { x: 18, y: 455, font, size: 14 })
  page.drawRectangle({ x: 15, y: 15, width: 100, height: 25, color: rgb(0.2, 0.4, 0.6) })
  const pixels = new Uint8Array(w * h * 3)
  let rng = 123456
  for (let i = 0; i < pixels.length; i++) {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0
    pixels[i] = rng >>> 24
  }
  const photo = doc.context.register(
    doc.context.flateStream(pixels, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: w,
      Height: h,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8
    })
  )
  const mask = doc.context.register(
    doc.context.flateStream(new Uint8Array(100).fill(120), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 10,
      Height: 10,
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8
    })
  )
  const transparent = doc.context.register(
    doc.context.flateStream(new Uint8Array(300).fill(220), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 10,
      Height: 10,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      SMask: mask
    })
  )
  page.node.setXObject(PDFName.of('Photo'), photo)
  page.node.setXObject(PDFName.of('Transparent'), transparent)
  const content = doc.context.register(
    doc.context.flateStream('q 240 0 0 200 10 100 cm /Photo Do Q q 20 0 0 20 300 100 cm /Transparent Do Q')
  )
  page.node.addContentStream(content)
  const outlines = doc.context.obj({ Type: 'Outlines', Count: 1 })
  const outlineRef = doc.context.register(outlines)
  const bookmark = doc.context.register(
    doc.context.obj({
      Title: PDFString.of('Retained bookmark'),
      Parent: outlineRef,
      Dest: [page.ref, PDFName.of('Fit')]
    })
  )
  outlines.set(PDFName.of('First'), bookmark)
  outlines.set(PDFName.of('Last'), bookmark)
  doc.catalog.set(PDFName.of('Outlines'), outlineRef)
  doc.catalog.set(PDFName.of('Lang'), PDFString.of('en-US'))
  return { bytes: Buffer.from(await doc.save()), photo, mask, transparent, content, bookmark }
}
test('batch PDF target search, custom DPI, transparent images and document content survive', async ({ page }) => {
  test.setTimeout(120_000)
  const data = await fixture()
  await page.addInitScript(() =>
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'en-US' } }))
  )
  await page.setViewportSize({ width: 900, height: 600 })
  await page.goto('/?surface=pdf')
  await page.getByRole('tab', { name: 'Compress PDF' }).click()
  await page.getByLabel('Compression mode').selectOption('target')
  await page.getByLabel('Target size (MB per file)').fill('0.15')
  await page.locator('input[type=file]').setInputFiles([
    { name: 'photo.pdf', mimeType: 'application/pdf', buffer: data.bytes },
    { name: 'photo-second.pdf', mimeType: 'application/pdf', buffer: data.bytes }
  ])
  await page.getByRole('button', { name: 'Compress', exact: true }).click()
  await expect(page.getByText('Target reached', { exact: true })).toHaveCount(2, { timeout: 90_000 })
  const downloads: Buffer[] = []
  page.on('download', async (download) => {
    downloads.push(await readFile(await download.path()))
  })
  await page.getByRole('button', { name: 'Save compressed copies' }).click()
  await expect(page.getByText('Saved 2 PDF copies')).toBeVisible()
  await expect.poll(() => downloads.length, { timeout: 20_000 }).toBe(2)
  const original = await PDFDocument.load(data.bytes, { updateMetadata: false })
  for (const bytes of downloads) {
    expect(bytes.length).toBeLessThanOrEqual(150_000)
    const output = await PDFDocument.load(bytes, { updateMetadata: false })
    expect(output.getPageCount()).toBe(1)
    expect(output.getPage(0).getSize()).toEqual({ width: 600, height: 500 })
    expect(output.catalog.has(PDFName.of('Outlines'))).toBeTruthy()
    expect(output.context.lookup(data.bookmark, PDFDict).get(PDFName.of('Title'))?.toString()).toBe(
      '(Retained bookmark)'
    )
    expect(output.catalog.get(PDFName.of('Lang'))?.toString()).toBe('(en-US)')
    const photo = output.context.lookup(data.photo, PDFRawStream)
    expect(photo.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode')
    expect(photo.dict.lookup(PDFName.of('Width'), PDFNumber).asNumber()).toBeLessThan(1200)
    for (const ref of [data.mask, data.transparent, data.content])
      expect(output.context.lookup(ref, PDFRawStream).contents).toEqual(
        original.context.lookup(ref, PDFRawStream).contents
      )
    const pageStreams = original.getPage(0).node.Contents() as PDFArray
    for (const ref of pageStreams.asArray())
      expect(output.context.lookup(ref, PDFRawStream).contents).toEqual(
        original.context.lookup(ref, PDFRawStream).contents
      )
  }
  await page.getByLabel('Compression mode').selectOption('custom')
  await page.getByLabel('Image target DPI').fill('72')
  await page.getByLabel('JPEG quality (%)').fill('80')
  await page.getByRole('button', { name: 'Compress', exact: true }).click()
  await expect(page.getByText('Ready to save', { exact: true })).toHaveCount(2, { timeout: 60_000 })
  const exportPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save compressed copies' }).click()
  const custom = await PDFDocument.load(await readFile(await (await exportPromise).path()))
  expect(custom.context.lookup(data.photo, PDFRawStream).dict.lookup(PDFName.of('Width'), PDFNumber).asNumber()).toBe(
    240
  )
  await page.getByRole('tab', { name: 'Organize pages' }).click()
  await expect(page.getByRole('button', { name: 'Save new PDF' })).toBeDisabled()
  await page.getByRole('tab', { name: 'Compress PDF' }).click()
  await expect(page.getByText('Saved 2 PDF copies')).toBeVisible()
})

test('unreachable target, already-small source, cancellation and signed document fail safely', async ({ page }) => {
  test.setTimeout(120_000)
  const { bytes } = await fixture()
  const doc = await PDFDocument.create()
  doc.addPage()
  const small = Buffer.from(await doc.save())
  const signed = await PDFDocument.load(bytes)
  signed.catalog.set(
    PDFName.of('AcroForm'),
    signed.context.obj({ Fields: [{ FT: 'Sig', V: { Type: 'Sig', ByteRange: [0, 1, 2, 3] } }] })
  )
  const signedBytes = Buffer.from(await signed.save())
  await page.addInitScript(() =>
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'en-US' } }))
  )
  await page.goto('/?surface=pdf')
  await page.getByRole('tab', { name: 'Compress PDF' }).click()
  await page.getByLabel('Compression mode').selectOption('target')
  await page.getByLabel('Target size (MB per file)').fill('0.001')
  await page.locator('input[type=file]').setInputFiles([
    { name: 'too-large.pdf', mimeType: 'application/pdf', buffer: bytes },
    { name: 'small.pdf', mimeType: 'application/pdf', buffer: small },
    { name: 'signed.pdf', mimeType: 'application/pdf', buffer: signedBytes }
  ])
  await page.getByRole('button', { name: 'Compress', exact: true }).click()
  await expect(page.getByText('Target not reached', { exact: true })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('Source already meets target; no copy needed')).toBeVisible()
  await expect(page.getByText('Signed or certified PDFs cannot be compressed safely')).toBeVisible()
  await page.getByRole('button', { name: 'Compress', exact: true }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByText('Cancelled; no new compressed copies were written.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save compressed copies' })).toBeDisabled()
})

test('existing plain JPEG recompresses using its largest repeated placement', async ({ page }) => {
  test.setTimeout(60_000)
  await page.addInitScript(() =>
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'en-US' } }))
  )
  await page.goto('/?surface=pdf')
  const jpeg = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 900
    const ctx = canvas.getContext('2d')!,
      pixels = ctx.createImageData(1200, 900)
    let seed = 431
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      pixels.data[i] = seed >>> 24
      pixels.data[i + 1] = seed >>> 16
      pixels.data[i + 2] = seed >>> 8
      pixels.data[i + 3] = 255
    }
    ctx.putImageData(pixels, 0, 0)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), 'image/jpeg', 0.98))
    return Array.from(new Uint8Array(await blob.arrayBuffer()))
  })
  const doc = await PDFDocument.create()
  // Chromium may attach ICC metadata to synthetic canvas JPEGs. Generate
  // a plain JFIF fixture explicitly, then test the conservative metadata
  // preservation separately below.
  const plain = [255, 216]
  for (let pos = 2; pos < jpeg.length;) {
    const marker = jpeg[pos + 1]!
    if (marker === 218) {
      plain.push(...jpeg.slice(pos, pos + 2))
      const tail = jpeg.slice(pos + 2)
      for (let i = 0; i < tail.length; i += 8192) plain.push(...tail.slice(i, i + 8192))
      break
    }
    const length = (jpeg[pos + 2]! << 8) | jpeg[pos + 3]!
    if (marker < 225 || marker > 239) plain.push(...jpeg.slice(pos, pos + length + 2))
    pos += length + 2
  }
  const image = await doc.embedJpg(new Uint8Array(plain))
  const first = doc.addPage([600, 500]),
    second = doc.addPage([800, 600])
  first.drawImage(image, { width: 100, height: 75, x: 10, y: 10 })
  second.drawImage(image, { width: 400, height: 300, x: 20, y: 20 })
  const original = Buffer.from(await doc.save())
  await page.getByRole('tab', { name: 'Compress PDF' }).click()
  await page.getByLabel('Compression mode').selectOption('custom')
  await page.getByLabel('Image target DPI').fill('72')
  await page.getByLabel('JPEG quality (%)').fill('70')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'jpeg.pdf', mimeType: 'application/pdf', buffer: original })
  await page.getByRole('button', { name: 'Compress', exact: true }).click()
  await expect(page.getByText('Ready to save', { exact: true })).toBeVisible({ timeout: 25_000 })
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save compressed copies' }).click()
  const bytes = await readFile(await (await download).path())
  expect(bytes.length).toBeLessThan(original.length)
  const output = await PDFDocument.load(bytes)
  expect(output.getPageCount()).toBe(2)
  expect(output.context.lookup(image.ref, PDFRawStream).dict.lookup(PDFName.of('Width'), PDFNumber).asNumber()).toBe(
    400
  )
  expect(output.context.lookup(image.ref, PDFRawStream).dict.lookup(PDFName.of('Height'), PDFNumber).asNumber()).toBe(
    300
  )
})

test('compression labels support Chinese and Japanese in a compact dark surface', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 })
  for (const locale of ['zh-CN', 'ja-JP']) {
    await page.goto('/?surface=pdf')
    await page.evaluate(
      (language) =>
        localStorage.setItem(
          'mootool-next-tauri:settings',
          JSON.stringify({ general: { language }, appearance: { theme: 'dark' } })
        ),
      locale
    )
    await page.reload()
    await page.getByRole('tab', { name: locale === 'zh-CN' ? '压缩 PDF' : 'PDF 圧縮' }).click()
    const title = locale === 'zh-CN' ? '压缩模式' : '圧縮モード'
    const selector = page.getByLabel(title)
    await expect(selector).toBeVisible()
    await selector.selectOption('target')
    await expect(
      page.getByLabel(locale === 'zh-CN' ? '目标体积 (MB/每个文件)' : '目標サイズ (MB/ファイル)')
    ).toHaveValue('5')
    expect(
      await page.locator('.pdf-compression-toolbar').evaluate((element) => element.scrollWidth <= element.clientWidth)
    ).toBeTruthy()
  }
})

test('the default 5 MB target produces an actual smaller PDF from a source above 5 MB', async ({ page }) => {
  const { bytes } = await fixture(2200, 1200)
  expect(bytes.length).toBeGreaterThan(5_000_000)
  await page.addInitScript(() =>
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'en-US' } }))
  )
  await page.goto('/?surface=pdf')
  await page.getByRole('tab', { name: 'Compress PDF' }).click()
  await page.getByLabel('Compression mode').selectOption('target')
  await expect(page.getByLabel('Target size (MB per file)')).toHaveValue('5')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: bytes })
  await page.getByRole('button', { name: 'Compress', exact: true }).click()
  await expect(page.getByText('Target reached', { exact: true })).toBeVisible({ timeout: 30_000 })
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save compressed copies' }).click()
  const output = await readFile(await (await downloading).path())
  expect(output.length).toBeLessThanOrEqual(5_000_000)
  expect((await PDFDocument.load(output)).getPageCount()).toBe(1)
  console.log('5 MB target fixture:', bytes.length, '→', output.length, 'bytes')
})
