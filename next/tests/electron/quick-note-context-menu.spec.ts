import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import type { Menu, PopupOptions } from 'electron'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseNote } from '../../electron/main/quickNoteVaultRepository'

const editorSelector = '.quick-note-code-editor .cm-content'
const note = 'synthetic quick note'

for (const native of [true, false]) {
  test(`Quick Note native edit menu targets the ${native ? 'docked and detached view' : 'single-renderer fallback'}`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'mootool-quick-note-menu-'))
    let app: ElectronApplication | undefined
    try {
      await mkdir(join(root, 'notes'))
      const notePath = join(root, 'notes', 'Menu.txt')
      await writeFile(notePath, note)
      // Quick Note persists its YAML metadata on save; compare note bodies
      // using the real reader and require both cut and paste to reach disk.
      const savedNote = async () => parseNote(await readFile(notePath, 'utf8'), 'Menu', await stat(notePath))
      const instance = app = await electron.launch({
        args: ['.', `--user-data-dir=${join(root, 'user')}`],
        cwd: process.cwd(),
        env: { ...process.env, NODE_ENV: 'test', HOME: root, USERPROFILE: root, MOOTOOL_TOOL_VIEWS: native ? '1' : '0' }
      })
      const page = await instance.firstWindow()
      await page.evaluate(async root => {
        await window.mootool.updateSettings({ general: { language: 'zh-CN' }, vault: { quickNotePath: `${root}/notes` } })
      }, root)
      await page.locator('.tool-button').filter({ hasText: '随手记' }).click()
      const contentsId = async () => instance.evaluate(({ BrowserWindow, webContents }, native) => (
        native ? webContents.getAllWebContents().find(item => item.getURL().includes('toolId=quickNote'))?.id
          : BrowserWindow.getAllWindows()[0].webContents.id
      ) ?? 0, native)
      await expect.poll(contentsId).toBeGreaterThan(0)
      const id = await contentsId()
      const evalEditor = (script: string) => instance.evaluate(({ webContents }, { id, script }) => webContents.fromId(id)!.executeJavaScript(script), { id, script })
      await expect.poll(() => evalEditor(`document.querySelector(${JSON.stringify(editorSelector)})?.textContent`)).toBe(note)
      await expect.poll(() => evalEditor(`getComputedStyle(document.querySelector(${JSON.stringify(editorSelector)})).fontWeight`)).toBe('400')
      // Check the real line-number gutter, including its active line and
      // ordinary visible rows. The shared code editor weight must not leak.
      await expect.poll(() => evalEditor(`Array.from(document.querySelectorAll('.quick-note-code-editor .cm-lineNumbers .cm-gutterElement')).filter(node => /^\\d+$/.test(node.textContent.trim())).map(node => getComputedStyle(node).fontWeight)`)).toEqual(expect.arrayContaining(['400']))
      expect(await evalEditor(`Array.from(document.querySelectorAll('.quick-note-code-editor .cm-lineNumbers .cm-gutterElement')).filter(node => /^\\d+$/.test(node.textContent.trim())).every(node => getComputedStyle(node).fontWeight === '400')`)).toBe(true)


      // Intercept only the native popup and OS clipboard methods on the target
      // WebContents. Chromium still creates the real context-menu event from a
      // right mouse click. Invoke the actual generated item's callback. Use
      // synthetic ClipboardEvents in CodeMirror to verify edits without ever
      // reading or replacing the user's OS clipboard.
      await instance.evaluate(({ Menu, webContents }, id) => {
        const state = { menu: null as Menu | null, options: null as PopupOptions | null, count: 0, actions: [] as string[], clipboard: '', pending: Promise.resolve() }
        Reflect.set(globalThis, 'quickNoteMenuTest', state)
        Menu.prototype.popup = function (options) {
          state.menu = this
          state.options = options ?? null
          state.count += 1
        }
        const contents = webContents.fromId(id)!
        // The fake clipboard has data after a synthetic copy/cut, not the
        // system clipboard. Advertise that capability to the real handler.
        contents.prependListener('context-menu', (_event, params) => {
          params.editFlags.canPaste = Boolean(state.clipboard)
        })
        for (const action of ['cut', 'copy', 'paste'] as const) {
          contents[action] = () => {
            state.actions.push(action)
            state.pending = contents.executeJavaScript(`(() => {
              const editor = document.querySelector('.quick-note-code-editor .cm-content')
              const data = new DataTransfer()
              if (${JSON.stringify(action)} === 'paste') data.setData('text/plain', ${JSON.stringify(state.clipboard)})
              editor.dispatchEvent(new ClipboardEvent(${JSON.stringify(action)}, { clipboardData: data, bubbles: true, cancelable: true }))
              return data.getData('text/plain')
            })()`).then(value => { if (action !== 'paste') state.clipboard = value })
          }
        }
      }, id)
      const popup = async () => instance.evaluate(() => {
        const state = Reflect.get(globalThis, 'quickNoteMenuTest')
        return { count: state.count, owner: state.options?.window?.id, items: state.menu?.items.filter((item: Electron.MenuItem) => item.id).map((item: Electron.MenuItem) => ({ id: item.id, label: item.label, enabled: item.enabled })) ?? [] }
      })
      const rightClick = async (selector = editorSelector) => instance.evaluate(async ({ webContents }, { id, selector }) => {
        const contents = webContents.fromId(id)!
        const point = await contents.executeJavaScript(`(() => {
          const node = document.querySelector(${JSON.stringify(selector)})
          if (!node) throw Error('No target')
          const rect = node.getBoundingClientRect()
          return { x: Math.round(rect.left + Math.min(rect.width / 2, 14)), y: Math.round(rect.top + Math.min(rect.height / 2, 12)) }
        })()`)
        contents.focus()
        contents.sendInputEvent({ type: 'mouseMove', ...point })
        contents.sendInputEvent({ type: 'mouseDown', ...point, button: 'right', clickCount: 1 })
        contents.sendInputEvent({ type: 'mouseUp', ...point, button: 'right', clickCount: 1 })
      }, { id, selector })
      const clickItem = async (action: string) => instance.evaluate(async (_, action) => {
        const state = Reflect.get(globalThis, 'quickNoteMenuTest')
        const item = state.menu.getMenuItemById(action)
        if (!item?.enabled) throw new Error('Disabled or missing menu action: ' + action)
        item.click(item, state.options.window, {})
        await state.pending
      }, action)

      const before = (await popup()).count
      await rightClick()
      await expect.poll(async () => (await popup()).count).toBe(before + 1)
      const docked = await popup()
      expect(docked.items.map((item: { id: string; label: string }) => [item.id, item.label])).toEqual([
        ['cut', '剪切'], ['copy', '复制'], ['paste', '粘贴'], ['selectAll', '全选']
      ])
      const owner = await instance.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].id)
      expect(docked.owner).toBe(owner)
      await clickItem('selectAll')
      await expect.poll(() => evalEditor('window.getSelection()?.toString()')).toBe(note)

      await rightClick()
      await expect.poll(async () => (await popup()).count).toBe(before + 2)
      expect((await popup()).items.filter((item: { id: string }) => ['copy', 'cut'].includes(item.id)).map((item: { enabled: boolean }) => item.enabled)).toEqual([true, true])
      await clickItem('copy')
      expect(await instance.evaluate(() => Reflect.get(globalThis, 'quickNoteMenuTest').clipboard)).toBe(note)
      await clickItem('cut')
      await expect.poll(() => evalEditor(`document.querySelector(${JSON.stringify(editorSelector)})?.textContent`)).toBe('')
      await expect.poll(async () => (await savedNote()).content).toBe('')
      await rightClick()
      await expect.poll(async () => (await popup()).count).toBe(before + 3)
      expect((await popup()).items.filter((item: { id: string }) => ['copy', 'cut'].includes(item.id)).map((item: { enabled: boolean }) => item.enabled)).toEqual([false, false])
      await clickItem('paste')
      await expect.poll(() => evalEditor(`document.querySelector(${JSON.stringify(editorSelector)})?.textContent`)).toBe(note)
      await expect.poll(async () => (await savedNote()).content).toBe(note)
      expect((await savedNote()).metadata.title).toBe('Menu')
      expect((await savedNote()).metadata.syntax).toBe('text/plain')
      expect(await instance.evaluate(() => Reflect.get(globalThis, 'quickNoteMenuTest').actions)).toEqual(['copy', 'cut', 'paste'])

      // The file tree retains its existing custom menu, not a native edit menu.
      await rightClick('.quick-note-tree [data-path="Menu.txt"]')
      await expect.poll(() => evalEditor('Boolean(document.querySelector(".quick-note-context-menu")) || Boolean(document.querySelector(".quick-note-tree-context-menu")) || Boolean(document.querySelector("[role=menu]"))')).toBe(true)
      expect((await popup()).count).toBe(before + 3)
      await evalEditor('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))')
      if (native) {
        await evalEditor('document.querySelector(".tool-window-toggle").click()')
        await expect.poll(() => page.evaluate(async () => (await window.mootool.getToolWindowSnapshot()).tools.find(tool => tool.toolId === 'quickNote')?.detached)).toBe(true)
        await page.evaluate(() => window.mootool.updateSettings({ general: { language: 'en-US' } }))
        await rightClick()
        await expect.poll(async () => (await popup()).count).toBe(before + 4)
        const detached = await popup()
        expect(detached.owner).not.toBe(owner)
        expect(detached.items.map((item: { label: string }) => item.label)).toEqual(['Cut', 'Copy', 'Paste', 'Select All'])
        expect(await contentsId()).toBe(id)
        await clickItem('selectAll')
        await expect.poll(() => evalEditor('window.getSelection()?.toString()')).toBe(note)
      }
    } finally {
      await app?.close()
      await rm(root, { recursive: true, force: true })
    }
  })
}

for (const width of [1080, 1440]) {
  test(`Quick Note body text is regular while syntax emphasis, markdown headings, and other editors keep their styling (${width}px)`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'mootool-quick-note-typography-'))
    let app: ElectronApplication | undefined
    try {
      await mkdir(join(root, 'notes'))
      await writeFile(join(root, 'notes', 'Typography.md'), '# Heading\n\nPlain body with **bold** and *italic*.')
      app = await electron.launch({
        args: ['.', `--user-data-dir=${join(root, 'user')}`], cwd: process.cwd(),
        env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0', HOME: root, USERPROFILE: root }
      })
      const page = await app.firstWindow()
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 720), width)
      await page.evaluate(async (root) => {
        await window.mootool.updateSettings({
          general: { language: 'zh-CN' },
          vault: { quickNotePath: `${root}/notes`, jsonPath: `${root}/json` },
          editor: { quickNoteFontSize: 17 }
        })
      }, root)
      await page.locator('.tool-button').filter({ hasText: '随手记' }).click()
      const editor = page.locator(editorSelector)
      await expect(editor).toContainText('Plain body')
      // Explicit note font-size settings survive the weight change.
      // Smaller CI displays use the responsive overflow toolbar. Open its
      // real menu before changing the font-size control.
      const more = page.locator('.quick-note-more > summary')
      const size = page.getByRole('spinbutton', { name: '字号', exact: true })
      await test.step('Set font size from the responsive toolbar', async () => {
        await expect(size.or(more)).toBeVisible()
        if (await more.isVisible()) {
          await more.click({ timeout: 5000 })
          await expect(page.locator('.quick-note-more')).toHaveAttribute('open', '')
        }
        await expect(size).toBeVisible()
        await size.fill('17', { timeout: 5000 })
        await size.press('Tab', { timeout: 5000 })
        await expect(editor).toHaveCSS('font-size', '17px')
        if (await page.locator('.quick-note-more[open]').count()) await page.keyboard.press('Escape')
      })
      await page.getByRole('tab', { name: '分栏' }).click({ timeout: 5000 })
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate(theme => window.mootool.updateSettings({ appearance: { theme } }), theme)
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await expect(editor).toHaveCSS('font-weight', '400')
        await expect(editor.locator('.cm-line').filter({ hasText: 'Plain body' })).toHaveCSS('font-weight', '400')
        const numbers = page.locator('.quick-note-code-editor .cm-lineNumbers .cm-gutterElement').filter({ hasText: /^\d+$/ })
        await expect.poll(() => numbers.count()).toBeGreaterThan(2)
        for (const number of await numbers.all()) await expect(number).toHaveCSS('font-weight', '400')

        const heading = editor.locator('.cm-line span').filter({ hasText: 'Heading' }).first()
        await expect(heading).toHaveCSS('font-weight', '600')
        await expect(editor.locator('.cm-line span').filter({ hasText: /bold/ }).first()).toHaveCSS('font-weight', '600')
        await expect(editor.locator('.cm-line span').filter({ hasText: /italic/ }).first()).toHaveCSS('font-style', 'italic')
        await expect(page.locator('.quick-note-preview p')).toHaveCSS('font-weight', '400')
        const headingWeight = await page.locator('.quick-note-preview h1').evaluate(element => Number(getComputedStyle(element).fontWeight))
        const strongWeight = await page.locator('.quick-note-preview strong').evaluate(element => Number(getComputedStyle(element).fontWeight))
        expect(headingWeight).toBeGreaterThan(400)
        expect(strongWeight).toBeGreaterThan(400)
        await expect(page.locator('.quick-note-preview em')).toHaveCSS('font-style', 'italic')
      }
      await page.locator('.tool-button').filter({ hasText: 'JSON' }).click()
      await expect(page.locator('.json-editor .cm-content')).toHaveCSS('font-weight', '550')
      await expect(page.locator('.json-editor .cm-lineNumbers .cm-gutterElement').filter({ hasText: /^\d+$/ }).first()).toHaveCSS('font-weight', '550')
    } finally {
      await app?.close()
      await rm(root, { recursive: true, force: true })
    }
  })
}
