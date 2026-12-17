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
  await main.evaluate(() => window.mootool.updateSettings({ general: { language: 'zh-CN' } }))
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

test('saves and pins a confirmed screenshot and discards a cancelled selection', async () => {
  const fixture = await main.evaluate(async () => (await window.mootool.readImageAsset('landscape.png')).dataUrl)
  await app.evaluate(({ desktopCapturer, nativeImage, screen }, dataUrl) => {
    desktopCapturer.getSources = async () => [{
      id: 'screen:test:0',
      name: 'Capture fixture',
      display_id: String(screen.getPrimaryDisplay().id),
      thumbnail: nativeImage.createFromDataURL(dataUrl),
      appIcon: null
    }]
  }, fixture)
  const captureButton = main.getByRole('button', { name: '截图', exact: true })
  async function selectRegion(): Promise<Page> {
    const [overlay] = await Promise.all([app.waitForEvent('window'), captureButton.click()])
    await expect(overlay.locator('.screen-capture-overlay__image')).toBeVisible()
    const { width, height } = await overlay.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    await overlay.mouse.move(width * 0.25, height * 0.25)
    await overlay.mouse.down()
    await overlay.mouse.move(width * 0.75, height * 0.75, { steps: 3 })
    await overlay.mouse.up()
    await expect(overlay.locator('.screen-capture-overlay__selection')).toBeVisible()
    return overlay
  }

  const cancelled = await selectRegion()
  const cancelledWindow = await app.browserWindow(cancelled)
  await cancelledWindow.evaluate(window => window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }))
  await expect.poll(() => cancelled.isClosed()).toBe(true)
  await expect(captureButton).toBeEnabled()
  expect(app.windows()).toEqual([main])
  expect(await main.evaluate(async () => (await window.mootool.listImageAssets()).some(asset => asset.name.startsWith('Screenshot-')))).toBe(false)

  const overlay = await selectRegion()
  const [width, height] = (await overlay.locator('.screen-capture-overlay__size').innerText()).split(' × ').map(Number)
  expect(Math.abs(width - 160)).toBeLessThanOrEqual(1)
  expect(Math.abs(height - 90)).toBeLessThanOrEqual(1)
  const overlayWindow = await app.browserWindow(overlay)
  const [pin] = await Promise.all([
    app.waitForEvent('window'),
    overlayWindow.evaluate(window => window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' }))
  ])
  const image = pin.getByRole('img', { name: /^Screenshot-.*\.png$/ })
  await expect(image).toHaveJSProperty('naturalWidth', width)
  await expect(image).toHaveJSProperty('naturalHeight', height)
  const pinnedWindow = await app.browserWindow(pin)
  expect(await pinnedWindow.evaluate(window => window.isVisible() && window.isAlwaysOnTop() && window.getParentWindow() === null)).toBe(true)
  const name = await image.getAttribute('alt')
  await expect(main.locator('.image-canvas img')).toHaveAttribute('alt', name!)
  await expect(main.locator('.image-list-item').getByText(name!, { exact: true })).toBeVisible()
})

test('restores the workbench after capture source errors and offers macOS permission recovery', async () => {
  await app.evaluate(({ desktopCapturer, shell }) => {
    const state = globalThis as typeof globalThis & { openedSettings: string[] }
    state.openedSettings = []
    shell.openExternal = async url => { state.openedSettings.push(url) }
    desktopCapturer.getSources = async () => { throw new Error('Failed to get sources.') }
  })
  const openedSettings = () => app.evaluate(() => (globalThis as typeof globalThis & { openedSettings: string[] }).openedSettings)
  const workbench = await app.browserWindow(main)
  for (const denied of process.platform === 'darwin' ? [false, true] : [false]) {
    if (process.platform === 'darwin') await app.evaluate(({ systemPreferences }, denied) => {
      systemPreferences.getMediaAccessStatus = () => denied ? 'denied' : 'granted'
    }, denied)
    const pendingWindow = app.waitForEvent('window')
    const capture = main.evaluate(() => window.mootool.captureAndPinScreen())
    const message = await pendingWindow
    const dialog = message.getByRole('dialog', { name: '截图' })
    await expect(dialog).toBeVisible()
    expect(await workbench.evaluate(window => window.isVisible())).toBe(true)
    const close = dialog.getByRole('button', { name: '关闭 截图', exact: true })
    await expect(close.locator('svg circle')).toBeVisible()
    await expect.poll(() => dialog.locator('.dialog__body').evaluate(body => body.scrollHeight <= body.clientHeight)).toBe(true)
    await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toHaveCount(0)
    if (denied) {
      await expect(dialog).toContainText('MooTool 需要录屏权限')
      await dialog.getByRole('button', { name: '打开系统设置' }).click()
    } else {
      await expect(dialog).toContainText('无法读取屏幕画面，请稍后重试。')
      await close.click()
    }
    await capture
    expect(await openedSettings()).toEqual(denied ? [expect.stringMatching(/^x-apple\.systempreferences:.*\?Privacy_ScreenCapture$/)] : [])
  }
  await expect.poll(() => app.windows().length).toBe(1)
  await expect(main.locator('.image-list-item')).toHaveCount(2)
  await expect(main.getByRole('button', { name: '截图', exact: true })).toBeEnabled()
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
