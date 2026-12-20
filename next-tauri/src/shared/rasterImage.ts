// Electron exposes a decoded snapshot for clipboard images, Base64 and QR
// inputs. Keep original gallery files intact, including animated originals.
export async function rasterSnapshot(source: string | File, mime: 'image/png' | 'image/jpeg' = 'image/png') {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  const canvas = document.createElement('canvas')
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is unavailable')
    if (mime === 'image/jpeg') {
      context.fillStyle = '#FFFFFF'
      context.fillRect(0, 0, width, height)
    }
    context.drawImage(image, 0, 0, width, height)
    const dataUrl = canvas.toDataURL(mime, 0.92)
    if (!dataUrl.startsWith('data:' + mime + ';base64,')) throw new Error('Unable to encode image')
    return { dataUrl, width, height }
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url)
    canvas.width = canvas.height = 0
  }
}
