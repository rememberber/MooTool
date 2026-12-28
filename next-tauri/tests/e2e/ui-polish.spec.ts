import { expect, test } from '@playwright/test'

for (const theme of ['light', 'dark'] as const) {
  for (const locale of ['zh-CN', 'en-US', 'ja-JP'] as const) {
    test(`${theme} ${locale}: compact rail keeps its active selection and settings accessible`, async ({ page }) => {
      await page.setViewportSize({ width: 900, height: 600 })
      await page.addInitScript(({ theme, locale }) => localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
        general: { language: locale }, appearance: { theme }, layout: { showRecent: true }
      })), { theme, locale })
      await page.goto('/')
      const sidebar = page.locator('.sidebar')
      const footer = sidebar.locator('.sidebar-footer')
      const calc = sidebar.locator('.tool-nav').getByRole('button', { name: { 'zh-CN': '计算器', 'en-US': 'Calculator', 'ja-JP': '計算機' }[locale], exact: true })
      await calc.click()
      await expect(calc).toHaveAttribute('aria-current', 'page')
      const toggle = sidebar.getByRole('button', { name: { 'zh-CN': '收起导航栏', 'en-US': 'Collapse sidebar', 'ja-JP': 'サイドバーを折りたたむ' }[locale] })
      await toggle.click()
      await expect(page.locator('.app-shell')).toHaveClass(/app-shell--compact\b/)
      await expect(calc).toBeInViewport({ ratio: 1 })
      await expect(calc).toHaveCSS('background-color', await calc.evaluate(el => {
        const probe = document.createElement('div')
        probe.style.backgroundColor = 'var(--navigation-selected)'
        el.append(probe)
        const color = getComputedStyle(probe).backgroundColor
        probe.remove()
        return color
      }))
      await expect(calc).not.toHaveCSS('box-shadow', 'none')
      const settings = footer.getByRole('button', { name: { 'zh-CN': '设置', 'en-US': 'Settings', 'ja-JP': '設定' }[locale], exact: true })
      await expect(settings).toBeInViewport({ ratio: 1 })
      expect(await footer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await settings.focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      await expect(settings).toBeFocused()
      await expect(settings).toHaveCSS('outline-style', 'solid')
      await settings.press('Enter')
      await expect(page.locator('.settings-page')).toBeVisible()
      await expect(settings).toHaveAttribute('aria-current', 'page')
    })
  }
}

test('Image empty picker saves a JPEG copy even when focus refresh fires during the read', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 })
  await page.addInitScript(() => localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'en-US' } })))
  // Trigger the real focus handler during the saved asset read (not during
  // conversion). The explicit saved selection must beat background refresh.
  await page.route('**/src/platform/api/imageApi.ts', async route => {
    const response = await route.fetch()
    const source = (await response.text()).replace('export function workspaceImageApi(', 'function originalWorkspaceImageApi(')
    await route.fulfill({ response, body: `${source}\nexport function workspaceImageApi(workspace) {
      const api = originalWorkspaceImageApi(workspace);
      const read = api.read;
      let fired = false;
      api.read = async name => {
        if (!fired && name === 'gallery_copy.JPEG') {
          fired = true;
          window.dispatchEvent(new Event('focus'));
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        return read(name);
      };
      return api;
    }` })
  })
  await page.goto('/?surface=image')
  const empty = page.locator('.image-preview-placeholder')
  await expect(empty).toContainText('Select or import an image')
  await expect(empty).toContainText('PNG, JPEG, WebP, GIF, BMP')
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 31; canvas.height = 17
    return canvas.toDataURL('image/png')
  })
  const chooser = page.waitForEvent('filechooser')
  await empty.getByRole('button', { name: 'Import images', exact: true }).click()
  await (await chooser).setFiles({ name: 'original.png', mimeType: 'image/png', buffer: Buffer.from(png.split(',')[1], 'base64') })
  const preview = page.locator('.image-preview img')
  await expect(preview).toHaveAttribute('alt', 'original.png')
  await page.locator('[data-image-action=save]').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('gallery copy.JPEG')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(preview).toHaveAttribute('alt', 'gallery_copy.JPEG')
  await expect(preview).toHaveAttribute('src', /^data:image\/jpeg;base64,\/9j\//)
  expect(await preview.evaluate(async (img: HTMLImageElement) => { await img.decode(); return [img.naturalWidth, img.naturalHeight] })).toEqual([31, 17])
  await page.locator('.image-library-item button').filter({ hasText: 'original.png' }).click()
  await expect(preview).toHaveAttribute('src', png)
})
