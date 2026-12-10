import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let main: Page
let userData: string

test.beforeEach(async ({}, testInfo) => {
  userData = await mkdtemp(join(tmpdir(), 'mootool-image-pin-'))
  app = await electron.launch({
    args: ['.', `--user-data-dir=${userData}`],
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: testInfo.title.includes('detached') ? '1' : '0' }
  })
  main = await app.firstWindow()
  await main.evaluate(async () => {
    for (const [name, width, height, color] of [
      ['landscape.png', 320, 180, '#126ac6'],
      ['portrait.png', 180, 320, '#d26326']
    ] as const) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')!
      context.fillStyle = color
      context.fillRect(0, 0, width, height)
      await window.mootool.saveImageAsset({ name, dataUrl: canvas.toDataURL() })
    }
  })
  await main.getByRole('button', { name: '图片助手', exact: true }).click()
})

test.afterEach(async () => {
  await app?.close()
  await rm(userData, { recursive: true, force: true })
})

test('pins one image, keeps it above the workbench, and zooms and closes it', async () => {
  await main.locator('.image-list-item').getByRole('button', { name: /landscape\.png/ }).click()
  const [pin] = await Promise.all([
    app.waitForEvent('window'),
    main.getByRole('button', { name: '置顶贴图', exact: true }).click()
  ])
  const image = pin.getByRole('img', { name: 'landscape.png' })
  await expect(image).toHaveJSProperty('naturalWidth', 320)
  const native = await app.browserWindow(pin)
  const mainWindow = await app.browserWindow(main)
  expect(await native.evaluate(window => window.getParentWindow() === null)).toBe(true)
  await mainWindow.evaluate(window => window.focus())
  expect(await native.evaluate(window => window.isAlwaysOnTop() && window.isVisible())).toBe(true)
  expect(await main.evaluate(() => window.mootool.getPinnedImage())).toBeNull()

  const initialSize = await native.evaluate(window => window.getBounds())
  await pin.getByRole('button', { name: '放大', exact: true }).click()
  await expect.poll(() => native.evaluate(window => window.getBounds().width)).toBeGreaterThan(initialSize.width)
  const zoomedWidth = await native.evaluate(window => window.getBounds().width)
  await image.hover()
  await pin.mouse.wheel(0, 100)
  await expect.poll(() => native.evaluate(window => window.getBounds().width)).toBeLessThan(zoomedWidth)
  await expect(pin.locator('header')).toHaveCSS('-webkit-app-region', 'drag')

  await native.evaluate(window => {
    window.focus()
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  })
  await expect.poll(() => pin.isClosed()).toBe(true)
  await expect(main.locator('.image-canvas img')).toHaveAttribute('alt', 'landscape.png')
})

test('pins each selected image from a detached tool and closes the pins independently', async () => {
  await expect.poll(() => main.evaluate(() => window.mootool.getToolWindowState('image'))).toMatchObject({ ready: true })
  await main.evaluate(() => window.mootool.detachToolWindow('image'))

  const evaluateImageTool = (script: string) => app.evaluate(({ webContents }, script) => {
    const tool = webContents.getAllWebContents().find(contents => new URL(contents.getURL()).searchParams.get('toolId') === 'image')
    return tool?.executeJavaScript(script)
  }, script)
  await expect.poll(() => evaluateImageTool('document.querySelectorAll(".image-list-item input:checked").length')).toBe(1)
  await evaluateImageTool('document.querySelector(".image-list-item input:not(:checked)").click()')
  await expect.poll(() => evaluateImageTool('document.querySelectorAll(".image-list-item input:checked").length')).toBe(2)
  await evaluateImageTool('document.querySelector(\'button[title="将所选图片分别显示在独立的置顶窗口"]\').click()')
  const pins = () => app.windows().filter(page => page.url().includes('window=pinned-image'))
  await expect.poll(() => pins().length).toBe(2)
  const windows = new Map(await Promise.all(pins().map(async pin => {
    const image = pin.getByRole('img')
    await expect(image).toBeVisible()
    const native = await app.browserWindow(pin)
    expect(await native.evaluate(window => window.isAlwaysOnTop() && window.getParentWindow() === null)).toBe(true)
    return [await image.getAttribute('alt'), pin] as const
  })))
  const landscape = windows.get('landscape.png')!
  const portrait = windows.get('portrait.png')!
  if (process.platform === 'darwin') {
    const nativeWindows = await Promise.all([app.browserWindow(landscape), app.browserWindow(portrait)])
    const positions = await Promise.all(nativeWindows.map(window => window.evaluate(window => window.getBounds().y)))
    expect(Math.abs(positions[0] - positions[1])).toBe(32)
  }
  await main.evaluate(() => window.mootool.dockToolWindow('image'))
  await main.evaluate(() => window.mootool.deleteImageAssets(['portrait.png']))
  await expect(portrait.getByRole('img', { name: 'portrait.png' })).toHaveJSProperty('naturalHeight', 320)

  await landscape.getByRole('button', { name: '关闭', exact: true }).click()
  await expect.poll(() => landscape.isClosed()).toBe(true)
  await expect(portrait.getByRole('img', { name: 'portrait.png' })).toBeVisible()
  await portrait.getByRole('button', { name: '关闭', exact: true }).click()
  await expect.poll(() => pins().length).toBe(0)
})
