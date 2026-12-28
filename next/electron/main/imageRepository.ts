import { nativeImage } from 'electron'
import { constants } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, parse } from 'node:path'
import type { ImageAsset, ImageAssetSummary, RenameImageAssetInput, SaveImageAssetInput } from '../../src/shared/contracts/images'

const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'])

export class ImageRepository {
  constructor(private readonly root: string) {}

  async list(): Promise<ImageAssetSummary[]> {
    await this.ensureRoot()
    const entries = await readdir(this.root, { withFileTypes: true })
    const records = await Promise.all(entries.filter((entry) => entry.isFile() && imageExtensions.has(extname(entry.name).toLowerCase())).map((entry) => this.summary(entry.name)))
    return records.sort((left, right) => right.modifiedTime.localeCompare(left.modifiedTime))
  }

  async read(name: string): Promise<ImageAsset> {
    const summary = await this.summary(name)
    const image = nativeImage.createFromPath(this.resolveName(name))
    if (image.isEmpty()) throw new Error('Unable to read image')
    return { ...summary, dataUrl: image.toDataURL() }
  }

  async import(paths: string[]): Promise<ImageAssetSummary[]> {
    await this.ensureRoot()
    const imported: ImageAssetSummary[] = []
    for (const source of paths) {
      const extension = extname(source).toLowerCase()
      if (!imageExtensions.has(extension)) continue
      const image = nativeImage.createFromPath(source)
      if (image.isEmpty()) continue
      const name = await this.copyUnique(source)
      imported.push(await this.summary(name))
    }
    return imported
  }

  async save(input: SaveImageAssetInput): Promise<ImageAssetSummary> {
    await this.ensureRoot()
    const image = nativeImage.createFromDataURL(input.dataUrl)
    if (image.isEmpty()) throw new Error('Invalid image data')
    const requested = sanitizeImageName(input.name)
    const extension = extname(requested).toLowerCase()
    let name = extension === '.jpg' || extension === '.jpeg' ? requested : `${parse(requested).name}.png`
    const bytes = extension === '.jpg' || extension === '.jpeg' ? image.toJPEG(92) : image.toPNG()
    if (input.createOnly) {
      const parts = parse(name)
      for (let index = 1; ; index++) {
        // Leave room for the numeric suffix within the repository's name limit.
        const suffix = index === 1 ? '' : `-${index}`
        name = `${parts.name.slice(0, 160 - suffix.length - parts.ext.length)}${suffix}${parts.ext}`
        try { await writeFile(this.resolveName(name), bytes, { flag: 'wx' }); break }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
      }
    } else await writeFile(this.resolveName(name), bytes)
    return this.summary(name)
  }

  async rename(input: RenameImageAssetInput): Promise<ImageAssetSummary> {
    const source = this.resolveName(input.name)
    const sourceExtension = extname(input.name).toLowerCase() || '.png'
    const requested = sanitizeImageName(input.nextName)
    const nextName = extname(requested) ? requested : `${requested}${sourceExtension}`
    await rename(source, this.resolveName(nextName))
    return this.summary(nextName)
  }

  async delete(names: string[]): Promise<void> {
    await Promise.all(names.map((name) => rm(this.resolveName(name), { force: true })))
  }

  async export(names: string[], directory: string): Promise<void> {
    await mkdir(directory, { recursive: true })
    await Promise.all(names.map((name) => copyFile(this.resolveName(name), join(directory, sanitizeImageName(name)))))
  }

  pathFor(name: string): string {
    return this.resolveName(name)
  }

  private async summary(name: string): Promise<ImageAssetSummary> {
    const path = this.resolveName(name)
    const fileStat = await stat(path)
    const image = nativeImage.createFromPath(path)
    if (image.isEmpty()) throw new Error(`Unable to read image: ${name}`)
    const size = image.getSize()
    return { name: sanitizeImageName(name), size: fileStat.size, width: size.width, height: size.height, modifiedTime: fileStat.mtime.toISOString() }
  }

  private async copyUnique(source: string): Promise<string> {
    const raw = parse(basename(source))
    // Keep a valid extension even when a file name needs truncation.
    const extension = raw.ext.toLowerCase()
    const safe = sanitizeImageName(raw.name.slice(0, 160 - extension.length) + extension)
    const parts = parse(safe)
    for (let index = 1; ; index++) {
      const suffix = index === 1 ? '' : `-${index}`
      const candidate = `${parts.name.slice(0, 160 - suffix.length - parts.ext.length)}${suffix}${parts.ext}`
      try {
        await copyFile(source, this.resolveName(candidate), constants.COPYFILE_EXCL)
        return candidate
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
  }

  private resolveName(name: string): string {
    const safe = sanitizeImageName(name)
    const path = join(this.root, safe)
    if (basename(path) !== safe) throw new Error('Invalid image name')
    return path
  }

  private async ensureRoot(): Promise<void> {
    await mkdir(this.root, { recursive: true })
  }
}

function sanitizeImageName(value: string): string {
  const name = basename(String(value || '').trim()).replace(/[^a-zA-Z0-9._\-\u4e00-\u9fff\u3040-\u30ff]/g, '_').slice(0, 160)
  if (!name || name === '.' || name === '..') throw new Error('Invalid image name')
  const extension = extname(name).toLowerCase()
  if (extension && !imageExtensions.has(extension)) throw new Error('Unsupported image format')
  return name
}
