import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
let app: ElectronApplication, page: Page, directory: string, nativeViews: boolean
async function launch() {
  app = await electron.launch({ args: ['.', `--user-data-dir=${directory}`], cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: nativeViews ? '1' : '0' } })
  page = await app.firstWindow()
  await page.locator('.tool-button').first().waitFor()
}
test.beforeEach(async ({}, info) => { directory = await mkdtemp(join(tmpdir(), 'mootool-ux-')); nativeViews = info.title.includes('native tool'); await launch() })
test.afterEach(async () => { await app?.close(); await rm(directory, { recursive: true, force: true }) })
async function openJson() { await page.locator('.tool-button').filter({ hasText: 'JSON' }).click(); await page.locator('.json-editor .cm-content').waitFor() }
async function visible() { return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()) }

async function openFromSearch(query: string, toolId: string) {
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  const input = page.locator('.command-palette__search input')
  await expect(input).toBeFocused()
  await input.fill(query)
  await expect(page.locator('.command-result[aria-selected="true"]')).toHaveAttribute('data-command-id', toolId)
  await input.press('Enter')
  await expect(page.locator('.command-palette')).toHaveCount(0)
}

test('search reveals the active sidebar item and reopens the requested conversion tab', async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1080, 720))
  await openFromSearch('计算器', 'calculator')
  await expect(page.locator('.tool-button--active')).toBeInViewport({ ratio: 1 })
  await openFromSearch('url', 'encode')
  const url = page.getByRole('tab', { name: 'URL 转码' })
  await expect(url).toHaveAttribute('aria-selected', 'true')
  await page.locator('.io-workspace .cm-content').first().fill('draft')
  await page.getByRole('tab', { name: 'Native / ASCII' }).click()
  await openFromSearch('url', 'encode')
  await expect(url).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.io-workspace .cm-content').first()).toHaveText('draft')
  const gap = await page.locator('.io-workspace').evaluate(el => {
    const [left, right] = el.querySelectorAll('.text-pane')
    return Math.abs(left.getBoundingClientRect().left - el.getBoundingClientRect().left
      - (el.getBoundingClientRect().right - right.getBoundingClientRect().right))
  })
  expect(gap).toBeLessThan(2)
})

test('native tool search selects the requested algorithm on first load and in a detached window', async () => {
  const algorithm = () => app.evaluate(({ webContents }) => {
    const tool = webContents.getAllWebContents().find(item => item.getURL().includes('toolId=crypto'))
    return tool?.executeJavaScript('document.querySelector(".crypto-panel .compact-field select")?.value')
  })
  await openFromSearch('base64', 'crypto')
  await expect.poll(algorithm).toBe('Base64')
  await openFromSearch('md5', 'crypto')
  await expect.poll(algorithm).toBe('MD5')
  await page.evaluate(() => window.mootool.detachToolWindow('crypto'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus())
  await openFromSearch('sha256', 'crypto')
  await expect.poll(algorithm).toBe('SHA-256')
  await expect.poll(() => page.evaluate(() => window.mootool.getToolWindowState('crypto'))).toMatchObject({ detached: true })
})

test('compact workspace keeps toolbars and Vault menus inside their panes', async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1080, 720))
  const fits = async (selector: string) => {
    const toolbar = page.locator(selector)
    await expect(toolbar).toBeVisible()
    await expect.poll(() => toolbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await openJson()
  await page.locator('.vault-more-menu summary').click()
  await expect(page.locator('.vault-more-menu > div')).toBeInViewport({ ratio: 1 })
  expect(await page.locator('.vault-panel__options').evaluate(el => {
    const label = el.querySelector('label')!
    const sort = el.querySelector('select')!.getBoundingClientRect()
    return label.getBoundingClientRect().bottom <= sort.top || label.getBoundingClientRect().left + label.scrollWidth <= sort.left
  })).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.locator('.vault-more-menu summary')).toBeFocused()
  await fits('.editor-toolbar')
  const divider = page.locator('.json-layout > .pane-resizer').first()
  const bounds = (await divider.boundingBox())!
  await page.mouse.move(bounds.x + bounds.width / 2, 260)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 420, 260)
  await page.mouse.up()
  await expect.poll(() => page.locator('.editor-toolbar').evaluate(el => el.clientWidth)).toBeLessThan(400)
  await fits('.editor-toolbar')
  await expect(page.locator('.editor-toolbar button').last()).toBeInViewport({ ratio: 1 })
  await page.locator('.tool-button').filter({ hasText: '随手记' }).click()
  const more = page.locator('.quick-note-more summary')
  await more.click()
  await expect(page.getByLabel('字号', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await fits('.quick-note-toolbar')
  await page.getByRole('button', { name: '快速替换', exact: true }).click()
  await expect(page.locator('.quick-replace-panel')).toBeVisible()
  await fits('.quick-note-toolbar')
  await openFromSearch('ocr', 'image')
  for (const language of ['zh-CN', 'en-US', 'ja-JP']) {
    await page.locator('.language-menu select').selectOption(language)
    await expect(page.locator('.language-menu select')).toHaveValue(language)
    await fits('.image-main-toolbar')
    await expect(page.locator('.image-main-toolbar button').last()).toBeInViewport({ ratio: 1 })
  }
})

test('JSON toolbar preserves precision and rejects duplicate keys without overwriting the snippet', async () => {
  await openJson()
  const editor = page.locator('.json-editor .cm-content')
  const toolbar = page.locator('.editor-toolbar')
  const saved = () => page.evaluate(async () => (await window.mootool.readJsonVaultFile('snippet.json')).content)
  const input = '{"id":12345678901234567890,"amount":1.234567890123456789}'
  const formatted = '{\n  "id": 12345678901234567890,\n  "amount": 1.234567890123456789\n}'
  await editor.fill(input)
  await toolbar.getByRole('button', { name: '格式化', exact: true }).click()
  await expect.poll(saved).toBe(formatted)
  await toolbar.getByRole('button', { name: '压缩', exact: true }).click()
  await expect.poll(saved).toBe(input)

  const duplicate = '{"id":1,"id":2}'
  await editor.fill(duplicate)
  for (const name of ['格式化', '压缩']) {
    await toolbar.getByRole('button', { name, exact: true }).click()
    const error = page.locator('.toast--error')
    await expect(error).toContainText('$.id')
    await expect(editor).toHaveText(duplicate)
    await expect.poll(saved).toBe(duplicate)
    await error.getByRole('button', { name: '关闭通知' }).click()
  }
})

test('encoding tabs retain drafts when cleared independently and use the selected ASCII base', async () => {
  await page.locator('.tool-button').filter({ hasText: '编码解码' }).click()
  const panes = page.locator('.io-workspace .cm-content')
  await panes.first().fill('我的草稿')
  await panes.last().fill('待还原')
  await page.getByRole('tab', { name: 'URL 转码' }).click()
  await panes.last().fill('🚀%20test')
  await page.getByRole('button', { name: 'URL 解码' }).click()
  await expect(panes.first()).toHaveText('🚀 test')
  await page.getByRole('button', { name: '清空', exact: true }).click()
  await expect(panes.first()).toHaveText('')
  await expect(panes.last()).toHaveText('')
  await page.getByRole('tab', { name: 'Native / Unicode' }).click()
  await expect(panes.first()).toHaveText('我的草稿')
  await expect(panes.last()).toHaveText('待还原')

  await page.getByRole('tab', { name: 'Native / ASCII' }).click()
  await page.getByRole('combobox', { name: 'ASCII' }).selectOption('hex')
  await panes.first().fill('ABC')
  await page.getByRole('button', { name: '转为 ASCII' }).click()
  await expect(panes.last()).toHaveText('41 42 43')
  await panes.first().fill('')
  await page.getByRole('button', { name: '还原文本' }).click()
  await expect(panes.first()).toHaveText('ABC')
})

test('dialogs trap focus, protect forms from backdrop clicks and restore the opener', async () => {
  await openJson()
  const opener = page.getByRole('button', { name: '新建片段', exact: true })
  await opener.click()
  const dialog = page.getByRole('dialog', { name: '新建片段', exact: true }), input = dialog.locator('input')
  await expect(input).toBeFocused()
  await input.fill('keep-my-name.json')
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused()
  const last = dialog.getByRole('button', { name: '创建', exact: true })
  await last.focus(); await page.keyboard.press('Tab')
  const close = dialog.getByRole('button', { name: '关闭 新建片段', exact: true })
  await expect(close).toBeFocused()
  await expect(close.locator('svg circle')).toBeVisible()
  await expect(close).toHaveText('')
  await page.keyboard.press('Shift+Tab'); await expect(last).toBeFocused()
  expect(await page.locator('.app-shell').evaluate(element => Boolean(element.closest('[inert]')))).toBe(true)
  await page.locator('.dialog-backdrop').click({ position: { x: 4, y: 4 } })
  await expect(dialog).toBeVisible(); await expect(input).toHaveValue('keep-my-name.json')
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(opener).toBeFocused()
  expect(await visible()).toBe(true)
  expect(await page.locator('.app-shell').evaluate(element => Boolean(element.closest('[inert]')))).toBe(false)
  await page.getByRole('button', { name: '删除片段', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: '取消', exact: true })).toBeFocused()
  await page.keyboard.press('Enter'); await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.json-editor')).toBeVisible()
})

test('help dialogs use only the circled header close button and return focus to Help', async () => {
  await page.locator('.tool-button').filter({ hasText: 'PDF' }).click()
  const help = page.getByRole('button', { name: '帮助', exact: true })
  await help.click()
  const dialog = page.getByRole('dialog', { name: 'PDF 拆分说明' })
  const close = dialog.getByRole('button', { name: '关闭 PDF 拆分说明', exact: true })
  await expect(dialog.getByRole('button')).toHaveCount(1)
  await expect(dialog.locator('.dialog__footer')).toHaveCount(0)
  await expect(close.locator('svg circle')).toBeVisible()
  await expect(close).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(help).toBeFocused()
})

test('errors persist through elapsed time and routine notifications and can be copied and dismissed', async () => {
  await openJson(); await page.clock.install()
  await page.locator('.json-editor .cm-content').fill('{broken')
  await page.locator('.editor-toolbar').getByRole('button', { name: '格式化', exact: true }).click()
  const error = page.locator('.toast--error')
  await expect(error).toHaveCount(1)
  const message = await error.locator('.toast__message').innerText()
  await page.clock.fastForward(5000); await expect(error).toBeVisible()
  for (let i = 0; i < 5; i++) await page.locator('.editor-toolbar').getByRole('button', { name: /^(复制|已复制)$/ }).click()
  await error.getByRole('button', { name: '复制错误信息', exact: true }).click()
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(message)
  await page.clock.fastForward(5000)
  await expect(page.locator('.toast--success')).toHaveCount(0); await expect(error).toBeVisible()
  await error.getByRole('button', { name: '关闭通知', exact: true }).click(); await expect(error).toHaveCount(0)
})

async function emptyJson() {
  // Simulate a workspace with no selected file; all file actions use the real repositories.
  await app.evaluate(({ ipcMain }) => {
    const original = (ipcMain as any)._invokeHandlers.get('json-vault:workspace')
    ipcMain.removeHandler('json-vault:workspace')
    ipcMain.handle('json-vault:workspace', async event => ({ ...await original(event), file: { relativePath: '', content: '', modifiedAt: '' } }))
  })
  await page.locator('.tool-button').filter({ hasText: 'JSON' }).click()
  await page.locator('.json-empty-state').waitFor()
  await expect.poll(() => page.locator('.vault-panel [data-path]').count()).toBeGreaterThan(0)
}
async function createSnippet(name?: string) {
  const dialog = page.getByRole('dialog', { name: '新建片段', exact: true })
  if (name) await dialog.locator('input').fill(name)
  await dialog.getByRole('button', { name: '创建', exact: true }).click()
  await page.locator('.json-editor .cm-content').waitFor()
}

test('empty JSON creates a named snippet', async () => {
  await emptyJson()
  await page.locator('.json-empty-state').getByRole('button', { name: '新建片段', exact: true }).click()
  await createSnippet('from-empty.json')
  expect(await page.evaluate(() => window.mootool.readJsonVaultFile('from-empty.json'))).toMatchObject({ content: '{\n\n}' })
})

test('empty JSON imports into a new snippet without changing source bytes', async () => {
  await emptyJson()
  const content = '{"id":12345678901234567890,"x":1,"x":2}', path = join(directory, 'import.json')
  await writeFile(path, content)
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }) }, path)
  await page.locator('.json-empty-state').getByRole('button', { name: '导入文件', exact: true }).click()
  await expect(page.getByRole('dialog').locator('input')).toHaveValue('import.json')
  await createSnippet()
  expect((await page.evaluate(() => window.mootool.readJsonVaultFile('import.json'))).content).toBe(content)
  expect(await readFile(path, 'utf8')).toBe(content)
})

test('empty JSON creates a local example only after explicit confirmation', async ({}, info) => {
  await emptyJson()
  await page.evaluate(() => window.mootool.updateSettings({ appearance: { theme: 'light' } }))
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.screenshot({ path: info.outputPath('json-empty-light.png'), animations: 'disabled' })
  await page.locator('.json-empty-state').getByRole('button', { name: '用示例新建', exact: true }).click()
  await expect(page.getByRole('dialog').locator('input')).toHaveValue('example.json')
  await createSnippet()
  expect(JSON.parse((await page.evaluate(() => window.mootool.readJsonVaultFile('example.json'))).content)).toMatchObject({ local: true })
})

async function pdf(path: string, pages: number) {
  const document = await PDFDocument.create()
  for (let i = 0; i < pages; i++) document.addPage([320, 480])
  await writeFile(path, await document.save())
}

test('PDF results open, reveal and copy; cancellation has its own state and preserves prior output', async ({}, info) => {
  test.setTimeout(60_000)
  const first = join(directory, 'first.pdf'), second = join(directory, 'second.pdf'), output = join(directory, 'result.pdf')
  await pdf(first, 4); await pdf(second, 3)
  await app.evaluate(({ dialog, shell }, paths) => {
    ;(globalThis as any).__pdfActions = []
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.first, paths.second] })
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths.output })
    shell.openPath = async path => { (globalThis as any).__pdfActions.push(['open', path]); return '' }
    shell.showItemInFolder = path => { (globalThis as any).__pdfActions.push(['reveal', path]) }
  }, { first, second, output })
  await page.locator('.tool-button').filter({ hasText: 'PDF' }).click()
  await page.getByRole('tab', { name: '合并 PDF', exact: true }).click()
  await page.getByRole('button', { name: '添加 PDF', exact: true }).click()
  await expect(page.locator('.pdf-table tbody tr')).toHaveCount(2)
  await page.getByRole('button', { name: '开始合并', exact: true }).click()
  await expect(page.locator('.pdf-output-item code')).toHaveText(output)
  for (const name of [/^打开文件 /, /^在文件夹中显示 /, /^复制路径 /]) await page.locator('.pdf-output-item').getByRole('button', { name }).click()
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(output)
  expect(await app.evaluate(() => (globalThis as any).__pdfActions)).toEqual([['open', output], ['reveal', output]])
  expect(await page.evaluate(async path => { try { await window.mootool.actOnPdfOutput(path, 'open'); return false } catch { return true } }, first)).toBe(true)
  for (const close of await page.locator('.toast--success .toast__dismiss').all()) await close.click()
  await page.evaluate(() => window.mootool.updateSettings({ appearance: { theme: 'light' } }))
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.screenshot({ path: info.outputPath('pdf-results-light.png'), animations: 'disabled' })
  await page.evaluate(() => window.mootool.updateSettings({ appearance: { theme: 'dark' } }))
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.screenshot({ path: info.outputPath('pdf-results-dark.png'), animations: 'disabled' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1080, 760))
  await page.screenshot({ path: info.outputPath('pdf-results-narrow-dark.png'), animations: 'disabled' })
  for (const button of await page.locator('.pdf-output-item__actions button').all()) {
    const box = await button.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x + box!.width).toBeLessThanOrEqual((await page.evaluate(() => innerWidth)) + 1)
  }
  const before = await readFile(output)
  await pdf(first, 5000); await pdf(second, 5000)
  for (const input of await page.locator('.pdf-table tbody input:not([type="checkbox"])').all()) await input.fill('1-5000')
  await page.getByRole('button', { name: '开始合并', exact: true }).click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.locator('.pdf-operation-summary')).toHaveText('已取消')
  await expect(page.locator('.pdf-table .pdf-status--cancelled')).toHaveCount(2)
  await expect(page.locator('.toast--error')).toHaveCount(0)
  expect(await readFile(output)).toEqual(before)
})

test('Escape defaults to hiding and opt-out persists after restart without disabling dialog Escape', async () => {
  expect((await page.evaluate(() => window.mootool.getSettings())).general.escapeHidesWindow).toBe(true)
  await page.keyboard.press('Escape'); await expect.poll(visible).toBe(false)
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.focus() })
  await page.locator('.sidebar-footer .icon-ghost').click()
  await page.getByRole('switch', { name: '按 Esc 隐藏窗口', exact: true }).click()
  await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).general.escapeHidesWindow)).toBe(false)
  await openJson(); await page.getByRole('button', { name: '新建片段', exact: true }).click()
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await visible()).toBe(true)
  await app.close(); await launch()
  expect((await page.evaluate(() => window.mootool.getSettings())).general.escapeHidesWindow).toBe(false)
  await page.keyboard.press('Escape'); await page.waitForTimeout(100); expect(await visible()).toBe(true)
})

test('Escape preference updates an existing detached native tool view', async () => {
  await page.locator('.tool-button').filter({ hasText: '计算器' }).click()
  await expect.poll(() => app.evaluate(async ({ webContents }) => {
    const contents = webContents.getAllWebContents().find(item => item.getURL().includes('toolId=calculator'))
    try { return await contents?.executeJavaScript(`Boolean(document.querySelector('#calculator-expression'))`) } catch { return false }
  })).toBe(true)
  await page.evaluate(() => window.mootool.detachToolWindow('calculator'))
  async function escape() {
    await app.evaluate(async ({ webContents }) => {
      const contents = webContents.getAllWebContents().find(item => item.getURL().includes('toolId=calculator'))!
      await contents.executeJavaScript(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`)
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'ESC' }); contents.sendInputEvent({ type: 'keyUp', keyCode: 'ESC' })
    })
  }
  await page.evaluate(() => window.mootool.updateSettings({ general: { escapeHidesWindow: false } })); await escape()
  expect((await page.evaluate(() => window.mootool.getToolWindowSnapshot())).tools.find(tool => tool.toolId === 'calculator')?.detached).toBe(true)
  await page.evaluate(() => window.mootool.updateSettings({ general: { escapeHidesWindow: true } })); await escape()
  await expect.poll(async () => (await page.evaluate(() => window.mootool.getToolWindowSnapshot())).tools.find(tool => tool.toolId === 'calculator')?.detached).toBe(false)
})

test('favorite tools persist, stay unique in search and support keyboard removal', async () => {
  const row = page.locator('.tool-button-row').filter({ has: page.getByRole('button', { name: '计算器', exact: true }) })
  await row.hover()
  await row.getByRole('button', { name: '收藏「计算器」' }).click()
  const favorites = page.locator('.tool-group--favorites')
  await expect(favorites.locator('.tool-button')).toHaveText('计算器')
  await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).layout.favoriteToolIds)).toEqual(['calculator'])
  await app.close()
  await launch()
  await expect(page.locator('.tool-group--favorites .tool-button')).toHaveText('计算器')
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  const input = page.locator('.command-palette__search input')
  const selected = page.locator('.command-result[aria-selected="true"]')
  await expect(page.locator('[data-command-id="calculator"]')).toHaveCount(1)
  await expect(selected).toHaveAttribute('data-command-id', 'calculator')
  await input.press('ControlOrMeta+d')
  await expect(page.locator('.tool-group--favorites')).toHaveCount(0)
  await expect(selected).toHaveAttribute('data-command-id', 'calculator')
  await input.fill('sha256')
  await input.press('ControlOrMeta+d')
  await expect(page.locator('.tool-group--favorites .tool-button')).toHaveText('加解密/随机')
  await input.press('Enter')
  await expect(page.locator('.crypto-panel .compact-field select').first()).toHaveValue('SHA-256')
})

test('favorite filtering limits selection and prevents reordering hidden rows', async () => {
  await page.evaluate(async () => {
    for (const kind of ['regex', 'cron', 'color'] as const) {
      const folderId = (await window.mootool.listFavoriteFolders(kind))[0].id
      await window.mootool.saveFavorite({ kind, folderId, name: 'First', value: '#123456', description: 'Keep' })
      await window.mootool.saveFavorite({ kind, folderId, name: 'Second', value: '#ABCDEF' })
    }
  })
  for (const query of ['regex', 'cron', 'colorBoard']) {
    await openFromSearch(query, query)
    const color = query === 'colorBoard'
    await page.getByRole('button', { name: '收藏夹', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '收藏夹', exact: true })
    const filter = dialog.getByRole('searchbox')
    const records = dialog.locator(color ? '.color-collection-card' : '.favorite-item')
    await expect(records).toHaveCount(2)
    await filter.fill('keep')
    await expect(records).toHaveCount(1)
    await expect(records).toContainText('First')
    if (color) {
      await dialog.getByRole('button', { name: '选择', exact: true }).click()
      await dialog.getByRole('button', { name: '全选' }).click()
    } else await dialog.getByRole('checkbox', { name: '全选' }).check()
    await expect(dialog.getByRole('button', { name: '下移' }).first()).toBeDisabled()
    await filter.fill('#abc')
    await expect(records).toContainText('Second')
    await expect(dialog.getByRole('button', { name: '删除', exact: true }).first()).toBeDisabled()
    await filter.fill('missing')
    await expect(dialog).toContainText('没有匹配的收藏')
    await filter.fill('')
    await expect(records).toHaveCount(2)
    if (!color) {
      await records.filter({ hasText: 'First' }).getByRole('button', { name: '编辑' }).click()
      const name = dialog.getByRole('textbox', { name: '名称', exact: true })
      await name.fill('Renamed')
      await name.press('Enter')
      const renamed = records.filter({ hasText: 'Renamed' })
      await expect(renamed).toHaveCount(1)
      await renamed.getByRole('button', { name: '删除' }).click()
      await expect(page.getByRole('dialog').last()).toContainText('确定删除「Renamed」')
      await page.keyboard.press('Escape')
      await expect(renamed).toHaveCount(1)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})

test('send tool text creates independent JSON and note copies and preserves the source', async () => {
  await page.evaluate(root => window.mootool.updateSettings({ vault: { jsonPath: `${root}/json`, quickNotePath: `${root}/notes` } }), directory)
  await openFromSearch('url', 'encode')
  const source = page.locator('.io-workspace .cm-content').first()
  const send = page.locator('.io-workspace .send-tool-text').first()
  const content = '{"id":9007199254740993,"amount":1.200}'
  await source.fill(content)
  for (let i = 1; i <= 2; i++) {
    await send.click()
    await page.getByRole('button', { name: '添加到 JSON 工作台' }).click()
    await expect(page.locator('.json-editor .cm-content')).toHaveText(content)
    await expect.poll(() => page.evaluate(async () => (await window.mootool.listJsonVault()).length)).toBe(i)
    await openFromSearch('url', 'encode')
    await expect(source).toHaveText(content)
  }
  await source.fill('plain text')
  await send.click()
  await expect(page.getByRole('button', { name: '添加到 JSON 工作台' })).toBeDisabled()
  await page.getByRole('button', { name: '添加到随手记' }).click()
  await expect(page.getByLabel('笔记内容', { exact: true })).toHaveText('plain text')
})

test('native tool sends to a detached JSON workspace and rejects invalid sources or content', async () => {
  await page.evaluate(root => window.mootool.updateSettings({ vault: { jsonPath: `${root}/json` } }), directory)
  await page.evaluate(() => window.mootool.detachToolWindow('json'))
  await openFromSearch('base64', 'crypto')
  const findView = (id: string) => app.context().pages().find(view => view.url().includes(`toolId=${id}`))
  await expect.poll(() => !!findView('crypto') && !!findView('json')).toBe(true)
  const crypto = findView('crypto')!
  const json = findView('json')!
  await expect(crypto.evaluate(() => window.mootool.sendToolText({ source: 'http', kind: 'json', content: '{}' }))).rejects.toThrow('Invalid tool window access')
  await expect(crypto.evaluate(() => window.mootool.sendToolText({ source: 'crypto', kind: 'json', content: 'invalid' }))).rejects.toThrow()
  await expect(crypto.evaluate(() => window.mootool.sendToolText({ source: 'crypto', kind: 'json', content: 'x'.repeat(1_000_001) }))).rejects.toThrow('Invalid tool text')
  await crypto.locator('.crypto-panel .cm-content').first().fill('{"sent":true}')
  await crypto.locator('.send-tool-text').first().click()
  await crypto.getByRole('button', { name: '添加到 JSON 工作台' }).click()
  await expect(json.locator('.json-editor .cm-content')).toHaveText('{"sent":true}')
  await expect.poll(() => json.evaluate(() => document.hasFocus())).toBe(true)
})

test('command preview shortcuts pin actions and import inline results', async () => {
  await page.evaluate(root => window.mootool.updateSettings({ vault: { quickNotePath: `${root}/notes` } }), directory)
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  const input = page.locator('.command-palette__search input')
  await input.fill('base64 decode aGVsbG8=')
  await input.press('Enter')
  await expect(page.getByRole('textbox', { name: '结果预览' })).toHaveText('hello')
  await page.keyboard.press('ControlOrMeta+d')
  await expect.poll(() => page.evaluate(async () => (await window.mootool.getCommandPaletteState()).pinnedActionIds)).toEqual(['base64-decode'])
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('files:save-text')
    ipcMain.handle('files:save-text', (_event, input) => input.content === 'hello' && input.kind === 'text' ? 'clipboard.txt' : null)
  })
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.locator('.command-palette__preview-actions [role="status"]')).toHaveText('已保存文件')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByLabel('笔记内容', { exact: true })).toHaveText('hello')
})
