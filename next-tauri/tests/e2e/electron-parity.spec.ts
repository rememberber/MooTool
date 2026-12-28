import { mockBatchRename } from './batchRenameFixture'
import { materialPreferences } from './materialPreferences'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import { defaultAppSettings } from '../../src/platform/contracts/settings'

const layouts = [
  { tool: 'config', layout: '.config-layout', panes: 3 },
  { tool: 'crypto', layout: '.crypto-editor-grid', panes: 3 },
  { tool: 'encode', layout: '.encode-layout', panes: 3 },
  { tool: 'http', layout: '.http-editor-grid', panes: 2, stacked: true },
  { tool: 'protobuf', layout: '.protobuf-grid', panes: 2 },
  { tool: 'reformat', layout: '.reformat-editor-grid', panes: 2, tab: 'File' },
  { tool: 'runtime', layout: '.code-runtime-layout', panes: 2 },
  { tool: 'text-diff', layout: '.diff-editor-grid', panes: 2 },
  { tool: 'translation', layout: '.translation-editor-grid', panes: 2 }
] as const

async function movePaneDivider(page: Page, divider: Locator, delta: number): Promise<void> {
  const bounds = await divider.boundingBox()
  expect(bounds).not.toBeNull()
  const x = bounds!.x + bounds!.width / 2
  const y = bounds!.y + 60
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + delta, y, { steps: 4 })
  await page.mouse.up()
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    const key = 'mootool-next-tauri:settings'
    if (!window.localStorage.getItem(key)) window.localStorage.setItem(key, JSON.stringify({ general: { language: 'en-US' } }))
  })
})

test('workspace restores five recent tools and keeps normalized font preferences across reloads', async ({ page }) => {
  const key = 'mootool-next-tauri:settings'
  await page.addInitScript(storageKey => {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    if (saved.layout?.showRecent) return
    localStorage.setItem(storageKey, JSON.stringify({
      general: { language: 'en-US' },
      layout: { showRecent: true },
      tools: { recent: ['home', 'json', 'json', null, 'unknown', 'config', 'http', 'ua', 'regex', 'image'] },
      appearance: { fontSize: 9 },
      editor: { softWrap: false, jsonFontSize: 28, quickNoteFontSize: 10 }
    }))
  }, key)
  await page.goto('/')
  const recent = page.locator('.recent-list .recent-item')
  await expect(recent).toHaveText(['JSON', 'Config Converter', 'HTTP', 'UA Parser', 'Regex'])
  await recent.nth(3).click()
  const expected = ['UA Parser', 'JSON', 'Config Converter', 'HTTP', 'Regex']
  await expect(recent).toHaveText(expected)
  await expect.poll(() => page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)!), key))
    .toMatchObject({
      tools: { recent: ['ua', 'json', 'config', 'http', 'regex'] },
      appearance: { fontSize: 12 },
      editor: { softWrap: false, jsonFontSize: 24, quickNoteFontSize: 11 }
    })
  await page.reload()
  await expect(recent).toHaveText(expected)
  await expect(page.getByRole('textbox', { name: 'User-Agent input' })).toBeVisible()
})

test('main workspace restores the selected tool and remembers returning home', async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'mootool-next-tauri:settings'
    const settings = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (settings.layout?.showRecent) return
    localStorage.setItem(key, JSON.stringify({
      ...settings,
      general: { ...settings.general, language: 'en-US' },
      layout: { ...settings.layout, showRecent: true }
    }))
  })
  await page.goto('/')
  const navigation = page.locator('.tool-nav')
  const home = navigation.getByRole('button', { name: 'MooTool', exact: true })
  const calculator = navigation.getByRole('button', { name: 'Calculator', exact: true })
  const regex = navigation.getByRole('button', { name: 'Regex', exact: true })
  const recent = page.locator('.recent-list .recent-item')
  const history = () => page.evaluate(() => localStorage.getItem('mootool-next-tauri:operation-history:v1'))

  await expect(home).toHaveAttribute('aria-current', 'page')
  await regex.click()
  await calculator.click()
  await expect(calculator).toHaveAttribute('aria-current', 'page')
  await expect(recent).toHaveText(['Calculator', 'Regex'])
  const savedHistory = await history()
  expect(JSON.parse(savedHistory ?? '[]')).toHaveLength(2)

  await page.reload()
  await expect(calculator).toHaveAttribute('aria-current', 'page')
  await expect(recent).toHaveText(['Calculator', 'Regex'])
  expect(await history()).toBe(savedHistory)

  await page.evaluate(() => {
    const key = 'mootool-next-tauri:operation-history:v1'
    const records = JSON.parse(localStorage.getItem(key) ?? '[]')
    localStorage.setItem(key, JSON.stringify([{
      id: 'saved-regex-test',
      toolId: 'regex',
      action: 'Run regex',
      summary: 'Saved regex test',
      status: 'success',
      inputText: 'moo',
      outputText: '',
      metadataJson: JSON.stringify({ pattern: 'moo', engine: 'javascript' }),
      createdAt: Date.now()
    }, ...records]))
  })
  const historyWithRegex = await history()
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Operation history', exact: true }).click()
  const operations = page.getByRole('dialog', { name: 'Operation history', exact: true })
  await operations.locator('article').filter({ hasText: 'Saved regex test' })
    .getByRole('button', { name: 'Restore in tool' }).click()
  await expect(regex).toHaveAttribute('aria-current', 'page')
  await page.reload()
  await expect(regex).toHaveAttribute('aria-current', 'page')
  await expect(recent).toHaveText(['Calculator', 'Regex'])
  expect(await history()).toBe(historyWithRegex)

  await home.click()
  await page.reload()
  await expect(home).toHaveAttribute('aria-current', 'page')
  await expect(recent).toHaveText(['Calculator', 'Regex'])
  expect(await history()).toBe(historyWithRegex)

  await page.evaluate(() => localStorage.setItem('mootool-next-tauri:active-workspace-tool', 'editor-lab'))
  await page.reload()
  await expect(home).toHaveAttribute('aria-current', 'page')
})

test('a late settings read cannot undo a newer change from a second window', async ({ page }) => {
  await page.route('**/src/platform/api/settingsApi.ts', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const initial = settingsApi.get();
      const subscribe = settingsApi.subscribe;
      settingsApi.subscribe = async listener => {
        const dispose = await subscribe(listener);
        document.documentElement.dataset.settingsSubscription = 'ready';
        return dispose;
      };
      const resume = new Promise(resolve => window.addEventListener('resume-settings', resolve, { once: true }));
      settingsApi.get = async () => {
        await resume;
        setTimeout(() => document.documentElement.dataset.settingsRead = 'done', 0);
        return initial;
      };` })
  })
  await page.goto('/')
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-settings-subscription', 'ready')
  await page.evaluate(settings => {
    window.dispatchEvent(new CustomEvent('mootool://settings-changed', {
      detail: { ...settings, revision: 2, general: { ...settings.general, language: 'ja-JP' } }
    }))
  }, defaultAppSettings())
  await expect(root).toHaveAttribute('lang', 'ja-JP')
  await page.evaluate(() => window.dispatchEvent(new Event('resume-settings')))
  await expect(root).toHaveAttribute('data-settings-read', 'done')
  await expect(root).toHaveAttribute('lang', 'ja-JP')
})

test('main workspace keeps explicit navigation when a saved tool finishes loading late', async ({ page }) => {
  await page.route('**/src/platform/api/desktopApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const loaded = new Promise(resolve => window.addEventListener('load-saved-workspace', resolve, { once: true }));
      desktopApi.getActiveWorkspaceTool = async () => {
        await loaded;
        document.documentElement.dataset.savedWorkspaceLoaded = 'true';
        return 'regex';
      };
    ` })
  })
  await page.goto('/')
  const navigation = page.locator('.tool-nav')
  const calculator = navigation.getByRole('button', { name: 'Calculator', exact: true })
  await calculator.click()
  await page.evaluate(() => window.dispatchEvent(new Event('load-saved-workspace')))
  await expect(page.locator('html')).toHaveAttribute('data-saved-workspace-loaded', 'true')
  await expect(calculator).toHaveAttribute('aria-current', 'page')
})

test('pane controls track available width inside a wider window without losing the saved split', async ({ page }) => {
  await page.goto('/?surface=qrcode')
  const layout = page.locator('.qrcode-generate-layout')
  const divider = layout.getByRole('separator')
  await expect(divider).toBeVisible()
  await divider.press('ArrowRight')
  const left = layout.locator(':scope > :first-child')
  const initial = (await left.boundingBox())!.width
  await layout.evaluate(node => { node.style.width = '719px' })
  await expect(divider).toHaveCount(0)
  await layout.evaluate(node => { node.style.width = '720px' })
  await expect(divider).toHaveCount(1)
  await layout.evaluate(node => { node.style.removeProperty('width') })
  await expect.poll(async () => (await left.boundingBox())!.width).toBeCloseTo(initial, 0)
})

test('three-pane dividers move only adjacent panels, persist ratios and reset on double-click', async ({ page }) => {
  await page.goto('/?surface=config')
  const layout = page.locator('.config-layout')
  const dividers = layout.getByRole('separator')
  await expect(dividers).toHaveCount(2)
  const widths = () => layout.locator(':scope > :not([role="separator"])').evaluateAll(elements =>
    elements.map(el => Math.round(el.getBoundingClientRect().width)))
  const [left, center, right] = await widths()
  const saved = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).layout?.paneSizes?.['config-convert'])
  await dividers.first().click()
  expect(await saved()).toBeUndefined()
  await movePaneDivider(page, dividers.first(), -80)
  await expect.poll(widths).toEqual([left - 80, center + 80, right])
  await dividers.last().press('ArrowRight')
  await expect.poll(widths).toEqual([left - 80, center + 96, right - 16])
  await expect.poll(saved).toHaveLength(3)
  await page.reload()
  await expect.poll(widths).toEqual([left - 80, center + 96, right - 16])
  await movePaneDivider(page, dividers.first(), 420)
  const limited = await widths()
  expect(limited[1]).toBe(110)
  expect(limited[2]).toBe(right - 16)
  await dividers.last().dblclick()
  await expect.poll(widths).toEqual([left, center, right])
})

test('two-pane dividers use the imported ratio, handle cancelled drags and release space at the minimum', async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'mootool-next-tauri:settings'
    localStorage.setItem(key, JSON.stringify({
      general: { language: 'en-US' },
      layout: { paneSizes: { 'qrcode-generate': [1, 9] } }
    }))
  })
  await page.goto('/?surface=qrcode')
  const layout = page.locator('.qrcode-generate-layout')
  const divider = layout.getByRole('separator')
  await expect(divider).toBeVisible()
  const left = layout.locator(':scope > :first-child')
  const right = layout.locator(':scope > :nth-child(2)')
  const width = async () => Math.round((await left.boundingBox())!.width)
  await expect.poll(width).toBe(300)
  const box = (await layout.boundingBox())!
  const other = (await right.boundingBox())!
  expect(other.x + other.width).toBeCloseTo(box.x + box.width, 0)
  await divider.press('ArrowRight')
  await expect.poll(width).toBe(316)
  const before = (await divider.boundingBox())!
  await page.mouse.move(before.x + 5, before.y + 32)
  await page.mouse.down()
  await page.mouse.move(before.x + 65, before.y + 32)
  await expect.poll(width).toBe(376)
  await divider.evaluate(el => el.releasePointerCapture(1))
  await page.mouse.up()
  await expect.poll(width).toBe(316)
  await expect(layout).not.toHaveClass(/dragging/)
  await page.getByRole('tab', { name: 'Recognize', exact: true }).click()
  const recognition = page.locator('.qrcode-recognize-layout > :first-child')
  await expect.poll(async () => Math.round((await recognition.boundingBox())!.width)).toBe(Math.round(box.width / 2))
  await page.getByRole('tab', { name: 'Generate', exact: true }).click()
  await expect.poll(width).toBe(316)
  await divider.dblclick()
  await expect.poll(width).toBe(Math.round(box.width / 2))
})

test('YAML validation moves below the editor at 1320px and retains input and diagnostics', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?surface=config')
  await page.getByRole('tab', { name: 'YAML / Properties' }).press('End')
  await expect(page.getByRole('tab', { name: 'YAML validation' })).toBeFocused()
  const yaml = page.getByRole('textbox', { name: 'YAML editor' })
  const result = page.locator('.config-validation-output')
  await yaml.fill('root: [')
  await page.getByRole('button', { name: 'Validate', exact: true }).click()
  await expect(result).toHaveAttribute('data-valid', 'false')
  const layout = () => page.locator('.config-layout--validation').evaluate(node => {
    const [editor, commands, output] = Array.from(node.children, el => el.getBoundingClientRect())
    if (output.left >= editor.right) return 'right'
    if (output.top >= editor.bottom && output.width > editor.width) return 'below'
    if (commands.top >= editor.bottom && output.top >= commands.bottom) return 'stacked'
    return 'overlap'
  })
  await expect.poll(layout).toBe('right')
  for (const [width, position] of [[1320, 'below'], [720, 'stacked'], [1321, 'right']] as const) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(layout).toBe(position)
    await expect(yaml).toHaveText('root: [')
    await expect(result).toHaveAttribute('data-valid', 'false')
  }
})

test('conversion errors and success keep editors in place while empty conversions skip tool history', async ({ page }) => {
  await page.goto('/?surface=encode')
  const tabs = page.getByRole('tablist')
  const editors = page.locator('.encode-layout .cm-editor')
  await tabs.getByRole('tab', { name: 'Native / Unicode' }).press('ArrowLeft')
  const ascii = tabs.getByRole('tab', { name: 'Native / ASCII' })
  await expect(ascii).toBeFocused()
  await ascii.press('ArrowLeft')
  await expect(tabs.getByRole('tab', { name: 'Native / Hex' })).toHaveAttribute('aria-selected', 'true')
  await editors.last().getByRole('textbox').fill('f')
  const bounds = await editors.first().boundingBox()
  await page.getByRole('button', { name: 'To text', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Invalid hexadecimal input')
  await expect(editors.first().getByRole('textbox')).toHaveText('MooTool')
  expect(await editors.first().boundingBox()).toEqual(bounds)
  await page.getByRole('button', { name: 'Clear current conversion' }).click()
  await page.getByRole('button', { name: 'To hex', exact: true }).click()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1') ?? '[]'))).toEqual([])
  await editors.first().getByRole('textbox').fill('A')
  await page.getByRole('button', { name: 'To hex', exact: true }).click()
  await expect(editors.last().getByRole('textbox')).toHaveText('41')
  expect(await editors.first().boundingBox()).toEqual(bounds)
  await page.setViewportSize({ width: 600, height: 760 })
  await expect.poll(async () => (await editors.last().boundingBox())!.y).toBeGreaterThan(bounds!.y + 100)
  await expect(editors.first().getByRole('textbox')).toHaveText('A')
  await expect(editors.last().getByRole('textbox')).toHaveText('41')
})

test('configuration conversion restores both panes and switches back from validation', async ({ page }) => {
  await page.goto('/?surface=config')
  const properties = page.getByRole('textbox', { name: 'Properties editor' })
  const yaml = page.getByRole('textbox', { name: 'YAML editor' })
  const textInset = (editor: Locator) => editor.evaluate(node =>
    node.getBoundingClientRect().left - node.closest('.cm-editor')!.getBoundingClientRect().left)
  await expect.poll(async () => (await textInset(yaml)) - (await textInset(properties))).toBe(0)
  const conversionTab = page.getByRole('tab', { name: 'YAML / Properties', exact: true })
  const validationTab = page.getByRole('tab', { name: 'YAML validation', exact: true })
  await yaml.fill('server:\n  port: 9000')
  await page.getByRole('button', { name: 'To Properties', exact: true }).click()
  await expect(properties).toHaveText('server.port=9000')
  await validationTab.click()
  await yaml.fill('check: keep-this')

  await page.evaluate(() => {
    const records = JSON.parse(localStorage.getItem('mootool-next-tauri:operation-history:v1') ?? '[]')
    const entry = records.find((item: { metadataJson: string }) => JSON.parse(item.metadataJson).direction === 'toProperties')
    window.dispatchEvent(new CustomEvent('mootool-operation-restore', { detail: entry }))
  })
  await expect(conversionTab).toHaveAttribute('aria-selected', 'true')
  await expect(properties).toHaveText('server.port=9000')
  await expect(yaml.locator('.cm-line')).toHaveText(['server:', 'port: 9000'])

  await yaml.fill('different: 42')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await history.getByRole('button', { name: /^To Properties/ }).click()
  await expect(yaml.locator('.cm-line')).toHaveText(['server:', 'port: 9000'])

  await validationTab.click()
  await expect(yaml).toHaveText('check: keep-this')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mootool-operation-restore', {
    detail: {
      id: 'legacy-config', toolId: 'config', status: 'success',
      metadataJson: JSON.stringify({ target: 'properties' }),
      inputText: JSON.stringify({ yaml: '{}', properties: 'old=unused' }), outputText: ''
    }
  })))
  await expect(conversionTab).toHaveAttribute('aria-selected', 'true')
  await expect(yaml).toHaveText('{}')
  await expect(properties).toHaveText('')
})

test('YAML validation clears stale diagnostics and both histories restore the formatted document', async ({ page }) => {
  await page.goto('/?surface=config')
  await page.getByRole('tab', { name: 'YAML validation', exact: true }).click()
  const yaml = page.getByRole('textbox', { name: 'YAML editor' })
  const result = page.locator('.config-validation-output')
  await yaml.fill('root: [')
  await page.getByRole('button', { name: 'Validate', exact: true }).click()
  await expect(result).toHaveAttribute('data-valid', 'false')
  await expect(result).toContainText('Invalid YAML:')
  await yaml.fill('root: {name: MooTool, enabled: true}')
  await expect(result).not.toHaveAttribute('data-valid')
  await expect(result).toHaveText('Validate or format YAML to see the result')
  await page.getByRole('button', { name: 'Format', exact: true }).click()
  const formatted = ['root: { name: MooTool, enabled: true }', '']
  await expect(yaml.locator('.cm-line')).toHaveText(formatted)
  await expect(result).toHaveAttribute('data-valid', 'true')

  await page.getByRole('button', { name: 'Switch to stacked layout' }).click()
  await expect(page.locator('.config-layout--validation')).toHaveAttribute('data-pane-layout', 'stacked')
  await expect(yaml.locator('.cm-line')).toHaveText(formatted)
  await yaml.fill('discard-this: true')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await history.getByRole('button', { name: /^Validate/ }).click()
  await expect(result).toHaveAttribute('data-valid', 'false')
  await expect(yaml).toHaveText('root: [')

  await page.getByRole('button', { name: 'History', exact: true }).click()
  await history.getByRole('button', { name: /^Format/ }).click()
  await expect(yaml.locator('.cm-line')).toHaveText(formatted)
  await expect(result).toHaveText('YAML is valid')

  await page.getByRole('tab', { name: 'YAML / Properties', exact: true }).click()
  await page.evaluate(() => {
    const records = JSON.parse(localStorage.getItem('mootool-next-tauri:operation-history:v1') ?? '[]')
    const item = records.find((entry: { metadataJson: string }) => JSON.parse(entry.metadataJson).direction === 'format')
    window.dispatchEvent(new CustomEvent('mootool-operation-restore', { detail: item }))
  })
  await expect(yaml.locator('.cm-line')).toHaveText(formatted)
  await expect(result).toHaveText('YAML is valid')
})

test('imported Java history restores YAML actions, Cron language and the Java regex editor', async ({ page }) => {
  await page.addInitScript(() => {
    const records = [
      { funcType: 'ymlProperties', summary: 'Legacy Properties to YAML', inputText: 'enabled=true', outputText: 'enabled: true', extraData: 'Prop2Yml' },
      { funcType: 'ymlProperties', summary: 'Legacy YAML to Properties', inputText: 'name: MooTool', outputText: 'name=MooTool', extraData: 'Yml2Prop' },
      { funcType: 'ymlProperties', summary: 'Legacy validation', inputText: 'bad: [', outputText: 'Invalid YAML', extraData: 'YamlValidate' },
      { funcType: 'ymlProperties', summary: 'Legacy format', inputText: 'good: [one,two]', outputText: 'good: [one, two]', extraData: 'YamlFormat' },
      { funcType: 'cron', summary: 'Legacy schedule', inputText: '0 15 12 ? * MON-FRI', outputText: '', extraData: '日文' },
      { funcType: 'regex', summary: 'Legacy expression', inputText: '[A-Z]+', outputText: 'OLD text', extraData: 'Matched 1' }
    ]
    localStorage.setItem('mootool.func-history.v1', JSON.stringify(
      records.map((record, index) => ({ ...record, id: index + 1, createTime: '2025-01-02 11:12:13' }))
    ))
  })
  const restore = async (name: RegExp) => {
    await page.getByRole('button', { name: 'History', exact: true }).click()
    await page.getByRole('dialog', { name: 'History', exact: true }).getByRole('button', { name }).click()
  }

  await page.goto('/?surface=config')
  const yaml = page.getByRole('textbox', { name: 'YAML editor' })
  const properties = page.getByRole('textbox', { name: 'Properties editor' })
  await restore(/^Legacy Properties to YAML/)
  await expect(yaml).toHaveText('enabled: true')
  await expect(properties).toHaveText('enabled=true')
  await restore(/^Legacy YAML to Properties/)
  await expect(yaml).toHaveText('name: MooTool')
  await expect(properties).toHaveText('name=MooTool')
  await restore(/^Legacy validation/)
  await expect(page.getByRole('tab', { name: 'YAML validation', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(yaml).toHaveText('bad: [')
  await expect(page.locator('.config-validation-output')).toHaveAttribute('data-valid', 'false')
  await restore(/^Legacy format/)
  await expect(yaml).toHaveText('good: [one, two]')

  await page.goto('/?surface=cron')
  await restore(/^Legacy schedule/)
  await expect(page.getByRole('textbox', { name: 'Cron expression' })).toHaveValue('0 15 12 ? * MON-FRI')
  await expect(page.getByRole('combobox', { name: 'Description language' })).toHaveValue('ja-JP')

  await page.goto('/?surface=regex')
  const engine = page.getByRole('combobox', { name: 'Regex engine' })
  await engine.selectOption('javascript')
  await restore(/^Legacy expression/)
  await expect(engine).toHaveValue('java')
  await expect(page.getByRole('textbox', { name: 'Regular expression' })).toHaveValue('[A-Z]+')
  await expect(page.getByRole('textbox', { name: 'Regex test text' })).toHaveText('OLD text')
})

test('Host distinguishes a blank draft from New and names a draft only on save', async ({ page }) => {
  await page.goto('/?surface=host')
  const editor = page.getByRole('textbox', { name: 'Host profile', exact: true })
  const name = page.getByRole('textbox', { name: 'Profile name', exact: true })
  const toolbar = page.locator('.host-editor-toolbar')
  const save = toolbar.getByRole('button', { name: 'Save', exact: true })
  const apply = toolbar.getByRole('button', { name: 'Switch Host' })
  const list = page.locator('.host-profile-list')
  await expect(list).toHaveText('No Host profiles')
  await expect(name).toHaveValue('')
  await expect(editor.locator('.cm-placeholder')).toHaveText('Enter hosts file content')
  await expect(save).toBeDisabled()
  await expect(apply).toBeDisabled()
  await editor.fill('# Draft')
  await expect(apply).toBeEnabled()
  await save.click()
  const dialog = page.getByRole('dialog', { name: 'Host profile name' })
  const field = dialog.getByRole('textbox')
  await expect(field).toHaveValue('Untitled Host')
  await field.fill('   ')
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(editor).toHaveText('# Draft')
  await expect(name).toHaveValue('')
  await save.click()
  await field.fill('  Local  ')
  await field.press('Enter')
  await expect(name).toHaveValue('Local')
  await expect(list.getByRole('button', { name: /^Local/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(save).toBeDisabled()
  await page.reload()
  await expect(editor).toHaveText('# Draft')
  await page.locator('.host-profiles').getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(name).toHaveValue('')
  await expect(save).toBeDisabled()
  await expect(apply).toBeDisabled()
  await page.getByRole('button', { name: 'New profile' }).click()
  await expect(name).toHaveValue('Untitled Host')
  await expect(editor.locator('.cm-line')).toHaveText(['# MooTool hosts profile', '127.0.0.1 localhost', '::1 localhost', ''])
  await expect(save).toBeEnabled()
})

test('Host autosaves without resizing the editor and retries failed writes only after user action', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:host-profiles:v2', JSON.stringify([
      { id: 1, name: 'Local', content: '# Initial', createTime: '', modifiedTime: '' }
    ]))
  })
  await page.route('**/src/platform/api/localDataApi.ts', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const write = localDataApi.saveHostProfile;
      let attempts = 0;
      localDataApi.saveHostProfile = async input => {
        document.documentElement.dataset.hostWrites = String(++attempts);
        if (attempts === 1) throw new Error('Profile storage unavailable');
        return write(input);
      };
    ` })
  })
  await page.goto('/?surface=host')
  const editor = page.getByRole('textbox', { name: 'Host profile', exact: true })
  await expect(editor).toHaveText('# Initial')
  const bounds = await editor.boundingBox()
  await editor.fill('# Retry')
  await expect(page.getByRole('alert')).toContainText('Profile storage unavailable')
  await page.clock.fastForward(1000)
  await expect(page.locator('html')).toHaveAttribute('data-host-writes', '1')
  await expect(editor).toHaveText('# Retry')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-host-writes', '2')
  await page.clock.fastForward(4000)
  await editor.fill('# Autosaved')
  await expect(page.locator('html')).toHaveAttribute('data-host-writes', '3')
  await expect(page.locator('.toast')).toHaveCount(0)
  expect(await editor.boundingBox()).toEqual(bounds)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:host-profiles:v2')!)[0].content)).toBe('# Autosaved')
})

test('Host keeps the original profile name on switch and retains the editor across narrow layouts', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:host-profiles:v2', JSON.stringify(['Alpha', 'Beta'].map((name, index) => ({
      id: index + 1, name, content: '# ' + name, createTime: '', modifiedTime: ''
    }))))
  })
  await page.goto('/?surface=host')
  const editor = page.getByRole('textbox', { name: 'Host profile', exact: true })
  const name = page.locator('.host-name')
  const list = page.locator('.host-profile-list')
  await list.getByRole('button', { name: /^Alpha/ }).click()
  await name.fill('')
  await editor.fill('# Changed')
  await list.getByRole('button', { name: /^Beta/ }).click()
  await expect(editor).toHaveText('# Beta')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:host-profiles:v2')!)[0].content)).toBe('# Changed')
  await list.getByRole('button', { name: /^Alpha/ }).click()
  await expect(name).toHaveValue('Alpha')
  await expect(editor).toHaveText('# Changed')
  await editor.evaluate(element => element.setAttribute('data-existing-editor', ''))
  const separator = page.locator('.host-layout > [role="separator"]')
  for (const width of [720, 500, 1080]) {
    await page.setViewportSize({ width, height: 760 })
    await expect(separator).toHaveCount(width < 530 ? 0 : 1)
    await expect(editor).toHaveAttribute('data-existing-editor', '')
    await expect(editor).toHaveText('# Changed')
  }
})

for (const tool of ['host', 'quick-note'] as const) {
  test(tool + ' finds and replaces CRLF content in editor coordinates, preserves line endings and supports undo', async ({ page }) => {
    const storage = tool === 'host' ? 'mootool-next-tauri:host-profiles:v2' : 'mootool-next-tauri:quick-notes:v1'
    const original = 'line one\r\nline two\r\n猫\r\n猫'
    await page.addInitScript(({ storage, tool, content }) => {
      localStorage.setItem(storage, JSON.stringify([tool === 'host'
        ? { id: 1, name: 'Local', content, createTime: '', modifiedTime: '' }
        : { id: 'Test.md', relativePath: 'Test.md', title: 'Test', content, syntax: 'text/markdown', createdAt: 1, updatedAt: 1 }]))
    }, { storage, tool, content: original })
    const saved = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!)[0].content, storage)
    await page.goto('/?surface=' + tool)
    const editor = page.locator(tool === 'host' ? '.host-code-editor .cm-content' : '.quick-note-content .cm-content')
    await expect(editor.locator('.cm-line')).toHaveText(['line one', 'line two', '猫', '猫'])
    await editor.press('ControlOrMeta+End')
    await editor.press('Shift+ArrowLeft')
    await editor.press('ControlOrMeta+f')
    const find = page.getByRole('textbox', { name: 'Find', exact: true })
    await expect(find).toHaveValue('猫')
    await find.press('Enter')
    const replace = page.getByRole('textbox', { name: 'Replace with' })
    await replace.fill('dog')
    await replace.press('Enter')
    await expect(editor.locator('.cm-line')).toHaveText(['line one', 'line two', 'dog', '猫'])
    await expect(replace).toBeFocused()
    await expect.poll(saved).toBe('line one\r\nline two\r\ndog\r\n猫')
    await editor.focus()
    await editor.press('Escape')
    await expect(find).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('猫')
    await editor.press('ControlOrMeta+z')
    await expect.poll(saved).toBe(original)
  })
}

test('Quick Note keeps selection offsets after unescaping CRLF in quick replace', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'Example.md', relativePath: 'Example.md', title: 'Example', content: 'one\\r\\ntwo',
      syntax: 'text/markdown', createdAt: 1, updatedAt: 1
    }]))
  })
  await page.goto('/?surface=quick-note')
  const editor = page.locator('.quick-note-content .cm-content')
  await expect(editor).toHaveText('one\\r\\ntwo')
  await page.getByRole('button', { name: 'Quick replace', exact: true }).click()
  await page.getByRole('button', { name: 'Unescape text', exact: true }).click()
  await expect(editor.locator('.cm-line')).toHaveText(['one', 'two'])
  await editor.press('ControlOrMeta+End')
  await editor.press('Shift+Home')
  await editor.press('ControlOrMeta+f')
  await expect(page.getByRole('textbox', { name: 'Find', exact: true })).toHaveValue('two')
  await editor.press('Escape')
  await editor.press('ControlOrMeta+z')
  await expect(editor).toHaveText('one\\r\\ntwo')
})

test('Quick Note inserts Markdown at a CRLF selection and transforms the whole note with only a caret', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'Example.md', relativePath: 'Example.md', title: 'Example', content: 'first\r\nsecond',
      syntax: 'text/markdown', createdAt: 1, updatedAt: 1
    }]))
  })
  await page.goto('/?surface=quick-note')
  const editor = page.locator('.quick-note-content .cm-content')
  const more = page.getByRole('button', { name: 'More actions', exact: true })
  const actions = page.getByRole('dialog', { name: 'More actions' })
  await expect(editor.locator('.cm-line')).toHaveText(['first', 'second'])
  await editor.press('ControlOrMeta+End')
  await editor.press('Shift+Home')
  await more.click()
  await actions.getByRole('button', { name: 'Bold', exact: true }).click()
  await expect(editor.locator('.cm-line')).toHaveText(['first', '**second**'])
  await editor.focus()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('second')
  await editor.press('ControlOrMeta+z')
  await expect(editor.locator('.cm-line')).toHaveText(['first', 'second'])
  await editor.press('ControlOrMeta+End')
  await more.click()
  await actions.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(editor.locator('.cm-line')).toHaveText(['FIRST', 'SECOND'])
  await editor.press('ControlOrMeta+z')
  await expect(editor.locator('.cm-line')).toHaveText(['first', 'second'])
})

test('Host keeps the profile editor open while viewing system hosts and highlights replacements in place', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?surface=host')
  const sidebar = page.locator('.host-profiles')
  await expect(sidebar.getByRole('button', { name: 'Import', exact: true })).toBeVisible()
  const editor = page.getByRole('textbox', { name: 'Host profile', exact: true })
  await editor.fill('sample.test')
  await editor.press('ControlOrMeta+a')
  await editor.press('ControlOrMeta+f')
  const find = page.getByRole('textbox', { name: 'Find', exact: true })
  await expect(find).toBeFocused()
  await expect(find).toHaveValue('sample.test')
  await find.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  await expect(find).toBeFocused()
  await find.press('Shift+Enter')
  await expect(find).toBeFocused()
  await expect(page.locator('.toast--info')).toContainText('Reached the first match')
  await page.keyboard.press('Escape')
  await expect(find).toHaveCount(0)
  await expect(editor).toBeFocused()

  await editor.fill('127.0.0.1 sample.test\n::1 sample.test')
  await page.getByRole('button', { name: 'Find and replace', exact: true }).click()
  await expect(page.locator('.host-code-editor .cm-searchMatch')).toHaveCount(2)
  await page.getByRole('textbox', { name: 'Replace with', exact: true }).fill('renamed.test')
  await page.getByRole('button', { name: 'Replace all', exact: true }).click()
  await expect(editor.locator('.cm-line')).toHaveText(['127.0.0.1 renamed.test', '::1 renamed.test'])
  await page.keyboard.press('Escape')

  await editor.evaluate((element) => element.setAttribute('data-original-editor', ''))
  const opener = page.getByRole('button', { name: 'Current system hosts', exact: true })
  await opener.click()
  const system = page.getByRole('dialog', { name: 'System hosts', exact: true })
  const systemContent = system.getByRole('textbox', { name: 'System hosts', exact: true })
  await expect(systemContent).toHaveAttribute('readonly', '')
  await expect(systemContent).toHaveValue(/127\.0\.0\.1 localhost/)
  await system.getByRole('button', { name: 'Refresh', exact: true }).click()
  await system.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('127.0.0.1 localhost')
  await page.keyboard.press('Escape')
  await expect(system).toHaveCount(0)
  await expect(opener).toBeFocused()
  await expect(editor).toHaveAttribute('data-original-editor', '')
  await expect(editor).toContainText('renamed.test')

  await page.getByRole('button', { name: 'Resolve hostname', exact: true }).click()
  const dns = page.getByRole('dialog', { name: 'Resolve hostname', exact: true })
  await dns.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(dns.getByText('127.0.0.1', { exact: true })).toBeVisible()
})

test('Host renames the right-clicked profile and lets the user correct a duplicate name', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:host-profiles:v2', JSON.stringify(['Alpha', 'Beta'].map((name, index) => ({
      id: index + 1, name, content: '# ' + name, createTime: '', modifiedTime: ''
    }))))
  })
  await page.goto('/?surface=host')
  const list = page.locator('.host-profile-list')
  const editor = page.getByRole('textbox', { name: 'Host profile', exact: true })
  await expect(editor).toHaveText('# Beta')
  await list.getByRole('button', { name: /^Alpha/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const dialog = page.getByRole('dialog', { name: 'Rename' })
  const field = dialog.getByRole('textbox')
  await expect(field).toHaveValue('Alpha')
  await field.fill('Beta')
  await field.press('Enter')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await field.fill('Gamma')
  await field.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(list.getByRole('button', { name: /^Gamma/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(editor).toHaveText('# Alpha')
  await expect(list.getByRole('button')).toHaveCount(2)
  await list.getByRole('button', { name: /^Beta/ }).click()
  await expect(editor).toHaveText('# Beta')
})

test('Host starts a separate undo history when opening another profile', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:host-profiles:v2', JSON.stringify(['Alpha', 'Beta'].map((name, index) => ({
      id: index + 1, name, content: '# Profile ' + name, createTime: '', modifiedTime: ''
    }))))
  })
  await page.goto('/?surface=host')
  const editor = page.getByRole('textbox', { name: 'Host profile', exact: true })
  const list = page.locator('.host-profile-list')
  await list.getByRole('button', { name: /^Alpha/ }).click()
  await expect(editor).toHaveText('# Profile Alpha')
  await list.getByRole('button', { name: /^Beta/ }).click()
  await expect(editor).toHaveText('# Profile Beta')
  await editor.press('ControlOrMeta+z')
  await expect(editor).toHaveText('# Profile Beta')
})

test('Host ignores outdated search responses and preserves typing during initial profile loading', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:host-profiles:v2', JSON.stringify(['Alpha', 'Beta'].map((name, index) => ({
      id: index + 1, name, content: '# Profile ' + name, createTime: '2025-06-15 16:30:00', modifiedTime: '2025-06-15 16:30:00'
    }))))
  })
  await page.route('**/src/platform/api/localDataApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const list = localDataApi.listHostProfiles;
      localDataApi.listHostProfiles = async (keyword, includeContent) => {
        const result = await list(keyword, includeContent);
        if (!keyword || keyword === 'Alpha') {
          const key = keyword || 'initial';
          document.documentElement.dataset.hostSearchPending = key;
          await new Promise(resolve => window.addEventListener('resume-host-search-' + key, resolve, { once: true }));
          document.documentElement.dataset.hostSearchReleased = key;
        }
        return result;
      };
    ` })
  })
  await page.goto('/?surface=host')
  await expect(page.locator('html')).toHaveAttribute('data-host-search-pending', 'initial')
  const editor = page.getByRole('textbox', { name: 'Host profile', exact: true })
  await editor.fill('# Unsaved draft')
  await page.evaluate(() => window.dispatchEvent(new Event('resume-host-search-initial')))
  const list = page.locator('.host-profile-list')
  await expect(list.getByRole('button')).toHaveCount(2)
  await expect(editor).toHaveText('# Unsaved draft')

  const search = page.getByRole('textbox', { name: 'Search profiles' })
  await search.fill('Alpha')
  await expect(page.locator('html')).toHaveAttribute('data-host-search-pending', 'Alpha')
  await search.fill('Beta')
  await expect(list.getByRole('button')).toHaveCount(1)
  await expect(list.getByRole('button', { name: /^Beta/ })).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('resume-host-search-Alpha')))
  await expect(page.locator('html')).toHaveAttribute('data-host-search-released', 'Alpha')
  await expect(list.getByRole('button', { name: /^Alpha/ })).toHaveCount(0)
  await expect(editor).toHaveText('# Unsaved draft')
})

test('crypto keyboard tabs retain drafts and only generation saves the random length', async ({ page }) => {
  await page.goto('/?surface=crypto')
  const symmetric = page.getByRole('tab', { name: 'Symmetric', exact: true })
  const random = page.getByRole('tab', { name: 'Random', exact: true })
  const plain = page.getByRole('textbox', { name: 'Plain text' })
  await plain.fill('Draft text')
  await symmetric.press('End')
  await expect(random).toBeFocused()
  await expect(page.getByRole('button', { name: 'Switch to stacked layout' })).toHaveCount(0)
  const length = page.getByRole('spinbutton', { name: 'Length' })
  const savedLength = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('mootool-next-tauri:settings') ?? '{}').tools?.randomStringLength)
  const initial = await savedLength()
  await length.fill('37')
  await random.press('Home')
  await expect(symmetric).toBeFocused()
  await expect(plain).toHaveText('Draft text')
  expect(await savedLength()).toBe(initial)
  await symmetric.press('ArrowLeft')
  await expect(length).toHaveValue('37')
  const digits = page.locator('.random-row').filter({ hasText: 'Random digits' })
  await digits.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect(digits.locator('output')).toHaveText(/^\d{37}$/)
  await expect.poll(savedLength).toBe(37)
  await page.reload()
  await random.click()
  await expect(length).toHaveValue('37')
})

test('crypto reflows both asymmetric editor pairs without losing text or moving controls on failure', async ({ page }) => {
  await page.goto('/?surface=crypto')
  await page.getByRole('tab', { name: 'Asymmetric', exact: true }).click()
  const keys = page.locator('.crypto-key-pair')
  const data = page.locator('.crypto-data-grid')
  const plain = page.getByRole('textbox', { name: 'Plain text' })
  const commands = page.locator('.crypto-action-row')
  await plain.fill('Unsaved message')
  await expect(keys.getByRole('separator')).toHaveCount(1)
  expect((await keys.boundingBox())!.height).toBeGreaterThan((await data.boundingBox())!.height)
  const before = await commands.boundingBox()
  await page.getByRole('button', { name: 'Public-key encrypt', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(await commands.boundingBox()).toEqual(before)
  await page.getByRole('button', { name: 'Switch to stacked layout' }).click()
  for (const grid of [keys, data]) {
    await expect(grid).toHaveAttribute('data-pane-layout', 'stacked')
    await expect(grid.getByRole('separator')).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Switch to side-by-side layout' }).click()
  await page.setViewportSize({ width: 640, height: 810 })
  for (const grid of [keys, data]) {
    const bounds = await grid.locator('.cm-editor').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()))
    expect(bounds[1].top).toBeGreaterThan(bounds[0].bottom)
  }
  await expect(plain).toHaveText('Unsaved message')
})

test('crypto keeps paired editors independent without persisting sensitive content', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?surface=crypto')
  const plain = page.getByRole('textbox', { name: 'Plain text' })
  const cipher = page.getByRole('textbox', { name: 'Cipher text', exact: true })
  const tabs = page.getByRole('tablist')
  await expect(plain).toHaveText('MooTool')
  await plain.fill('local sample')
  await page.getByRole('button', { name: 'Encrypt', exact: true }).click()
  await expect(cipher).toHaveText(/^[0-9a-f]{32}$/)
  const encrypted = (await cipher.textContent())!
  await plain.fill('')
  await page.getByRole('button', { name: 'Decrypt', exact: true }).click()
  await expect(plain).toHaveText('local sample')
  await expect(cipher).toHaveText(encrypted)
  await page.getByRole('button', { name: 'Copy Plain text' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('local sample')

  await tabs.getByRole('tab', { name: 'Base64 / Base32' }).click()
  await expect(plain).toHaveText('MooTool')
  const encoding = page.getByRole('combobox', { name: 'Algorithm' })
  await encoding.selectOption('Base32')
  const encoded = page.getByRole('textbox', { name: 'Base32', exact: true })
  await plain.fill('hello')
  await page.getByRole('button', { name: 'Encode', exact: true }).click()
  await expect(encoded).toHaveText('NBSWY3DP')
  await plain.fill('')
  await page.getByRole('button', { name: 'Decode', exact: true }).click()
  await expect(plain).toHaveText('hello')
  await expect(encoded).toHaveText('NBSWY3DP')

  await tabs.getByRole('tab', { name: 'Symmetric', exact: true }).click()
  await expect(cipher).toHaveText(encrypted)
  await expect(plain).toHaveText('local sample')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await expect(history).toContainText('No history yet')
  expect(await page.evaluate(() => localStorage.getItem('mootool.func-history.v1') ?? '')).not.toContain('local sample')
  expect(await page.evaluate(() => localStorage.getItem('mootool-next-tauri:operation-history:v1') ?? '')).not.toContain('local sample')

})

test('crypto asymmetric uses the right editor for decryption and signatures without changing the other panes', async ({ page }) => {
  await page.goto('/?surface=crypto')
  await page.getByRole('tab', { name: 'Asymmetric', exact: true }).click()
  await page.getByRole('combobox', { name: 'Algorithm' }).selectOption('SM2')
  await page.getByRole('button', { name: 'Generate key pair', exact: true }).click()
  const publicKey = page.getByRole('textbox', { name: 'Public key', exact: true })
  const privateKey = page.getByRole('textbox', { name: 'Private key', exact: true })
  await expect(publicKey).toHaveText(/^[A-Za-z0-9+/=]+$/)
  const keys = [await publicKey.textContent(), await privateKey.textContent()]
  const plain = page.getByRole('textbox', { name: 'Plain text' })
  const cipher = page.getByRole('textbox', { name: 'Cipher text / signature' })
  await plain.fill('message to sign')
  await page.getByRole('button', { name: 'Public-key encrypt', exact: true }).click()
  await expect(cipher).toHaveText(/^[A-Za-z0-9+/=]+$/)
  const encrypted = await cipher.textContent()
  await plain.fill('')
  await page.getByRole('button', { name: 'Private-key decrypt', exact: true }).click()
  await expect(plain).toHaveText('message to sign')
  expect(await cipher.textContent()).toBe(encrypted)
  await page.getByRole('button', { name: 'Sign', exact: true }).click()
  expect(await cipher.textContent()).not.toBe(encrypted)
  await page.getByRole('button', { name: 'Verify', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Signature verified' })).toBeVisible()
  await plain.fill('edited message')
  await page.getByRole('button', { name: 'Verify', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Signature verification failed')

  await page.getByRole('button', { name: 'History', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'History', exact: true })).toContainText('No history yet')
  expect(await page.evaluate(() => localStorage.getItem('mootool.func-history.v1') ?? '')).not.toContain('message to sign')
  expect([await publicKey.textContent(), await privateKey.textContent()]).toEqual(keys)
})

test('crypto file digest history restores the filename and algorithm without overwriting text input', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool.func-history.v1', JSON.stringify([{
      id: 1, funcType: 'crypto', summary: 'SHA-512 File digest', inputText: '/example/notes.txt', outputText: 'file-digest',
      extraData: 'digest|file', createTime: '2025-06-15 16:30:00'
    }]))
  })
  await page.goto('/?surface=crypto')
  await page.getByRole('tab', { name: 'Digest', exact: true }).click()
  const input = page.getByRole('textbox', { name: 'Digest input' })
  await input.fill('keep my text')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await page.getByRole('dialog', { name: 'History', exact: true }).getByRole('button', { name: /^SHA-512 File digest/ }).click()
  await expect(page.getByRole('combobox', { name: 'Algorithm', exact: true })).toHaveValue('sha512')
  await expect(page.locator('.crypto-digest-file')).toHaveText('notes.txt')
  await expect(page.locator('.digest-output output')).toHaveText('file-digest')
  await expect(input).toHaveText('keep my text')
})

test('Encoding preserves the action width and resets copy feedback across tabs and edits', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?surface=encode')
  const layout = page.locator('.encode-layout')
  const actions = layout.locator('.encode-actions')
  const panes = layout.locator('.conversion-pane')
  await movePaneDivider(page, layout.getByRole('separator').first(), 400)
  await expect.poll(() => actions.evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(156)
  const first = panes.first().getByRole('textbox')
  const copy = panes.first().locator('.utility-copy')
  await first.fill('copy this text')
  await copy.click()
  await expect(copy).toHaveText('Copied')
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('copy this text')
  await page.getByRole('tab', { name: 'URL', exact: true }).click()
  await expect(copy).toHaveText('Copy')
  await copy.click()
  await expect(copy).toHaveText('Copied')
  await first.fill('updated after copying')
  await expect(copy).toHaveText('Copy')
  await page.setViewportSize({ width: 600, height: 650 })
  await expect(layout.getByRole('separator').first()).toBeHidden()
  await expect(first).toHaveText('updated after copying')
  await expect(actions.getByRole('combobox')).toBeInViewport()
})

test('Encoding keeps both drafts and isolates undo across tabs', async ({ page }) => {
  await page.goto('/?surface=encode')
  const panes = page.locator('.encode-layout').getByRole('textbox')
  await panes.first().fill('Unicode input')
  await panes.last().fill('Unicode output')
  await page.getByRole('tab', { name: 'Native / ASCII' }).click()
  await expect(panes.first()).toHaveText('MooTool')
  await panes.first().press('ControlOrMeta+z')
  await panes.last().press('ControlOrMeta+z')
  await expect(panes.first()).toHaveText('MooTool')
  await expect(panes.last()).toHaveText('')
  await page.getByRole('tab', { name: 'Native / Unicode' }).click()
  await expect(panes.first()).toHaveText('Unicode input')
  await expect(panes.last()).toHaveText('Unicode output')
})

test('Java conversion history restores the recorded tab, options and panes', async ({ page }) => {
  await page.addInitScript(() => {
    const rows = [
      ['encode', 'URL解码(GB2312)', '%D6%D0', '中', 'URL|UrlDecode'],
      ['encode', 'ASCII编码(十六进制)', 'A', '0x41', 'ASCII|NativeToAscii'],
      ['crypto', 'Base32 解码', 'MZXW6===', 'foo', 'Base64|Base64Decode'],
      ['crypto', '8位随机数', '8', '01234567', '随机|RandomNum'],
      ['protobuf', 'Protobuf转JSON - sample.Person (Base64)', 'CgNCb2I=', '{"name":"Bob"}', 'JSON/二进制|BinaryToJson'],
      ['protobuf', 'Wire解码 - Base64', 'CJYB', 'old Wire output', 'Wire解码|WireDecode'],
      ['protobuf', 'Base64转Hex - Base64转Hex', 'CAE=', '0801', 'Hex/Base64|Base64ToHex']
    ]
    localStorage.setItem('mootool.func-history.v1', JSON.stringify(rows.map(
      ([funcType, summary, inputText, outputText, extraData], id) => ({
        id: id + 1, funcType, summary, inputText, outputText, extraData, createTime: '2025-06-15 16:30:00'
      })
    )))
  })
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  async function applyRecord(name: RegExp) {
    await page.getByRole('button', { name: 'History', exact: true }).click()
    await history.getByRole('button', { name }).click()
  }

  await page.goto('/?surface=encode')
  await applyRecord(/^URL解码/)
  await expect(page.getByRole('tab', { name: 'URL', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('combobox', { name: 'Charset' })).toHaveValue('gb2312')
  await expect(page.getByRole('textbox', { name: 'URL source' })).toHaveText('中')
  await expect(page.getByRole('textbox', { name: 'Encoded result' })).toHaveText('%D6%D0')
  await applyRecord(/^ASCII编码/)
  await expect(page.getByRole('tab', { name: 'Native / ASCII' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('combobox', { name: 'ASCII', exact: true })).toHaveValue('hex')
  await expect(page.getByRole('textbox', { name: 'ASCII', exact: true })).toHaveText('0x41')

  await page.goto('/?surface=crypto')
  async function revealLegacyRecord(name: RegExp) {
    await page.getByRole('button', { name: 'History', exact: true }).click()
    const hidden = history.getByRole('button', { name: /^Legacy sensitive record/ })
    await expect(hidden).toHaveCount(2)
    await expect(hidden.first()).toBeDisabled()
    await expect(hidden.last()).toBeDisabled()
    await expect(history.getByRole('button', { name })).toHaveCount(0)
    const reveal = history.getByRole('button', { name: 'Reveal values' })
    await reveal.first().click()
    if (!await history.getByRole('button', { name }).count()) await reveal.first().click()
    await history.getByRole('button', { name }).click()
  }
  await revealLegacyRecord(/^Base32 解码/)
  await expect(page.getByRole('tab', { name: 'Base64 / Base32' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('combobox', { name: 'Algorithm' })).toHaveValue('Base32')
  await expect(page.getByRole('textbox', { name: 'Plain text' })).toHaveText('foo')
  await expect(page.getByRole('textbox', { name: 'Base32', exact: true })).toHaveText('MZXW6===')
  await revealLegacyRecord(/^8位随机数/)
  await expect(page.getByRole('tab', { name: 'Random', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('spinbutton', { name: 'Length' })).toHaveValue('8')
  await expect(page.getByText('01234567', { exact: true })).toBeVisible()

  await page.goto('/?surface=protobuf')
  await applyRecord(/^Wire解码/)
  await expect(page.getByRole('tab', { name: 'Wire Decoder' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('combobox', { name: 'Binary format' })).toHaveValue('base64')
  await expect(page.getByRole('textbox', { name: 'Wire data' })).toHaveText('CJYB')
  await expect(page.getByRole('textbox', { name: 'Wire fields' })).toHaveText('old Wire output')
  await applyRecord(/^Protobuf转JSON/)
  await expect(page.getByRole('tab', { name: 'JSON / Binary' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByLabel('Message type')).toHaveValue('sample.Person')
  await expect(page.getByRole('combobox', { name: 'Binary format' })).toHaveValue('base64')
  await expect(page.getByRole('textbox', { name: 'Protobuf JSON input' })).toHaveText('{"name":"Bob"}')
  await expect(page.getByRole('textbox', { name: 'Protobuf binary' })).toHaveText('CgNCb2I=')
  await applyRecord(/^Base64转Hex/)
  await expect(page.getByRole('tab', { name: 'Hex / Base64' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('textbox', { name: 'Hex', exact: true })).toHaveText('0801')
  await expect(page.getByRole('textbox', { name: 'Base64', exact: true })).toHaveText('CAE=')
})

test('Protobuf sends each pane independently and keeps the original workspace intact', async ({ page }) => {
  await mockCommandVault(page)
  await page.goto('/')
  const open = async () => { await (await searchWorkspace(page, 'protobuf')).press('Enter') }
  await open()
  const tool = page.locator('.protobuf-workbench')
  const send = (label: string) => tool.getByRole('button', { name: 'Send to another tool · ' + label, exact: true })
  const dialog = page.getByRole('dialog', { name: 'Send to another tool', exact: true })
  const json = dialog.getByRole('button', { name: 'Add to JSON workspace' })
  const preview = dialog.locator('.tool-text-preview')
  const cancelSend = async (label: string, expected: string) => {
    const button = send(label)
    await button.click()
    await expect(preview).toHaveText(expected)
    await expect(json).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
  }
  const source = tool.getByRole('textbox', { name: 'Protobuf JSON input' })
  const binary = tool.getByRole('textbox', { name: 'Protobuf binary' })
  await expect(send('Binary content')).toBeDisabled()
  const text = '{"name":"Moo","age":25}'
  await source.fill(text)
  await tool.getByRole('button', { name: 'To Binary', exact: true }).click()
  await expect(binary).toHaveText('0a034d6f6f1019')
  await cancelSend('Binary content', '0a034d6f6f1019')
  await send('JSON').click()
  await expect(preview).toHaveText(text)
  await json.click()
  await expect(page.locator('.json-editor .cm-content')).toHaveText(text)
  await open()
  await expect(source).toHaveText(text)
  await expect(binary).toHaveText('0a034d6f6f1019')

  await tool.getByRole('tab', { name: 'Wire Decoder' }).click()
  const data = tool.getByRole('textbox', { name: 'Wire data' })
  const fields = tool.getByRole('textbox', { name: 'Wire fields' })
  await data.fill('089601')
  await cancelSend('Wire data', '089601')
  await tool.getByRole('button', { name: 'Decode', exact: true }).click()
  await expect(fields).toContainText('value=150')
  const result = await fields.innerText()
  await send('Wire fields').click()
  await expect(preview).toHaveText(result)
  await expect(json).toBeDisabled()
  await dialog.getByRole('button', { name: 'Add to Quick Notes' }).click()
  await expect(page.locator('.quick-note-content .cm-content')).toHaveText(result)
  await open()
  await expect(data).toHaveText('089601')
  await expect(fields).toHaveText(result)

  await tool.getByRole('tab', { name: 'Hex / Base64' }).click()
  await tool.getByRole('textbox', { name: 'Hex', exact: true }).fill('0aff')
  await tool.getByRole('button', { name: 'Hex to Base64', exact: true }).click()
  await cancelSend('Hex', '0aff')
  await cancelSend('Base64', 'Cv8=')
})

test('Protobuf keeps send actions accessible across compact, stacked and wide layouts', async ({ page }) => {
  await page.goto('/?surface=protobuf')
  const grid = page.locator('.protobuf-convert')
  const actions = grid.locator('.protobuf-actions')
  for (const width of [1440, 1024, 761, 620]) {
    await page.setViewportSize({ width, height: 800 })
    if (width > 760) await expect(actions).toHaveCSS('width', width > 1050 ? '124px' : '100px')
    for (const button of await grid.locator('.send-tool-text').all()) {
      await expect(button).toBeInViewport({ ratio: 1 })
      await expect.poll(() => button.evaluate(el => {
        const rect = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
      })).toBe(true)
    }
  }
})

test('protobuf restores the schema, format and results of JSON and Binary conversions', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?surface=protobuf')
  const definition = page.locator('.protobuf-schema')
  const schema = definition.getByRole('textbox', { name: 'Proto definition' })
  const message = definition.getByLabel('Message type')
  const format = definition.getByRole('combobox', { name: 'Binary format' })
  const json = page.getByRole('textbox', { name: 'Protobuf JSON input' })
  const binary = page.getByRole('textbox', { name: 'Protobuf binary' })
  const copy = page.getByRole('button', { name: 'Copy', exact: true })
  const proto = 'syntax = "proto3";\npackage examples;\nmessage Counter { uint32 value = 1; }'
  await expect(format).toHaveValue('hex')
  await expect(page.locator('.conversion-toolbar select')).toHaveCount(0)
  await expect(page.locator('.conversion-toolbar')).toHaveCount(1)
  await expect(page.locator('.conversion-toolbar')).not.toContainText('Copy')
  await expect(copy).toBeDisabled()
  const copyBounds = await copy.boundingBox()
  const outputBounds = await page.locator('.conversion-pane').filter({ has: binary }).boundingBox()
  expect(copyBounds!.x).toBeGreaterThan(outputBounds!.x)
  expect(copyBounds!.y).toBeGreaterThan(outputBounds!.y + outputBounds!.height / 2)
  await expect(schema).toHaveClass(/cm-lineWrapping/)
  await expect(json).toHaveClass(/cm-lineWrapping/)
  await schema.fill(proto)
  await expect(definition.locator('datalist option')).toHaveAttribute('value', 'examples.Counter')
  await message.fill('examples.Counter')

  await binary.fill('CJYB')
  await format.selectOption('base64')
  await expect(binary).toHaveText('CJYB')
  await page.getByRole('button', { name: 'To JSON', exact: true }).click()
  await expect(json).toContainText('"value": 150')
  await copy.click()
  await expect.poll(() => page.evaluate(async () => JSON.parse(await navigator.clipboard.readText()))).toEqual({ value: 150 })
  await page.getByRole('button', { name: 'To Binary', exact: true }).click()
  await expect(binary).toHaveText('CJYB')

  for (const direction of ['encode', 'decode']) {
    await schema.fill('message Other {}')
    await message.fill('Other')
    await json.fill('{}')
    await binary.fill('00')
    await format.selectOption('hex')
    await page.getByRole('tab', { name: 'Wire Decoder' }).click()
    await page.evaluate((direction) => {
      const records = JSON.parse(localStorage.getItem('mootool-next-tauri:operation-history:v1') ?? '[]') as Array<{ metadataJson: string }>
      const entry = records.find((record) => JSON.parse(record.metadataJson).direction === direction)
      window.dispatchEvent(new CustomEvent('mootool-operation-restore', { detail: entry }))
    }, direction)
    await expect(schema).toContainText('package examples;')
    await expect(message).toHaveValue('examples.Counter')
    await expect(format).toHaveValue('base64')
    await expect(json).toContainText('"value": 150')
    await expect(binary).toHaveText('CJYB')
  }
})

test('protobuf restores Wire history without changing the JSON settings and copies binary conversions in both directions', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?surface=protobuf')
  const tabs = page.getByRole('tablist')
  const copy = page.getByRole('button', { name: 'Copy', exact: true })
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  await tabs.getByRole('tab', { name: 'Wire Decoder' }).click()
  const wireFormat = page.getByRole('combobox', { name: 'Binary format' })
  const wireData = page.getByRole('textbox', { name: 'Wire data' })
  const wireFields = page.getByRole('textbox', { name: 'Wire fields' })
  await wireFormat.selectOption('base64')
  await wireData.fill('CJYB')
  await page.getByRole('button', { name: 'Decode', exact: true }).click()
  await expect(wireFields).toContainText('value=150')
  await copy.click()
  await expect.poll(clipboard).toContain('field=1')
  await expect(page.locator('.toast--success')).toBeVisible()
  expect(await copy.evaluate(button => {
    const box = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
  })).toBe(true)
  await wireFormat.selectOption('hex')
  await wireData.fill('0801')

  await tabs.getByRole('tab', { name: 'Hex / Base64' }).click()
  const hex = page.getByRole('textbox', { name: 'Hex', exact: true })
  const base64 = page.getByRole('textbox', { name: 'Base64', exact: true })
  await hex.fill('089601')
  await page.getByRole('button', { name: 'Hex to Base64', exact: true }).click()
  await expect(base64).toHaveText('CJYB')
  await copy.click()
  await expect.poll(clipboard).toBe('CJYB')
  await base64.fill('CAE=')
  await page.getByRole('button', { name: 'Base64 to Hex', exact: true }).click()
  await expect(hex).toHaveText('0801')
  await copy.click()
  await expect.poll(clipboard).toBe('0801')

  await page.getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await history.getByRole('button', { name: /^Decode Wire/ }).click()
  await expect(wireFormat).toHaveValue('base64')
  await expect(wireData).toHaveText('CJYB')
  await expect(wireFields).toContainText('value=150')
  await page.getByRole('button', { name: 'Decode', exact: true }).click()
  await expect(page.locator('.protobuf-notice')).toHaveText('Wire field structure parsed')

  await tabs.getByRole('tab', { name: 'JSON / Binary' }).click()
  await expect(page.getByLabel('Message type')).toHaveValue('Person')
  await expect(page.getByRole('combobox', { name: 'Binary format' })).toHaveValue('hex')
})

test('regex keeps the editor and matches side by side and restores the complete test', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool.regex.draft', JSON.stringify({
      pattern: '(?<name>moo)(\\d+)', source: 'moo1 moo22', replacement: '$<name>-$2', engine: 'javascript'
    }))
  })
  await page.goto('/?surface=regex')
  const editor = page.getByRole('textbox', { name: 'Regex test text' })
  const pattern = page.getByRole('textbox', { name: 'Regular expression' })
  const status = page.locator('.regex-results__status')
  const matches = page.locator('.regex-match-list button')
  await expect(status).toHaveText('2 matches')
  await expect(editor).toHaveClass(/cm-lineWrapping/)
  const sourceBounds = (await page.locator('.regex-source').boundingBox())!
  const resultsBounds = (await page.locator('.regex-results').boundingBox())!
  expect(sourceBounds.y).toBe(resultsBounds.y)
  expect(sourceBounds.x + sourceBounds.width).toBeCloseTo(resultsBounds.x)
  expect((await page.locator('.regex-source-editor').boundingBox())!.height).toBeGreaterThan(600)
  await expect(page.getByRole('dialog', { name: 'Replace', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Next match', exact: true }).click()
  await expect(matches.first()).toHaveAttribute('aria-pressed', 'true')
  await expect(editor).toBeFocused()

  await pattern.fill('moo(22)')
  await expect(matches.filter({ hasText: 'moo1' })).toHaveCount(0)
  await expect(status).toHaveText('1 matches')
  expect(await page.evaluate(() => localStorage.getItem('mootool.func-history.v1'))).toBeNull()

  await page.getByRole('button', { name: 'Replace', exact: true }).click()
  const replacement = page.getByRole('dialog', { name: 'Replace', exact: true })
  await replacement.getByRole('textbox', { name: 'Replacement expression' }).fill('cow$1')
  await expect(replacement.locator('pre')).toHaveText('moo1 cow22')
  await replacement.getByRole('button', { name: 'Apply replacement', exact: true }).click()
  await expect(editor).toHaveText('moo1 cow22')

  await page.getByRole('combobox', { name: 'Regex engine' }).selectOption('java')
  await page.getByRole('tab', { name: 'Common patterns' }).click()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mootool-operation-restore', {
    detail: {
      id: 1, toolId: 'regex', inputText: 'COW9', outputText: '',
      metadataJson: JSON.stringify({ pattern: '(cow)(\\d+)', engine: 'javascript', options: { ignoreCase: true }, replacement: '$2-$1' })
    }
  })))
  await expect(pattern).toHaveValue('(cow)(\\d+)')
  await expect(page.getByRole('combobox', { name: 'Regex engine' })).toHaveValue('javascript')
  await expect(page.getByRole('checkbox', { name: 'Ignore case', exact: true })).toBeChecked()
  await expect(status).toHaveText('1 matches')
  await pattern.press('Enter')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1') ?? '[]').length)).toBe(1)
  await page.getByRole('button', { name: 'Replace', exact: true }).click()
  await expect(replacement.getByRole('textbox', { name: 'Replacement expression' })).toHaveValue('$2-$1')
  await expect(replacement.locator('pre')).toHaveText('9-COW')
})

test('regex navigates restored CRLF matches and preserves raw source offsets and history', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mootool.regex.draft', JSON.stringify({
    engine: 'javascript', source: 'the old selection is longer than the next source', pattern: 'moo'
  })))
  await page.goto('/?surface=regex')
  const editor = page.getByRole('textbox', { name: 'Regex test text' })
  const pattern = page.getByRole('textbox', { name: 'Regular expression' })
  await expect(editor).toContainText('old selection')
  await editor.press('ControlOrMeta+End')
  const source = '🐮\r\nmoo1\r\nmoo2'
  await page.evaluate(inputText => window.dispatchEvent(new CustomEvent('mootool-operation-restore', {
    detail: {
      id: 1, toolId: 'regex', inputText, outputText: '',
      metadataJson: JSON.stringify({ engine: 'javascript', pattern: 'moo(\\d)', replacement: 'cow$1' })
    }
  })), source)
  await expect(editor.locator('.regex-match-highlight')).toHaveText(['moo1', 'moo2'])
  const last = page.getByRole('button', { name: '#2: moo2', exact: true })
  await expect(last).toContainText('#2 · 10')
  await last.press('Enter')
  await expect(editor).toBeFocused()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('moo2')
  await page.getByRole('button', { name: 'Next match' }).click()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('moo1')
  await pattern.press('Enter')
  const history = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1') ?? '[]'))
  await expect.poll(history).toMatchObject([{ inputText: 'moo(\\d)', outputText: source }])
  await page.getByRole('button', { name: 'Replace', exact: true }).click()
  await page.getByRole('button', { name: 'Apply replacement', exact: true }).click()
  await expect(editor.locator('.cm-line')).toHaveText(['🐮', 'cow1', 'cow2'])
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.regex.draft')!).source)).toBe('🐮\r\ncow1\r\ncow2')
  await pattern.fill('')
  await expect(page.locator('.regex-results__status')).toHaveText('15 matches')
  await expect(page.getByRole('button', { name: '#1: ∅', exact: true })).toBeVisible()
  await expect(editor.locator('.regex-match-highlight')).toHaveCount(0)
  expect(await history()).toHaveLength(1)
})

test('regex keeps Favorites and History accessible beside search in narrow workspaces', async ({ page }) => {
  await page.setViewportSize({ width: 620, height: 760 })
  await page.goto('/?surface=regex')
  await page.getByRole('tab', { name: 'Common patterns' }).click()
  const search = page.getByRole('searchbox', { name: 'Search names or expressions' })
  await search.fill('email')
  for (const name of ['Favorites', 'History']) {
    const button = page.locator('.conversion-toolbar').getByRole('button', { name, exact: true })
    await expect(button.locator('span')).toBeHidden()
    await expect(button.locator('svg')).toBeInViewport()
    await button.click()
    await expect(page.getByRole('dialog', { name, exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
    await expect(search).toHaveValue('email')
  }
  await page.setViewportSize({ width: 1080, height: 760 })
  await expect(page.locator('.conversion-toolbar__actions button span')).toHaveText(['Favorites', 'History'])
})

test('regex matches Electron presets, searches extra patterns and saves edits before auto-matching', async ({ page }) => {
  await page.goto('/?surface=regex')
  const testTab = page.getByRole('tab', { name: 'Match test' })
  const common = page.getByRole('tab', { name: 'Common patterns' })
  const pattern = page.getByRole('textbox', { name: 'Regular expression' })
  const engine = page.getByRole('combobox', { name: 'Regex engine' })
  await engine.selectOption('javascript')
  await testTab.press('End')
  await expect(common).toBeFocused()
  const catalog = page.getByRole('tabpanel', { name: 'Common patterns' })
  const entries = catalog.getByRole('button')
  await expect(entries).toHaveCount(21)
  await expect(entries.nth(7).locator('strong')).toHaveText('JPG image URL')
  await expect(entries.nth(15).locator('strong')).toHaveText('No special characters')
  await expect(entries.nth(18).locator('strong')).toHaveText('Negative integer')
  const search = page.getByRole('searchbox', { name: 'Search names or expressions' })
  await search.fill('ipv6')
  await expect(entries).toHaveCount(1)
  await expect(entries.first()).toContainText('IPv6 (full)')
  await search.fill('Color code')
  await entries.first().click()
  await expect(testTab).toHaveAttribute('aria-selected', 'true')
  await expect(pattern).toHaveValue('#([a-fA-F0-9]{6})')
  await expect(engine).toHaveValue('javascript')
  const source = page.getByRole('textbox', { name: 'Regex test text' })
  await source.press('ControlOrMeta+a')
  await page.keyboard.insertText('#12abCF #aaa #FEDCBA')
  await expect(page.locator('.regex-match-list strong')).toHaveText(['#12abCF', '#FEDCBA'])
  await expect(page.locator('.regex-match-list code')).toHaveText(['12abCF', 'FEDCBA'])
  await page.getByRole('button', { name: 'Previous match' }).click()
  await expect(page.locator('.regex-match-list button').last()).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Next match' }).click()
  await expect(page.locator('.regex-match-list button').first()).toHaveAttribute('aria-pressed', 'true')
  await expect(source).toBeFocused()
  await pattern.fill('next-draft')
  await page.reload()
  await expect(pattern).toHaveValue('next-draft')
  await expect(source).toHaveText('#12abCF #aaa #FEDCBA')
  expect(await page.evaluate(() => localStorage.getItem('mootool.func-history.v1'))).toBeNull()
})

test('cron reflows its fields and keeps the builder and schedule in sync across widths', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?surface=cron')
  const builder = page.locator('.cron-builder')
  const panel = page.locator('.cron-expression-panel')
  const expression = panel.getByRole('textbox', { name: 'Cron expression' })
  const columns = (selector: string) => builder.locator(selector).evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)
  await expect.poll(() => columns('.cron-fields')).toBe(7)
  await expect.poll(() => columns('.cron-value-grid')).toBe(10)
  await page.setViewportSize({ width: 1192, height: 920 })
  await expect.poll(() => columns('.cron-fields')).toBe(4)
  await expect(page.getByRole('separator')).toBeVisible()
  await builder.getByRole('tab', { name: 'Second' }).press('ArrowRight')
  await expect(builder.getByRole('tab', { name: 'Minute' })).toBeFocused()
  const minute = builder.getByRole('tabpanel', { name: 'Minute' })
  await minute.getByRole('radio', { name: 'Select values' }).check()
  await minute.getByRole('checkbox', { name: '15', exact: true }).check()
  await minute.getByRole('checkbox', { name: '45', exact: true }).check()
  await expect(expression).toHaveValue('0 0,15,45 * * * ?')
  await page.setViewportSize({ width: 800, height: 700 })
  await expect(page.getByRole('separator')).toBeHidden()
  const bounds = (await builder.boundingBox())!
  expect((await panel.boundingBox())!.y).toBeCloseTo(bounds.y + bounds.height, 0)
  await panel.getByRole('button', { name: 'Copy expression' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Copied' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('0 0,15,45 * * * ?')
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(minute.getByRole('checkbox', { name: '45', exact: true })).toBeChecked()
  await expression.fill('bad cron')
  await panel.getByRole('button', { name: 'Resolve to builder' }).click()
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(page.locator('.cron-runs').getByRole('alert')).toBeVisible()
  await expect(page.locator('.cron-runs li')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('mootool.func-history.v1'))).toBeNull()
})

test('cron describes without a working timezone and keeps Unix schedules separate from builder conversion', async ({ page }) => {
  await page.goto('/?surface=cron')
  const expression = page.getByRole('textbox', { name: 'Cron expression' })
  const description = page.locator('.cron-description output')
  const runs = page.getByRole('region', { name: 'Next 10 runs' })
  const describe = page.getByRole('button', { name: 'Describe', exact: true })
  await expect(expression).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mootool-operation-restore', {
    detail: {
      id: 'old-zone', toolId: 'cron', inputText: '0 9 1 * MON', outputText: '',
      metadataJson: JSON.stringify({ timeZone: 'Bad/Zone', descriptionLanguage: 'en-US' })
    }
  })))
  await expect(runs.getByRole('alert')).toContainText('Invalid date or timezone')
  await describe.click()
  await expect(description).toContainText('Monday')
  await expect(runs.getByRole('alert')).toBeVisible()
  await expression.press('Enter')
  await expect(description).toContainText('Monday')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await expect(history.locator('article')).toHaveCount(1)
  await history.getByRole('button', { name: /^Describe/ }).click()
  await page.getByRole('combobox', { name: 'Timezone' }).selectOption('UTC')
  await describe.click()
  await expect(runs.locator('li')).toHaveCount(10)
  await page.getByRole('button', { name: 'Resolve to builder' }).click()
  await expect(runs.getByRole('alert')).toContainText('Unix day/weekday OR')
  await expect(description).toContainText('Monday')
  await expression.press('Enter')
  await expect(runs.locator('li')).toHaveCount(10)
  await expression.fill('invalid')
  await describe.click()
  await expect(description).toBeEmpty()
  await expect(runs.getByRole('alert')).toBeVisible()
})

test('cron builds schedules in two panes and restores the saved timezone and description language', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-04T20:00:00Z'))
  await page.goto('/?surface=cron')
  const builder = page.locator('.cron-builder')
  const editor = page.locator('.cron-expression-panel')
  const runs = page.getByRole('region', { name: 'Next 10 runs' })
  const expression = page.getByRole('textbox', { name: 'Cron expression' })
  const description = page.locator('.cron-description output')
  const timezone = page.getByRole('combobox', { name: 'Timezone' })
  const language = page.getByRole('combobox', { name: 'Description language' })
  await expect(runs.locator('li')).toHaveCount(10)
  const left = (await builder.boundingBox())!
  const right = (await editor.boundingBox())!
  const results = (await runs.boundingBox())!
  expect(left.y).toBe(right.y)
  expect(left.x + left.width).toBeCloseTo(right.x)
  expect(results.y).toBeGreaterThan(right.y)
  expect(results.width).toBeCloseTo(left.width + right.width)

  await builder.getByRole('button', { name: 'Weekdays at 9 AM' }).click()
  await expect(expression).toHaveValue('0 0 9 ? * MON-FRI')
  await expect(builder.getByRole('textbox', { name: 'Weekday' })).toHaveValue('2-6')
  await expect(runs.locator('li')).toHaveCount(10)
  const examples = builder.getByRole('button', { name: 'Common expressions' })
  await examples.click()
  const dialog = page.getByRole('dialog', { name: 'Common expressions', exact: true })
  await expect(dialog.getByRole('button', { name: /^0 0 2 1/ })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(examples).toBeFocused()
  await examples.click()
  await dialog.getByRole('button', { name: /^0 0 12 \? \* WED/ }).click()
  await expect(expression).toHaveValue('0 0 12 ? * WED')
  expect(await page.evaluate(() => [localStorage.getItem('mootool.func-history.v1'),
    localStorage.getItem('mootool-next-tauri:operation-history:v1')])).toEqual([null, null])

  const second = builder.getByRole('textbox', { name: 'Second' })
  await second.fill('')
  await expect(runs.getByRole('alert')).toHaveText('The first 6 Cron fields cannot be empty')
  await expect(runs.locator('li')).toHaveCount(0)
  await second.fill('0')
  await expect(runs.locator('li')).toHaveCount(10)

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mootool-operation-restore', {
    detail: {
      id: 'cron-history-fixture', toolId: 'cron', inputText: '0 15 10 ? * MON-FRI', outputText: 'historical description',
      metadataJson: JSON.stringify({ timeZone: 'Pacific/Auckland', descriptionLanguage: 'ja-JP' })
    }
  })))
  await expect(expression).toHaveValue('0 15 10 ? * MON-FRI')
  await expect(timezone).toHaveValue('Pacific/Auckland')
  await expect(language).toHaveValue('ja-JP')
  await expect(description).toHaveText(/[ぁ-んァ-ン一-龯]/)
  await expect(runs.locator('li').first()).toContainText('2027-01-05 10:15:00')
  await expression.press('Enter')
  await page.getByRole('button', { name: 'Describe', exact: true }).click()
  await timezone.selectOption('UTC')
  await language.selectOption('en-US')
  await builder.getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await expect(history.locator('article')).toHaveCount(2)
  await history.getByRole('button', { name: /^Describe/ }).click()
  await expect(timezone).toHaveValue('Pacific/Auckland')
  await expect(language).toHaveValue('ja-JP')
  await expect(runs.locator('li').first()).toContainText('2027-01-05 10:15:00')
})

for (const example of layouts) {
  test(`${example.tool} switches pane layout without remounting its editors`, async ({ page }) => {
    await page.goto(`/?surface=${example.tool}`)
    if ('tab' in example) await page.getByRole('tab', { name: example.tab, exact: true }).click()
    const layout = page.locator(example.layout)
    const editor = layout.locator('.cm-editor').first()
    if (example.tool === 'encode' || example.tool === 'config') {
      await expect.poll(async () => (await editor.boundingBox())?.height).toBeGreaterThan(700)
    }
    await editor.evaluate((element) => { element.setAttribute('data-existing-editor', '') })
    const stackedFirst = 'stacked' in example
    const columns = () => layout.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length)
    const rows = () => layout.evaluate((element) => getComputedStyle(element).gridTemplateRows.split(' ').length)
    const stack = page.getByRole('button', { name: 'Switch to stacked layout' })
    const sideBySide = page.getByRole('button', { name: 'Switch to side-by-side layout' })
    if (stackedFirst) await sideBySide.click()
    await expect.poll(columns).toBeGreaterThan(1)
    const originalColumns = await layout.evaluate((element) => getComputedStyle(element).gridTemplateColumns)
    await stack.click()
    await expect(layout).toHaveAttribute('data-pane-layout', 'stacked')
    await expect.poll(columns).toBe(1)
    await expect.poll(rows).toBe(stackedFirst ? 3 : example.panes)
    await expect(layout.locator(':scope > [role="separator"]')).toHaveCount(0)
    await sideBySide.click()
    await expect.poll(() => layout.evaluate((element) => getComputedStyle(element).gridTemplateColumns)).toBe(originalColumns)
    await expect(editor).toHaveAttribute('data-existing-editor', '')
  })
}

test('runtime errors preserve the mounted editor and are reported', async ({ page }) => {
  await page.route('**/src/platform/api/diagnosticsApi.ts*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      diagnosticsApi.reportError = async report => {
        document.documentElement.dataset.errorContext = report.context
      }
    ` })
  })
  await page.goto('/?surface=regex')
  const editor = page.getByRole('textbox', { name: 'Regex test text' })
  await expect(editor).toBeVisible()
  const originalLines = await editor.locator('.cm-line').allTextContents()
  await editor.press('ControlOrMeta+a')
  await page.keyboard.insertText('Unsaved draft')
  await expect(editor).toHaveText('Unsaved draft')
  await page.evaluate(() => {
    window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', {
      promise: Promise.resolve(), reason: new TypeError('listeners[eventId].handlerId')
    }))
  })
  await expect(page.locator('html')).toHaveAttribute('data-error-context', 'application.runtime')
  await page.evaluate(() => {
    delete document.documentElement.dataset.errorContext
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }))
  })
  await expect(page.locator('html')).toHaveAttribute('data-error-context', 'application.runtime')
  await expect(editor).toHaveText('Unsaved draft')
  await editor.press('ControlOrMeta+z')
  await expect(editor.locator('.cm-line')).toHaveText(originalLines)
})

async function mockToolWindows(page: Page) {
  await page.route('**/src/platform/api/toolWindowApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      shellToolWindows.available = true;
      shellToolWindows.listDetached = async () => ['regex'];
      shellToolWindows.subscribe = async (onChange) => {
        const notify = ({ detail }) => onChange(detail);
        window.addEventListener('tool-placement-fixture', notify);
        return () => window.removeEventListener('tool-placement-fixture', notify);
      };
      const changePlacement = (toolId, bounds, placement, visible) => {
        localStorage.setItem('tool-window-request-fixture', JSON.stringify({ toolId, bounds, placement, visible }));
        return { toolId, placement, visible };
      };
      shellToolWindows.detach = async (toolId, bounds) => changePlacement(toolId, bounds, 'detached', true);
      shellToolWindows.dock = async (toolId, bounds, visible) => changePlacement(toolId, bounds, 'docked', visible);
    ` })
  })
}

test('native tool fills the workspace on open, dock and return from a resized window', async ({ page }) => {
  await mockToolWindows(page)
  await page.goto('/')
  await page.evaluate(async ([sessions, windows]) => {
    const { toolWebviewApis: { calculator } } = await import(sessions)
    const { shellToolWindows } = await import(windows)
    shellToolWindows.focus = async (id: string) => sessionStorage.setItem('focused', id)
    for (const action of ['open', 'dock', 'updateBounds', 'setVisible']) {
      const run = calculator[action]
      calculator[action] = async (value: unknown) => {
        if (action === 'setVisible' && value) {
          sessionStorage.setItem('boundsWhenShown', sessionStorage.getItem('updateBounds') ?? 'null')
        }
        sessionStorage.setItem(action, JSON.stringify(value))
        return run(value)
      }
    }
  }, ['/src/platform/api/toolWebviewApi.ts', '/src/platform/api/toolWindowApi.ts'])
  const request = (key: string) => page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? 'null'), key)
  const changePlacement = (placement: 'detached' | 'docked') => page.evaluate(async ({ sessions, placement }) => {
    const { toolWebviewApis: { calculator } } = await import(sessions)
    if (placement === 'detached') await calculator.detach()
    else {
      await calculator.dock()
      await calculator.setVisible(false)
      sessionStorage.removeItem('updateBounds')
      sessionStorage.removeItem('boundsWhenShown')
    }
    window.dispatchEvent(new CustomEvent('tool-placement-fixture', { detail: { toolId: 'calculator', placement } }))
  }, { sessions: '/src/platform/api/toolWebviewApi.ts', placement })

  await page.locator('.tool-nav').getByRole('button', { name: 'Calculator', exact: true }).click()
  const workspace = page.locator('.workspace')
  await expect.poll(() => request('open')).toEqual(await workspace.boundingBox())
  await changePlacement('detached')
  const title = workspace.getByRole('heading', { name: 'Calculator is open in a separate window' })
  await expect(title).toBeVisible()
  const icon = workspace.locator('.detached-tool-placeholder__icon')
  await expect(icon).toHaveCSS('width', '72px')
  await expect(icon.locator('.lucide-calculator')).toHaveCSS('width', '32px')
  await expect(icon.locator('.lucide-panel-top-close')).toHaveCSS('width', '16px')
  await workspace.getByRole('button', { name: 'Find window' }).click()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('focused'))).toBe('calculator')
  await workspace.getByRole('button', { name: 'Return to workspace' }).click()
  await expect.poll(() => request('dock')).toEqual(await workspace.boundingBox())
  await expect(title).toBeHidden()

  await changePlacement('detached')
  await expect(title).toBeVisible()
  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect.poll(async () => (await workspace.boundingBox())?.x).toBe(84)
  await page.setViewportSize({ width: 1120, height: 800 })
  // Let the resize observer finish while the tool is still detached.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await changePlacement('docked')
  await expect.poll(() => request('boundsWhenShown')).toEqual(await workspace.boundingBox())
  await expect(title).toBeHidden()

  await changePlacement('detached')
  await workspace.getByLabel('Manage Calculator window').click()
  await workspace.getByRole('button', { name: 'Close Calculator' }).click()
  await workspace.getByRole('button', { name: 'Start' }).click()
  await expect.poll(() => request('open')).toEqual(await workspace.boundingBox())
})

test('a tool that finishes opening after navigation stays hidden and reuses its session', async ({ page }) => {
  await mockToolWindows(page)
  await page.goto('/')
  const sessions = '/src/platform/api/toolWebviewApi.ts'
  await page.evaluate(async path => {
    const { toolWebviewApis: { calculator } } = await import(path)
    const open = calculator.open
    calculator.open = async (bounds: unknown) => {
      // Native open now also claims an existing WebView against concurrent
      // eviction. Delay only actual creation, not the idempotent claim.
      if (!(await calculator.getSnapshot()).exists) {
        sessionStorage.setItem('opens', String(Number(sessionStorage.getItem('opens')) + 1))
        await new Promise(resolve => window.addEventListener('finish-open', resolve, { once: true }))
      }
      return open(bounds)
    }
  }, sessions)
  const snapshot = () => page.evaluate(async path => (await import(path)).toolWebviewApis.calculator.getSnapshot(), sessions)
  const nav = page.locator('.tool-nav')
  const calculator = nav.getByRole('button', { name: 'Calculator', exact: true })
  await calculator.click()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('opens'))).toBe('1')
  await expect(page.locator('.workspace').getByRole('status')).toHaveText('Loading…')
  await nav.getByRole('button', { name: 'MooTool', exact: true }).click()
  await page.evaluate(() => window.dispatchEvent(new Event('finish-open')))
  await expect.poll(snapshot).toMatchObject({ exists: true, visible: false })
  await calculator.click()
  await expect.poll(snapshot).toMatchObject({ exists: true, visible: true })
  expect(await page.evaluate(() => sessionStorage.getItem('opens'))).toBe('1')
})

test('workspace waits for the native tool to hide before focusing search or opening the group manager', async ({ page }) => {
  await mockToolWindows(page)
  await page.goto('/')
  const sessions = '/src/platform/api/toolWebviewApi.ts'
  await page.evaluate(async path => {
    const { toolWebviewApis: { calculator } } = await import(path)
    const setVisible = calculator.setVisible
    calculator.setVisible = async (visible: boolean) => {
      if (!visible) {
        sessionStorage.setItem('hiding', 'true')
        await new Promise(resolve => window.addEventListener('finish-hide', resolve, { once: true }))
        sessionStorage.removeItem('hiding')
      }
      return setVisible(visible)
    }
  }, sessions)
  const toolVisible = () => page.evaluate(async path => (await (await import(path)).toolWebviewApis.calculator.getSnapshot()).visible, sessions)
  const hiding = () => page.evaluate(() => sessionStorage.getItem('hiding'))
  const finishHide = () => page.evaluate(() => window.dispatchEvent(new Event('finish-hide')))
  await page.locator('.tool-nav').getByRole('button', { name: 'Calculator', exact: true }).click()
  await expect.poll(toolVisible).toBe(true)

  await page.keyboard.press('ControlOrMeta+K')
  const search = page.locator('.command-palette').getByRole('combobox')
  await expect.poll(hiding).toBe('true')
  await expect(search).toBeVisible()
  await expect(search).not.toBeFocused()
  await finishHide()
  await expect(search).toBeFocused()
  expect(await toolVisible()).toBe(false)
  await page.keyboard.press('Escape')
  await expect.poll(toolVisible).toBe(true)

  const manage = page.getByRole('button', { name: 'Manage groups' })
  await manage.click()
  await expect.poll(hiding).toBe('true')
  const groups = page.getByRole('dialog', { name: 'Manage tool groups' })
  await expect(groups).toHaveCount(0)
  await finishHide()
  await expect(groups.getByRole('button', { name: 'New group' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(manage).toBeFocused()
  await expect.poll(toolVisible).toBe(true)

  // A quick Escape can arrive before the hidden WebView gives up focus.
  await page.keyboard.press('ControlOrMeta+K')
  await expect.poll(hiding).toBe('true')
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)
  await finishHide()
  await expect.poll(hiding).toBeNull()
  await expect.poll(toolVisible).toBe(true)
})

test('command palette matches the Electron list, preview and compact window layout', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await expect(palette).toBeVisible()
  expect(await palette.boundingBox()).toEqual({ x: 330, y: 128, width: 620, height: 570 })
  const search = palette.getByRole('combobox')
  await expect(search).toHaveAttribute('placeholder', 'Search tools, actions, or type a command…')
  await expect(search).toHaveCSS('height', '44px')
  await expect(palette.getByRole('option').first().locator('.command-result__label')).toHaveCSS('gap', '3px')
  await search.fill('base64 encode MooTool')
  await search.press('Enter')
  const preview = palette.getByRole('textbox', { name: 'Result preview' })
  await expect(preview).toHaveText('TW9vVG9vbA==')
  await expect(palette.locator('.command-palette__code')).toHaveCSS('height', '240px')
  await expect(palette.getByRole('button', { name: 'Copy result' })).toBeFocused()
  await page.setViewportSize({ width: 720, height: 460 })
  await expect(palette.locator('.command-palette__hint')).toBeInViewport({ ratio: 1 })
  await expect(palette.getByRole('button', { name: 'Save as file' })).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('base64 encode MooTool')
})

test('sidebar keeps labels below 1320px and exposes its entire toolbar above the drag region', async ({ page }) => {
  await page.setViewportSize({ width: 1321, height: 820 })
  await page.goto('/')
  const sidebar = page.locator('.sidebar')
  const search = sidebar.getByRole('button', { name: 'Search', exact: true })
  await expect(sidebar).toHaveCSS('width', '248px')
  await expect(sidebar.locator('.sidebar-scroll')).toBeVisible()
  expect((await sidebar.locator('.sidebar-scroll').boundingBox())!.y).toBe(62)
  await expect(sidebar.locator('.nav-button').first()).toHaveCSS('min-height', '36px')
  for (const [width, navigationWidth] of [[1320, 232], [900, 208], [720, 208]]) {
    await page.setViewportSize({ width, height: 820 })
    await expect(sidebar).toHaveCSS('width', `${navigationWidth}px`)
    await expect(sidebar.locator('.nav-button span').first()).toBeVisible()
    await expect(sidebar.locator('.language-menu')).toBeVisible()
  }
  for (const button of await sidebar.locator('.sidebar-actions button').all()) {
    expect(await button.evaluate((element) => {
      const { x, y, width } = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(x + width / 2, y + 3))
    })).toBe(true)
  }
  await search.hover()
  await expect(page.getByRole('tooltip')).toHaveText(/Search · (⌘|Ctrl\+)K/)
  await search.click({ position: { x: 15, y: 3 } })
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('editor tooltips follow hover and keyboard focus without shifting the toolbar', async ({ page }) => {
  await page.goto('/?surface=json')
  const bar = page.locator('.json-toolbar')
  const wrap = bar.getByRole('button', { name: /soft wrap/ })
  const copy = bar.getByRole('button', { name: 'Copy', exact: true })
  const more = bar.getByRole('button', { name: 'More tools' })
  const tip = page.getByRole('tooltip')
  await expect(wrap).toBeVisible()
  const bounds = await wrap.boundingBox()
  await wrap.hover()
  await expect(tip).toHaveCount(0)
  await expect(tip).toHaveText((await wrap.getAttribute('aria-label'))!)
  await expect(wrap).not.toHaveAttribute('title')
  expect(await wrap.boundingBox()).toEqual(bounds)
  await wrap.click()
  await expect(tip).toHaveCount(0)
  await wrap.focus()
  await page.keyboard.press('Tab')
  await expect(copy).toBeFocused()
  await expect(tip).toHaveText('Copy')
  await expect(copy).toHaveAttribute('aria-describedby', (await tip.getAttribute('id'))!)
  await more.hover()
  await expect(tip).toHaveText('More tools')
  await expect(tip).toBeInViewport({ ratio: 1 })
  await expect(copy).not.toHaveAttribute('aria-describedby')
  await page.keyboard.press('Escape')
  await expect(tip).toHaveCount(0)
  await expect(copy).toBeFocused()
})

test('managed tool controls keep the latest placement and dismiss the close menu without closing the tool', async ({ page }) => {
  const settings = defaultAppSettings()
  settings.general.language = 'en-US'
  await page.addInitScript((settings) => {
    let eventId = 0
    Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', { value: { unregisterListener() {} } })
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'tool-encode' } },
      transformCallback: () => ++eventId,
      invoke: async (command: string) => {
        if (command === 'get_settings') return settings
        if (command === 'plugin:event|listen') return ++eventId
        if (command === 'get_tool_webview_snapshot') {
          await new Promise(resolve => window.addEventListener('release-snapshot', resolve, { once: true }))
          return { placement: 'docked' }
        }
        if (command === 'toggle_own_tool_webview') return { placement: 'detached' }
        if (command === 'close_own_tool_webview') document.documentElement.dataset.toolClosed = 'true'
      }
    } })
  }, settings)
  await page.goto('/?surface=encode')
  const toggle = page.locator('.tool-window-toggle')
  await expect(toggle).toHaveAccessibleName('Open in a separate window')
  await page.mouse.move(1439, 450)
  await toggle.hover()
  const tip = page.getByRole('tooltip')
  await expect(tip).toHaveText('Open in a separate window')
  const bounds = (await tip.boundingBox())!
  expect(bounds.x + bounds.width).toBeLessThan((await toggle.boundingBox())!.x)
  await toggle.click()
  await expect(toggle).toHaveAccessibleName('Return to workspace')
  await page.evaluate(() => window.dispatchEvent(new Event('release-snapshot')))
  await page.mouse.move(1439, 450)
  await toggle.hover()
  await expect(tip).toHaveText('Return to workspace')
  await toggle.click({ button: 'right' })
  await expect(page.getByRole('menuitem')).toBeFocused()
  await expect(tip).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(toggle).toBeFocused()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await toggle.click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
  await page.mouse.click(400, 200)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('html')).not.toHaveAttribute('data-tool-closed')
})

test('sidebar density and icon-only mode work independently with custom groups and keyboard tooltips', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: 'en-US' },
      layout: {
        navigationStyle: 'card', compactNavigation: true, showRecent: true, showSeparators: false,
        customGroups: [{ id: 'work', name: 'Work', toolIds: ['json'] }]
      }
    }))
  })
  await page.goto('/')
  const sidebar = page.locator('.sidebar')
  const home = sidebar.getByRole('button', { name: 'MooTool', exact: true })
  const json = sidebar.getByRole('button', { name: 'JSON', exact: true })
  const tip = page.getByRole('tooltip')
  await expect(json).toHaveCount(2)
  expect((await home.boundingBox())!.height).toBe(30)
  await expect(home.locator('span')).toHaveCSS('font-size', '12px')
  await expect(sidebar.locator('.tool-group').first()).toHaveCSS('gap', '1px')
  await sidebar.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect(sidebar).toHaveCSS('width', '84px')
  await expect(json).toHaveCount(1)
  await expect(sidebar.locator('.footer-actions .language-menu')).toBeHidden()
  await expect(sidebar.locator('.sidebar-settings-button')).toBeInViewport({ ratio: 1 })
  await expect(sidebar.locator('.brand-symbol')).toBeVisible()
  await expect(sidebar.locator('.recent-group')).toBeHidden()
  await expect(home.locator('span')).toBeHidden()
  expect(await home.boundingBox()).toMatchObject({ x: 12, y: 100, width: 59, height: 30 })
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(home).toBeFocused()
  await expect(tip).toHaveText('MooTool')
  await expect(home).toHaveAttribute('aria-describedby', (await tip.getAttribute('id'))!)
  const bounds = (await tip.boundingBox())!
  expect(bounds.x).toBeGreaterThanOrEqual(8)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(76)
  await page.keyboard.press('Escape')
  await expect(tip).toHaveCount(0)
  await json.hover()
  await expect(tip).toHaveText('JSON')
  await sidebar.locator('.sidebar-scroll').evaluate(element => element.scrollBy(0, 100))
  await expect(tip).toHaveCount(0)
  await sidebar.getByRole('button', { name: 'Expand sidebar' }).click()
  await expect(json).toHaveCount(2)
  await expect(sidebar.locator('.language-menu')).toBeVisible()
  await expect(sidebar.locator('.recent-group')).toBeVisible()
  await page.reload()
  await expect(json).toHaveCount(2)
  await expect(home.locator('span')).toBeVisible()
  expect((await home.boundingBox())!.height).toBe(30)
})

test('sidebar detaches a tool without changing the workspace and docks it in the right visibility', async ({ page }) => {
  await mockToolWindows(page)
  await page.goto('/')
  const navigation = page.locator('.tool-nav')
  const home = navigation.getByRole('button', { name: 'MooTool', exact: true })
  const calculator = navigation.getByRole('button', { name: 'Calculator', exact: true })
  const detach = navigation.getByRole('button', { name: 'Open Calculator in a separate window', exact: true })
  const dock = navigation.getByRole('button', { name: 'Return Calculator to the workspace', exact: true })
  const lastRequest = () => page.evaluate(() => JSON.parse(localStorage.getItem('tool-window-request-fixture')!))

  await expect(navigation.getByRole('button', { name: /^Return .* to the workspace$/ })).toHaveCount(1)
  await calculator.hover()
  await detach.click()
  await expect(dock).toBeVisible()
  await expect(home).toHaveAttribute('aria-current', 'page')
  expect(await lastRequest()).toMatchObject({ toolId: 'calculator', placement: 'detached' })
  expect((await lastRequest()).bounds.width).toBeGreaterThan(800)

  await dock.click()
  await expect(detach).toBeAttached()
  expect(await lastRequest()).toMatchObject({ toolId: 'calculator', placement: 'docked', visible: false })
  await expect(home).toHaveAttribute('aria-current', 'page')

  await calculator.click()
  await calculator.hover()
  await detach.click()
  await dock.click()
  await expect(calculator).toHaveAttribute('aria-current', 'page')
  expect(await lastRequest()).toMatchObject({ toolId: 'calculator', placement: 'docked', visible: true })

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('tool-placement-fixture', {
    detail: { toolId: 'calculator', placement: 'detached' }
  })))
  await expect(dock).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('tool-placement-fixture', {
    detail: { toolId: 'calculator', placement: 'docked' }
  })))
  await expect(detach).toBeAttached()
})

test('tool groups save membership and order, and deleting a group requires confirmation', async ({ page }) => {
  await page.goto('/')
  const manage = page.getByRole('button', { name: 'Manage groups' })
  await manage.click()
  const groups = page.getByRole('dialog', { name: 'Manage tool groups', exact: true })
  const groupName = groups.getByRole('textbox', { name: 'Group name' })
  const save = groups.getByRole('button', { name: 'Save', exact: true })
  const newGroup = groups.getByRole('button', { name: 'New group', exact: true })
  const sidebarNames = page.locator('.tool-nav .tool-group--custom > h2')
  const release = 'Release notes and quality assurance utilities'

  await expect(newGroup).toBeFocused()
  await newGroup.click()
  await expect(groupName).toBeFocused()
  await groupName.fill(`  ${release}  `)
  await expect(save).toBeDisabled()
  await groups.getByRole('checkbox', { name: 'JSON', exact: true }).check()
  await groups.getByRole('checkbox', { name: 'Code Runner', exact: true }).check()
  await expect(save).toBeEnabled()
  await newGroup.click()
  await groupName.fill('Daily')
  await groups.getByRole('checkbox', { name: 'Calculator', exact: true }).check()
  await groups.getByRole('button', { name: 'Move up' }).click()
  await save.click()
  await expect(sidebarNames).toHaveText(['Daily', release])
  await expect(manage).toBeFocused()
  await expect(page.locator('.tool-group--custom').filter({ hasText: release }).locator('.nav-button')).toHaveText(['JSON', 'Code Runner'])

  await page.reload()
  await expect(sidebarNames).toHaveText(['Daily', release])
  await manage.click()
  await expect(groupName).toHaveValue('Daily')
  await groups.getByRole('button', { name: 'Delete group', exact: true }).click()
  const confirmation = page.getByRole('dialog', { name: 'Delete group', exact: true })
  await expect(confirmation.getByText('Delete the group “Daily”?')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(confirmation).toHaveCount(0)
  await expect(groupName).toHaveValue('Daily')
  await groups.getByRole('button', { name: 'Delete group', exact: true }).click()
  await confirmation.getByRole('button', { name: 'Delete group', exact: true }).click()
  await expect(groupName).toHaveValue(release)
  await save.click()
  await expect(sidebarNames).toHaveText([release])
  await expect(page.locator('.tool-nav .tool-group:not(.tool-group--custom)').getByRole('button', { name: 'Calculator', exact: true })).toBeVisible()
})

test('first launch opens Java migration at the source and scans only on request', async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'mootool-next-tauri:settings'
    const settings = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (settings.general?.legacyMigrationHintDismissed === undefined) {
      localStorage.setItem(key, JSON.stringify({ ...settings, general: { language: 'en-US', legacyMigrationHintDismissed: false } }))
    }
  })
  await page.route(/\/src\/platform\/api\/productImportApi\.ts(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const defaultDirectory = '/fixtures/home/.MooTool';
      productImportApi.getDefaultJavaSourceDirectory = async () => defaultDirectory;
      productImportApi.chooseSourceDirectory = async (directory) => {
        if (directory !== defaultDirectory) throw Error('Picker should start in the current Java directory');
        return '/fixtures/java-settings';
      };
      productImportApi.preview = async (product, directory) => {
        if (product !== 'java' || ![defaultDirectory, '/fixtures/manual Java directory'].includes(directory)) throw Error('Wrong import source');
        return {
          sourceProduct: 'java', sourceDirectory: directory, fingerprint: 'f'.repeat(64),
          target: { confirmation: 'tauri-target', locations: {
            database: '/local/data/db', quickNotes: '/local/Notes', jsonVault: '/local/JSON', images: '/local/images'
          } },
          sourceLocations: {
            database: '/external/Database/MooTool.db',
            quickNotes: '/external/Quick Notes',
            jsonVault: '/external/JSON Vault'
          },
          databaseFound: true, settingsFound: true, alreadyImported: false,
          items: { httpRequests: 1, quickNotes: 1, vaultFiles: 1 }, totalItems: 3,
          warnings: ['sourceRemainsReadOnly']
        };
      };
    ` })
  })
  await page.goto('/')
  const onboarding = page.getByRole('dialog', { name: 'Migrate Java Data' })
  await expect(onboarding).toContainText('Migration does not modify or delete the original Java data.')
  await expect(onboarding.getByRole('button', { name: 'Got it' })).toBeFocused()
  await onboarding.getByRole('button', { name: 'Open Settings', exact: true }).click()
  const settings = page.locator('.settings-page')
  await expect(settings.getByRole('button', { name: 'Data & Backup', exact: true })).toHaveAttribute('aria-current', 'page')
  const source = settings.getByRole('textbox', { name: 'Java data directory', exact: true })
  await expect(source).toBeFocused()
  await expect(source).toHaveValue('/fixtures/home/.MooTool')
  const preview = page.locator('.settings-import-preview')
  await expect(preview).toHaveCount(0)
  await settings.getByRole('button', { name: 'Scan Java data', exact: true }).click()
  await expect(preview).toContainText('/fixtures/home/.MooTool')

  await settings.getByRole('button', { name: 'Choose Java data directory', exact: true }).click()
  await expect(source).toHaveValue('/fixtures/java-settings')
  await expect(preview).toHaveCount(0)
  await source.fill('  /fixtures/manual Java directory  ')
  await source.press('Enter')
  await expect(preview).toContainText('/fixtures/manual Java directory')
  await expect(preview.locator('.settings-import-locations:not([data-destination]) dt')).toHaveText([
    'Source database', 'Quick Note source folder', 'JSON Vault source folder'
  ])
  await expect(preview.locator('.settings-import-locations:not([data-destination]) dd')).toHaveText([
    '/external/Database/MooTool.db', '/external/Quick Notes', '/external/JSON Vault'
  ])
  await preview.getByRole('button', { name: 'Back up and import' }).click()
  await expect(page.getByRole('dialog')).toContainText('Import 3 items from MooTool Java?')
  await expect(page.getByRole('dialog')).toContainText('/local/Notes')
  await expect(page.getByRole('dialog')).toContainText('/local/JSON')
  await page.keyboard.press('Escape')
  await settings.getByRole('button', { name: 'Back to workspace', exact: true }).click()
  await expect(settings).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  await expect(onboarding).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).general.legacyMigrationHintDismissed)).toBe(true)
})

for (const tray of [true, false]) {
  test('workspace close dialog respects keyboard focus and remembers only confirmed choices with tray ' + tray, async ({ page }) => {
    await page.route(/\/src\/platform\/api\/desktopApi\.ts/, async route => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        desktopApi.subscribeCloseRequested = async (listener) => {
          const close = () => listener({ canMinimizeToTray: ${tray} });
          window.addEventListener('test-close', close);
          document.body.dataset.closeReady = 'true';
          return () => window.removeEventListener('test-close', close);
        };
        desktopApi.resolveCloseRequest = async decision => {
          document.body.dataset.closeDecision = decision;
        };
      ` })
    })
    await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Win32' }))
    await page.goto('/')
    await expect(page.locator('body')).toHaveAttribute('data-close-ready', 'true')
    const opener = page.getByRole('button', { name: 'Settings', exact: true })
    await opener.focus()
    const request = () => page.evaluate(() => window.dispatchEvent(new Event('test-close')))
    const dialog = page.getByRole('dialog', { name: 'Close MooTool?' })
    const hide = dialog.getByRole('button', { name: tray ? 'Hide' : 'Minimize', exact: true })
    const preference = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).general.closeBehavior)
    await request()
    await expect(hide).toBeFocused()
    await dialog.getByRole('checkbox').check()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('body')).toHaveAttribute('data-close-decision', 'cancel')
    await expect(opener).toBeFocused()
    expect(await preference()).toBeFalsy()
    await request()
    await expect(dialog.getByRole('checkbox')).not.toBeChecked()
    await dialog.getByRole('checkbox').check()
    await hide.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('body')).toHaveAttribute('data-close-decision', 'hide')
    expect(await preference()).toBe('hide')
  })
}

test('Electron import asks before scanning configured folders and binds the chosen scope to the preview', async ({ page }) => {
  await page.route(/\/src\/platform\/api\/productImportApi\.ts(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const profile = '/fixtures/Electron Profile';
      const locations = {
        database: '/external/Data/MooToolNext.db', quickNotes: '/external/My Notes',
        jsonVault: '/fixtures/' + 'long-path-'.repeat(18) + '/JSON', images: '/external/Data/images'
      };
      let attempts = 0;
      let selections = 0;
      productImportApi.chooseSourceDirectory = async () => profile;
      productImportApi.getElectronImportLocations = async (directory) => {
        if (directory !== profile || ++selections > 1) throw Error('Invalid path');
        return locations;
      };
      productImportApi.preview = async (product, directory, approved) => {
        document.body.dataset.scans = String(++attempts);
        if (approved && attempts === 1) throw Error('Folder not mounted');
        if (approved && approved !== locations) throw Error('Different scope');
        const items = approved ? { quickNotes: 1, settings: 1 } : { settings: 1 };
        return { sourceProduct: product, sourceDirectory: directory, sourceLocations: approved,
          target: { confirmation: 'tauri-target', locations: {
            database: '/local/data/db', quickNotes: '/local/Notes', jsonVault: '/local/JSON', images: '/local/images'
          } },
          fingerprint: (approved ? 'b' : 'a').repeat(64), databaseFound: false, settingsFound: true,
          alreadyImported: false, items, totalItems: approved ? 2 : 1, warnings: approved ? ['imagesNotFound'] : [] };
      };
      productImportApi.run = async (product, directory, fingerprint, target, approved) => {
        if (product !== 'nextElectron' || directory !== profile || fingerprint !== 'b'.repeat(64) || target !== 'tauri-target' || approved !== locations) {
          throw Error('Scope did not match preview');
        }
        const items = { quickNotes: 1, settings: 1 };
        return { preview: { sourceProduct: product, sourceDirectory: directory, sourceLocations: approved,
          target: { confirmation: 'tauri-target', locations: {
            database: '/local/data/db', quickNotes: '/local/Notes', jsonVault: '/local/JSON', images: '/local/images'
          } },
          fingerprint, items, totalItems: 2, warnings: [] }, imported: items, skipped: {},
          backupPath: '/fixtures/backup', reportPath: '/fixtures/report.json' };
      };
    ` })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.settings-page').getByRole('button', { name: 'Data & Backup', exact: true }).click()
  const choose = page.getByRole('button', { name: 'Choose Electron data directory' })
  await choose.click()
  const scope = page.locator('.settings-import-scope')
  const configured = scope.getByRole('button', { name: 'Scan configured folders' })
  const selected = scope.getByRole('button', { name: 'Scan selected folder only' })
  const preview = page.locator('.settings-import-preview')
  await expect(scope.locator('dd')).toHaveText([
    '/external/Data/MooToolNext.db', '/external/My Notes', /long-path-.*\/JSON/, '/external/Data/images'
  ])
  expect(await scope.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await expect(page.locator('body')).not.toHaveAttribute('data-scans')
  await expect(preview).toHaveCount(0)
  await configured.click()
  await expect(page.locator('.settings-import-status')).toContainText('Folder not mounted')
  await selected.click()
  await expect(preview).toContainText('Safe settings')
  await expect(preview).not.toContainText('Quick notes')
  await preview.getByRole('button', { name: 'Change scan scope' }).click()
  await expect(preview).toHaveCount(0)
  await configured.click()
  await expect(preview).toContainText('/external/My Notes')
  await expect(preview).toContainText('The image source folder was not found.')
  await preview.getByRole('button', { name: 'Back up and import' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.locator('.settings-import-result')).toContainText('Quick notes imported 1')
  await choose.click()
  await expect(scope).toContainText('The Electron storage paths could not be read')
  await expect(configured).toHaveCount(0)
  await selected.click()
  await expect(preview).toContainText('Safe settings')
  await expect(preview).not.toContainText('/external/')
})

test('Electron import previews and reports restored files, history and favorites', async ({ page }) => {
  await page.route(/\/src\/platform\/api\/productImportApi\.ts(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const source = '/fixtures/electron-data';
      const fingerprint = 'a'.repeat(64);
      const preview = {
        sourceProduct: 'nextElectron', sourceDirectory: source, fingerprint,
        activeFiles: { quickNote: 'Guides/工作.md', json: 'Project/example.json' },
        target: { confirmation: 'tauri-target', locations: {
            database: '/local/data/db', quickNotes: '/local/Notes', jsonVault: '/local/JSON', images: '/local/images'
          } },
        databaseFound: true, settingsFound: true, alreadyImported: false,
        items: { settings: 1, customGroups: 2, httpRequests: 2, httpHistory: 3, quickNotes: 1, quickNoteFolders: 1,
          quickNoteAttachments: 2, toolHistory: 3, toolDrafts: 2, runtimeDrafts: 4, toolFavoriteFolders: 2, toolFavorites: 3, vaultFiles: 2, vaultFolders: 1 },
        totalItems: 29, warnings: ['workspacePreferences', 'translationPreferences', 'desktopPreferences', 'automationPreferences', 'interactionPreferences', 'shortcutConflict',
          'runtimeDrafts', 'invalidRuntimeDraft', 'httpContents', 'invalidToolDraft']
      };
      productImportApi.chooseSourceDirectory = async () => source;
      productImportApi.preview = async () => preview;
      productImportApi.openFile = async (tool, relativePath, target) => {
        if (target !== 'tauri-target') throw Error('Wrong target');
        document.body.dataset.opened = tool + ':' + relativePath;
        if (tool === 'quick-note') throw Error('Removed');
      };
      productImportApi.run = async (product, directory, expectedFingerprint, target) => {
        if (product !== 'nextElectron' || directory !== source || expectedFingerprint !== fingerprint || target !== 'tauri-target') throw Error('Wrong import source');
        return { preview, importedFiles: { json: 'Imported Next Electron-2/Project/example.json', quickNote: 'Imported Next Electron/Guides/工作.md' },
          imported: { settings: 1, customGroups: 1, httpRequests: 2, httpHistory: 1, quickNotes: 1, quickNoteFolders: 1,
          quickNoteAttachments: 2, toolHistory: 2, toolDrafts: 1, runtimeDrafts: 2, toolFavoriteFolders: 1, toolFavorites: 2, vaultFiles: 2, vaultFolders: 1 },
          skipped: { customGroups: 1, httpRequests: 0, httpHistory: 2, toolHistory: 1, toolDrafts: 1, runtimeDrafts: 2, toolFavoriteFolders: 1, toolFavorites: 1,
            vaultFiles: 0, vaultFolders: 0 },
          backupPath: '/fixtures/backup', reportPath: '/fixtures/report.json', importedVaultPath: '/fixtures/json-vault/Imported Next Electron',
          importedQuickNotePath: '/fixtures/quick-notes/Imported Next Electron' };
      };
    ` })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.locator('.settings-page')
  await settings.getByRole('button', { name: 'Data & Backup', exact: true }).click()
  await page.getByRole('button', { name: 'Choose Electron data directory' }).click()
  const preview = page.locator('.settings-import-preview')
  await expect(preview.locator('[data-destination] dd')).toHaveText(['/local/data/db', '/local/Notes', '/local/JSON', '/local/images'])
  await expect(preview.locator('.settings-import-selection dd')).toHaveText(['Project/example.json', 'Guides/工作.md'])
  await expect(preview.getByText('Custom tool groups').locator('strong')).toHaveText('2')
  await expect(preview.getByText('HTTP favorites', { exact: false }).locator('strong')).toHaveText('2')
  await expect(preview.getByText('HTTP request history', { exact: false }).locator('strong')).toHaveText('3')
  await expect(preview.getByText('Quick Note folders', { exact: false }).locator('strong')).toHaveText('1')
  await expect(preview.getByText('Quick Note attachments', { exact: false }).locator('strong')).toHaveText('2')
  await expect(preview.getByText('Tool drafts', { exact: false }).locator('strong')).toHaveText('2')
  await expect(preview.getByText('Tool history', { exact: false }).locator('strong')).toHaveText('3')
  await expect(preview.getByText('Tool favorite folders', { exact: false }).locator('strong')).toHaveText('2')
  await expect(preview.getByText('Tool favorites', { exact: false }).locator('strong')).toHaveText('3')
  await expect(preview.getByText('JSON Vault files', { exact: false }).locator('strong')).toHaveText('2')
  await expect(preview.getByText('JSON Vault folders', { exact: false }).locator('strong')).toHaveText('1')
  await expect(preview).toContainText('pane, editor, file tree, QR code and random string settings')
  await expect(preview).toContainText('The local DeepL key is preserved')
  await expect(preview).toContainText('Favorites, pinned commands and recent items are merged.')
  await expect(preview).toContainText('including headers, cookies, and bodies')
  await expect(preview).toContainText('Some tool drafts are invalid or exceed the tool’s size limit')
  await expect(preview.getByText('Runtime drafts', { exact: false }).locator('strong')).toHaveText('4')
  await expect(preview).toContainText('hiding the window with Esc')
  await expect(preview).toContainText('Local auto-pull and remote settings are preserved.')
  await expect(preview).toContainText('The local global shortcut is preserved.')
  await expect(preview).toContainText('Search and Settings will keep their local shortcuts.')
  await expect(preview).toContainText('Code drafts fill only empty editors.')
  await expect(preview).toContainText('Some runtime drafts are invalid or exceed 1,048,576 UTF-16 code units')
  await preview.getByRole('button', { name: 'Back up and import' }).click()
  const confirmation = page.getByRole('dialog')
  await expect(confirmation).toContainText('Import 29 items from MooTool Next Electron?')
  await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.locator('.settings-import-result')).toContainText('Groups imported 1 · skipped 1')
  await expect(page.locator('.settings-import-result')).toContainText('Quick notes imported 1 · skipped 0')
  await expect(page.locator('.settings-import-result')).toContainText('Quick Note attachments imported 2 · skipped 0')
  await expect(page.locator('.settings-import-result')).toContainText('Safe settings imported 1 · skipped 0')
  await expect(page.locator('.settings-import-result')).toContainText('HTTP favorites imported 2 · skipped 0')
  await expect(page.locator('.settings-import-result')).toContainText('HTTP request history imported 1 · skipped 2')
  await expect(page.locator('.settings-import-result')).toContainText('/fixtures/quick-notes/Imported Next Electron')
  await expect(page.locator('.settings-import-result')).toContainText('Tool drafts imported 1 · skipped 1')
  await expect(page.locator('.settings-import-result')).toContainText('Runtime drafts imported 2 · skipped 2')
  await expect(page.locator('.settings-import-result')).toContainText('Tool history imported 2 · skipped 1')
  await expect(page.locator('.settings-import-result')).toContainText('Tool favorite folders imported 1 · skipped 1')
  await expect(page.locator('.settings-import-result')).toContainText('Tool favorites imported 2 · skipped 1')
  await expect(page.locator('.settings-import-result')).toContainText('Imported JSON workspace folder:')
  await expect(page.locator('.settings-import-result')).toContainText('/fixtures/json-vault/Imported Next Electron')
  await expect(page.locator('.settings-import-result')).toContainText('JSON Vault files imported 2 · skipped 0')
  await expect(page.locator('.settings-import-result')).toContainText('JSON Vault folders imported 1 · skipped 0')
  await settings.getByRole('button', { name: 'Open last Quick Note' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'quick-note:Imported Next Electron/Guides/工作.md')
  await expect(settings.getByRole('alert')).toContainText('Cannot open the imported file')
  await settings.getByRole('button', { name: 'Open last JSON document' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'json:Imported Next Electron-2/Project/example.json')
})

test('workspace shortcuts resolve Electron key names and reject equivalent global combinations', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: 'en-US' },
      shortcuts: { search: 'CmdOrCtrl + Shift + Up', settings: 'Alt+Return', globalSearchEnabled: false }
    }))
  })
  await page.goto('/')
  await page.locator('.sidebar').getByRole('button', { name: 'Encode', exact: true }).click()
  const editor = page.getByRole('textbox', { name: 'Native text', exact: true })
  await editor.fill('preserve my draft')
  await editor.press('ControlOrMeta+Shift+ArrowUp')
  await expect(page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editor).toBeFocused()
  await editor.press('Alt+Enter')
  await page.locator('.settings-nav').getByRole('button', { name: 'Shortcuts' }).click()
  const panel = page.locator('.global-shortcut-settings')
  const input = panel.getByRole('textbox', { name: 'Global shortcut combination' })
  const toggle = panel.getByRole('switch')
  for (const shortcut of ['Option+Enter', 'Shift+CmdOrCtrl+ArrowUp', 'CmdOrCtrl+Alt+4']) {
    await input.fill(shortcut)
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect(panel.getByRole('alert')).toContainText('conflicts')
    await expect(toggle).toBeDisabled()
  }
  await input.fill('Ctrl + Shift + Down')
  await expect(toggle).toBeEnabled()
  await input.press('Enter')
  await expect(input).toHaveValue('Ctrl+Shift+Down')
  await page.keyboard.press('Escape')
  await expect(editor).toHaveText('preserve my draft')
})

test('workspace shortcuts use the saved combinations and Escape returns to the active tool', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: 'en-US' },
      shortcuts: {
        search: 'CommandOrControl+Space', settings: 'CommandOrControl+Shift+L',
        globalSearchEnabled: false, globalSearch: 'CommandOrControl+Shift+Space'
      }
    }))
  })
  await page.goto('/')
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).hover()
  await expect(page.getByRole('tooltip')).toHaveText(/Search · (⌘|Ctrl\+)Space/)
  await page.locator('.sidebar').getByRole('button', { name: 'Encode', exact: true }).click()
  const editor = page.getByRole('textbox', { name: 'Native text', exact: true })
  await editor.fill('Keep the workspace')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await editor.press('ControlOrMeta+K')
  await expect(palette).toHaveCount(0)
  await editor.press('ControlOrMeta+Shift+Space')
  await expect(palette).toHaveCount(0)
  await editor.press('ControlOrMeta+Space')
  await expect(palette.getByRole('combobox')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editor).toBeFocused()

  await editor.press('ControlOrMeta+Shift+L')
  const settings = page.locator('.settings-page')
  await expect(settings.getByRole('button', { name: 'Back to workspace' })).toBeFocused()
  await settings.getByRole('button', { name: 'Vault', exact: true }).click()
  const token = settings.getByLabel('Git personal token', { exact: true })
  await token.fill('test-token')
  await token.press('Escape')
  const confirmation = page.getByRole('dialog', { name: 'Confirm action' })
  await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(confirmation).toHaveCount(0)
  await expect(token).toBeFocused()
  await expect(token).toHaveValue('test-token')
  await token.press('Escape')
  await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(settings).toHaveCount(0)
  await expect(editor).toHaveText('Keep the workspace')
})

test.describe('Vault tree actions', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const titles = [...Array.from({ length: 35 }, (_, index) => 'entry-' + String(index).padStart(2, '0')), 'zz-current']
      localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
        general: { language: 'en-US' }, vault: { jsonTreeExpandMode: 'expandAll', quickNoteTreeExpandMode: 'expandAll' }
      }))
      localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify(titles.map((title, index) => ({
        id: `folder/deep/${title}.txt`, relativePath: `folder/deep/${title}.txt`, folderPath: 'folder/deep',
        title, content: title, syntax: 'text/plain', createdAt: index + 1, updatedAt: index + 1
      }))))
    })
    await page.route(/\/src\/platform\/api\/vaultApi\.ts(?:\?|$)/, async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        const notes = JSON.parse(localStorage.getItem('mootool-next-tauri:quick-notes:v1'));
        const files = new Map(notes.map(note => [note.relativePath.replace(/txt$/, 'json'), JSON.stringify({ title: note.title })]));
        const rootPath = '/fixtures/json';
        let directories = ['folder', 'folder/deep'];
        vaultApi.snapshot = async () => ({ ...browserSnapshot, rootPath, directories: [...directories],
          files: [...files.keys()].map(relativePath => ({ relativePath, sizeBytes: 24, modifiedAt: 1 })) });
        vaultApi.read = async relativePath => ({ relativePath, content: files.get(relativePath), fingerprint: files.get(relativePath), modifiedAt: 1 });
        vaultApi.save = async ({ relativePath, content, expectedFingerprint, rootDirectory }) => {
          if (rootDirectory !== rootPath || (files.get(relativePath) ?? null) !== expectedFingerprint) throw new Error('File conflict');
          files.set(relativePath, content);
          return vaultApi.read(relativePath);
        };
        vaultApi.createDirectory = async (path, root) => {
          if (root !== rootPath || directories.includes(path)) throw new Error('Folder conflict');
          directories.push(path);
          return path;
        };
        vaultApi.move = async (before, after, fingerprint, root) => {
          if (root !== rootPath || (files.get(before) ?? null) !== fingerprint) throw new Error('Wrong file');
          if (files.has(after) || directories.includes(after)) throw new Error('Name conflict');
          const remap = path => path === before || path.startsWith(before + '/') ? after + path.slice(before.length) : path;
          directories = directories.map(remap);
          for (const [path, content] of [...files]) {
            if (path === remap(path)) continue;
            files.delete(path);
            files.set(remap(path), content);
          }
          return after;
        };
        vaultApi.duplicate = async (path, destination, fingerprint, root) => {
          if (path.endsWith('entry-01.json')) throw new Error('Copy failed');
          if (files.get(path) !== fingerprint || root !== rootPath) throw new Error('Stale copy');
          files.set(destination, files.get(path));
          return vaultApi.read(destination);
        };
      ` })
    })
  })

  for (const tool of ['json', 'quick-note']) {
    test(`${tool} navigates the tree and short-window menus without changing the open document`, async ({ page }) => {
      await page.setViewportSize({ width: 1080, height: 185 })
      await page.goto('/?surface=' + tool)
      const tree = page.getByRole('tree')
      const folder = tree.locator('[data-path="folder"]')
      const deep = tree.locator('[data-path="folder/deep"]')
      const editor = page.locator(tool === 'json' ? '.json-editor .cm-content' : '.quick-note-content .cm-content')
      await expect(editor).not.toBeEmpty()
      const initial = await editor.textContent()
      await folder.press('ArrowLeft')
      await expect(deep).toHaveCount(0)
      await folder.press('ArrowRight')
      await expect(deep).toBeAttached()
      await folder.press('ArrowRight')
      await expect(deep).toBeFocused()
      await deep.press('ArrowDown')
      const file = tree.locator('[role="treeitem"]:focus')
      const path = await file.getAttribute('data-path')
      expect(path).toMatch(/^folder\/deep\/.+\.(json|txt)$/)
      const target = tree.locator(`[data-path="${path}"]`)
      await target.press('Shift+F10')
      const menu = page.getByRole('menu')
      const enabled = menu.locator('button:enabled')
      await expect(menu).toBeInViewport({ ratio: 1 })
      await expect(enabled.first()).toBeFocused()
      await page.keyboard.press('ArrowUp')
      await expect(enabled.last()).toBeFocused()
      await expect(enabled.last()).toBeInViewport()
      await page.keyboard.press('Home')
      await expect(enabled.first()).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expect(target).toBeFocused()
      await target.press('ArrowLeft')
      await expect(deep).toBeFocused()
      await expect(editor).toHaveText(initial!)
      await target.click()
      await target.press('ArrowDown')
      const second = await file.getAttribute('data-path')
      const other = tree.locator(`[data-path="${second}"]`)
      await other.click({ modifiers: ['Shift'] })
      await other.click({ button: 'right' })
      await expect(menu).toBeInViewport({ ratio: 1 })
      await expect(enabled.first()).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(enabled.nth(1)).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(other).toBeFocused()
      await expect(tree.getByRole('treeitem', { selected: true })).toHaveCount(2)
    })

    test(`${tool} restores focus, selection and the Shift anchor without reopening the file`, async ({ page }) => {
      const json = tool === 'json'
      await page.goto('/?surface=' + tool)
      const sidebar = page.locator(json ? '.json-vault' : '.quick-note-sidebar')
      if (!json) await sidebar.locator('select').selectOption('name')
      const actions = sidebar.locator('.vault-tree-actions')
      const scroll = sidebar.locator(json ? '.json-vault__files' : '.quick-note-tree-scroll')
      const buttons = actions.getByRole('button')
      const locate = actions.getByRole('button', { name: 'Locate current file' })
      const remove = actions.getByRole('button', { name: /^Delete/ })
      const tree = sidebar.getByRole('tree')
      const row = (name: string) => tree.locator(`[data-path="folder/deep/${name}.${json ? 'json' : 'txt'}"]`)
      const current = row('zz-current')
      const selected = tree.getByRole('treeitem', { selected: true })
      const editor = page.locator(json ? '.json-editor .cm-content' : '.quick-note-content .cm-content')
      await expect(buttons).toHaveCount(7)
      await expect(actions).toHaveCSS('gap', '3px')
      expect(await buttons.locator('svg').evaluateAll((icons) => icons.map(icon => [...icon.classList].at(-1)))).toEqual([
        'lucide-file-plus-corner', 'lucide-folder-plus', 'lucide-save', 'lucide-trash-2', 'lucide-git-branch', 'lucide-fold-vertical', 'lucide-locate-fixed'
      ])
      await current.click()
      await expect(editor).toContainText('zz-current')
      await scroll.evaluate((element) => { element.scrollTop = 0 })
      await expect(current).not.toBeInViewport()
      await locate.click()
      await expect(current).toBeInViewport()
      await expect(current).toBeFocused()
      await row('entry-00').click({ modifiers: ['ControlOrMeta'] })
      await expect(selected).toHaveCount(2)
      await expect(remove).toBeDisabled()
      await locate.click()
      await expect(selected).toHaveCount(1)
      await expect(current).toHaveAttribute('aria-selected', 'true')
      await expect(remove).toBeEnabled()
      await row('entry-34').click({ modifiers: ['Shift'] })
      await expect(selected).toHaveCount(2)
      await expect(current).toHaveAttribute('aria-selected', 'true')

      const draft = json ? '{"draft":true}' : 'changed note'
      await editor.fill(draft)
      await current.click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(editor).toHaveText(draft)
      const search = sidebar.getByRole('textbox')
      await search.fill('no-such-file')
      await expect(current).toHaveCount(0)
      await locate.click()
      await expect(search).toHaveValue('')
      await expect(current).toBeFocused()
      await expect(current).toBeInViewport()
      await expect(selected).toHaveCount(1)
      await expect(editor).toHaveText(draft)
      if (json) {
        await tree.locator('[data-path="folder"]').click()
        await expect(current).toHaveCount(0)
        await locate.click()
        await expect(current).toBeFocused()
        await expect(current).toBeInViewport()
        await expect(editor).toHaveText(draft)
      }
      if (!json) await actions.getByRole('button', { name: /^Save/ }).click()
      await expect(actions.locator('.vault-tree-actions__active')).toHaveCount(0)
      await page.setViewportSize({ width: 760, height: 560 })
      await expect(locate).toBeInViewport()
      const rects = await buttons.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()))
      const bounds = (await sidebar.boundingBox())!
      expect(rects.at(-1)!.top).toBeGreaterThan(rects[0].top)
      for (const [index, rect] of rects.entries()) {
        expect(rect.width).toBe(32)
        expect(rect.height).toBe(32)
        expect(rect.right).toBeLessThanOrEqual(bounds.x + bounds.width)
        if (index === 0) continue
        const previous = rects[index - 1]
        if (rect.top === previous.top) expect(rect.left - previous.right).toBe(3)
        else {
          expect(rect.left).toBe(rects[0].left)
          expect(rect.top - previous.bottom).toBe(3)
        }
      }
    })
  }

  test('JSON creates nested entries, retries a conflict and moves the open draft without changing its name', async ({ page }) => {
    await page.goto('/?surface=json')
    const sidebar = page.locator('.json-vault')
    const dialog = page.getByRole('dialog')
    const field = dialog.getByRole('textbox')
    const editor = page.locator('.json-editor .cm-content')
    const row = (path: string) => sidebar.locator(`[data-path="${path}"]`)
    const save = dialog.getByRole('button', { name: 'Save', exact: true })
    const create = dialog.getByRole('button', { name: 'Create', exact: true })
    const folder = dialog.getByRole('combobox', { name: 'Destination folder' })
    async function more(label: string) {
      await sidebar.locator('summary').click()
      await sidebar.locator('.json-vault-more').getByRole('button', { name: label, exact: true }).click()
    }
    await expect(editor).toContainText('entry-00')
    await sidebar.getByRole('button', { name: 'New folder', exact: true }).click()
    await expect(field).toHaveValue('folder/deep/New folder')
    await field.fill('   ')
    await expect(create).toBeDisabled()
    await field.fill('folder/deep')
    await create.click()
    await expect(dialog.getByRole('alert')).toHaveText('Folder conflict')
    await expect(field).toHaveValue('folder/deep')
    await field.fill('folder/deep/Archive')
    await field.press('Enter')
    await expect(row('folder/deep/Archive')).toHaveAttribute('aria-selected', 'true')
    await sidebar.getByRole('button', { name: 'New snippet', exact: true }).click()
    await expect(field).toHaveValue('folder/deep/Archive/snippet.json')
    await field.fill('../outside')
    await create.click()
    await expect(dialog.getByRole('alert')).toContainText('valid relative path')
    await field.fill('folder/deep/Archive/sample')
    await create.click()
    await expect(row('folder/deep/Archive/sample.json')).toHaveAttribute('aria-selected', 'true')
    await editor.fill('{"unfinished":')
    await more('Rename')
    await expect(field).toHaveValue('sample')
    await field.fill('draft.json')
    await save.click()
    await expect(row('folder/deep/Archive/draft.json')).toHaveAttribute('aria-selected', 'true')
    await expect(editor).toHaveText('{"unfinished":')

    await row('folder/deep/Archive').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Move', exact: true }).click()
    await expect(folder).toHaveValue('folder/deep')
    await expect(folder.locator('option')).toHaveText(['Vault root', 'folder', 'folder/deep'])
    await folder.selectOption('')
    await save.click()
    await expect(row('Archive/draft.json')).toBeVisible()
    await expect(page.locator('.json-statusbar [title="Archive/draft.json"]')).toBeVisible()
    await expect(editor).toHaveText('{"unfinished":')
    await sidebar.getByRole('button', { name: 'Locate current file' }).click()
    await more('Move')
    await expect(folder).toHaveValue('Archive')
    await folder.selectOption('folder/deep')
    await save.click()
    await expect(row('folder/deep/draft.json')).toHaveAttribute('aria-selected', 'true')
    await more('Rename')
    await field.fill('entry-00')
    await save.click()
    await expect(dialog.getByRole('alert')).toHaveText('Name conflict')
    await expect(field).toHaveValue('entry-00')
    await page.keyboard.press('Escape')
    await expect(editor).toHaveText('{"unfinished":')
    await expect(sidebar.locator('.json-vault__dirty')).toHaveCount(0)
    await row('folder/deep/entry-00.json').click()
    await expect(editor).toContainText('entry-00')
    await row('folder/deep/draft.json').click()
    await expect(editor).toHaveText('{"unfinished":')
  })

  test('JSON batch copy saves the latest draft and continues after a failed file', async ({ page }) => {
    await page.goto('/?surface=json')
    const editor = page.locator('.json-editor .cm-content')
    await expect(editor).toContainText('entry-00')
    await editor.fill('{"saved":true}')
    for (const index of [1, 2]) {
      await page.locator(`[data-path="folder/deep/entry-0${index}.json"]`).click({ modifiers: ['ControlOrMeta'] })
    }
    await page.locator('.json-vault-more summary').click()
    await page.getByRole('button', { name: 'Duplicate snippet', exact: true }).click()
    await expect(page.locator('[data-path="folder/deep/entry-02 Copy.json"]')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText(/entry-01.json: Copy failed/)).toBeVisible()
    await expect(page.locator('[data-path="folder/deep/entry-01 Copy.json"]')).toHaveCount(0)
    await page.locator('[data-path="folder/deep/entry-00 Copy.json"]').click()
    await expect(editor).toHaveText('{"saved":true}')
  })

  test('JSON Vault more actions close on outside pointer, focus change, Escape and action', async ({ page }) => {
    await page.goto('/?surface=json')
    const more = page.locator('.json-vault-more')
    const summary = more.locator('summary')
    const refresh = more.getByRole('button', { name: 'Refresh Vault' })
    await expect(page.locator('.json-vault__file--active')).toBeVisible()
    for (const outside of ['.json-vault__files', '.json-editor .cm-content']) {
      await summary.click()
      await expect(more).toHaveJSProperty('open', true)
      await page.locator(outside).click({ position: { x: 2, y: 2 } })
      await expect(more).toHaveJSProperty('open', false)
    }
    await summary.click()
    await expect(more.getByRole('button', { name: 'Move', exact: true })).toBeEnabled()
    await expect(more.getByRole('button', { name: 'Duplicate snippet' })).toBeEnabled()
    await refresh.focus()
    await page.keyboard.press('Escape')
    await expect(more).toHaveJSProperty('open', false)
    await expect(summary).toBeFocused()
    await summary.click()
    await more.getByRole('button', { name: 'Open Vault in file manager' }).focus()
    await page.keyboard.press('Tab')
    await expect(more).toHaveJSProperty('open', false)
    await summary.click()
    await refresh.click()
    await expect(more).toHaveJSProperty('open', false)
  })
})

test('JSON filename prompts keep their draft and keyboard focus inside the dialog', async ({ page }) => {
  await page.route(/\/src\/platform\/api\/vaultApi\.ts(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const files = new Map([['existing.json', '{}']]);
      vaultApi.snapshot = async () => ({ ...browserSnapshot, rootPath: '/fixtures/json',
        files: [...files.keys()].map(relativePath => ({ relativePath, sizeBytes: 2, modifiedAt: 1 })) });
      vaultApi.read = async relativePath => ({ relativePath, content: files.get(relativePath), fingerprint: relativePath, modifiedAt: 1 });
      vaultApi.save = async ({ relativePath, content }) => { files.set(relativePath, content); return vaultApi.read(relativePath); };
    ` })
  })
  await page.goto('/')
  await page.locator('.tool-nav').getByRole('button', { name: 'JSON', exact: true }).click()
  await expect(page.locator('.json-vault__file--active')).toHaveAttribute('data-path', 'existing.json')
  const opener = page.locator('.json-vault__actions').getByRole('button', { name: 'New snippet', exact: true })
  await opener.click()
  const prompt = page.getByRole('dialog', { name: 'New snippet', exact: true })
  const name = prompt.getByRole('textbox', { name: 'File name or relative path' })
  const confirm = prompt.getByRole('button', { name: 'Create', exact: true })
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('snippet.json')
  await name.fill('keep-this-draft.json')
  await page.keyboard.press('Tab')
  await expect(prompt.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(confirm).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(prompt.getByRole('button', { name: 'Close New snippet' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(confirm).toBeFocused()
  await page.mouse.click(12, 80)
  await expect(name).toHaveValue('keep-this-draft.json')
  await name.press('ControlOrMeta+K')
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(prompt).toHaveCount(0)
  await expect(opener).toBeFocused()
  await expect(page.locator('.json-vault__file--active')).toHaveAttribute('data-path', 'existing.json')

  await opener.click()
  await name.fill('created-from-keyboard.json')
  await name.press('Enter')
  await expect(prompt).toHaveCount(0)
  await expect(page.locator('.json-vault__file--active')).toHaveAttribute('data-path', 'created-from-keyboard.json')

  await expect(opener).toBeEnabled()
  await opener.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await name.fill('first-of-two.json')
  await name.press('Enter')
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('snippet.json')
  await page.keyboard.press('Escape')
  await expect(prompt).toHaveCount(0)
  await expect(page.locator('.json-vault__file--active')).toHaveAttribute('data-path', 'first-of-two.json')
})

test.describe('Quick Note file operations', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('mootool-next-tauri:quick-notes:v1')) return
      localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
        general: { language: 'en-US' }, vault: { quickNoteTreeExpandMode: 'expandAll' }
      }))
      localStorage.setItem('mootool-next-tauri:quick-note-folders:v1', JSON.stringify(
        ['Work', 'Work/Deep', 'Inbox'].map((path) => ({ path, createdAt: 1, updatedAt: 1 }))
      ))
      localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify(
        ['Work/Deep/A.md', 'Work/Deep/B.md', 'Inbox/Report.md'].map((path, index) => ({
          id: path, relativePath: path, folderPath: path.slice(0, path.lastIndexOf('/')),
          title: path.split('/').at(-1)!.slice(0, -3), content: 'Body ' + index,
          createdAt: index + 1, updatedAt: index + 1, syntax: 'text/markdown'
        }))
      ))
    })
    await page.goto('/?surface=quick-note')
    await page.locator('[data-path="Work/Deep/A.md"]').click()
  })

  test('keeps Quick Note actions accessible at all four Electron toolbar widths', async ({ page }) => {
    const toolbar = page.locator('.quick-note-toolbar')
    await toolbar.getByRole('button', { name: 'Hide notes sidebar' }).click()
    const more = toolbar.getByRole('button', { name: 'More actions' })
    const panel = page.getByRole('dialog', { name: 'More actions' })
    for (const [width, size] of [[930, 'full'], [580, 'compact'], [398, 'small'], [336, 'tiny']] as const) {
      await page.setViewportSize({ width, height: 400 })
      await expect(toolbar).toHaveAttribute('data-size', size)
      await expect.poll(() => toolbar.evaluate(el => el.scrollWidth <= el.clientWidth && el.offsetHeight <= 52)).toBe(true)
      await expect(toolbar.getByRole('button', { name: 'Quick replace', exact: true })).toHaveCount(size === 'tiny' ? 0 : 1)
      if (size === 'full') {
        await expect(toolbar.getByRole('button', { name: 'Add attachment' })).toBeVisible()
        continue
      }
      await more.click()
      await expect(panel).toBeInViewport({ ratio: 1 })
      await expect(panel.getByRole('button', { name: 'Add attachment' })).toBeVisible()
      await expect(panel.getByRole('spinbutton', { name: 'Font size' })).toBeVisible()
      await expect((size === 'compact' ? toolbar : panel).getByRole('combobox', { name: 'Syntax' })).toBeVisible()
      if (size === 'tiny') {
        await panel.getByRole('button', { name: 'Quick replace', exact: true }).click()
        await expect(page.locator('.quick-replace-panel')).toBeVisible()
        await expect(panel).toHaveCount(0)
      } else {
        await page.keyboard.press('Escape')
        await expect(more).toBeFocused()
      }
    }
  })

  test('preserves imported note styles and fractional line spacing when editing', async ({ page }) => {
    const key = 'mootool-next-tauri:quick-notes:v1'
    await page.evaluate(key => {
      const notes = JSON.parse(localStorage.getItem(key)!)
      Object.assign(notes[0], { style: 'paper', pinned: true, fontSize: 19, lineSpacing: 1.5 })
      localStorage.setItem(key, JSON.stringify(notes))
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: JSON.stringify(notes) }))
    }, key)
    await expect(page.locator('.quick-note-line-spacing')).toHaveValue('1.5')
    await page.locator('.quick-note-content .cm-content').fill('Edited')
    await expect.poll(() => page.evaluate(key =>
      JSON.parse(localStorage.getItem(key)!).find((item: { id: string }) => item.id === 'Work/Deep/A.md'), key)
    ).toMatchObject({ content: 'Edited', style: 'paper', fontSize: 19, lineSpacing: 1.5, pinned: true })
  })

  test('checks the active note before importing UTF-16 text', async ({ page }) => {
    const editor = page.locator('.quick-note-content .cm-content')
    const choose = async () => {
      await page.getByRole('button', { name: 'More actions' }).click()
      const picker = page.waitForEvent('filechooser')
      await page.getByRole('dialog', { name: 'More actions' }).getByRole('button', { name: 'Import', exact: true }).click()
      return picker
    }
    const file = { name: 'sample.md', mimeType: 'text/markdown', buffer: Buffer.from('\ufeff# 你好', 'utf16le') }
    const pending = await choose()
    expect(await pending.element().getAttribute('accept')).toContain('.md')
    await page.locator('[data-path="Work/Deep/B.md"]').click()
    await expect(editor).toHaveText('Body 1')
    await pending.setFiles(file)
    await expect(page.getByText(/The note changed while choosing a file/)).toBeVisible()
    await expect(editor).toHaveText('Body 1')
    await (await choose()).setFiles(file)
    await expect(editor).toHaveText('# 你好')
  })

  test('imports duplicate Markdown files directly to numbered paths without changing the original', async ({ page }) => {
    for (const index of [2, 3]) {
      await page.getByRole('button', { name: 'More actions' }).click()
      const picker = page.waitForEvent('filechooser')
      await page.getByRole('dialog', { name: 'More actions' }).getByRole('button', { name: 'Import', exact: true }).click()
      await (await picker).setFiles({ name: 'A.md', mimeType: 'text/markdown', buffer: Buffer.from('# Copy ' + index) })
      await expect(page.locator(`[data-path="Work/Deep/A (${index}).md"]`)).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('.quick-note-content .cm-content')).toHaveText('# Copy ' + index)
    }
    await page.locator('[data-path="Work/Deep/A.md"]').click()
    await expect(page.locator('.quick-note-content .cm-content')).toHaveText('Body 0')
    await expect(page.locator('[data-path$=".txt"]')).toHaveCount(0)
  })

  test('retries folder creation in place and deletes only the chosen subtree', async ({ page }) => {
    await page.locator('[data-path="Work"]').click()
    await page.getByRole('button', { name: 'New folder' }).click()
    const create = page.getByRole('dialog', { name: 'New folder' })
    const name = create.getByRole('textbox')
    await name.fill('Deep')
    await name.press('Enter')
    await expect(create.getByRole('alert')).toContainText('already exists')
    await expect(name).toHaveValue('Deep')
    await name.fill('Other')
    await name.press('Enter')
    await expect(page.locator('[data-path="Work/Other"]')).toBeVisible()
    await page.locator('[data-path="Work/Deep"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    const confirm = page.getByRole('dialog', { name: 'Delete' })
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await expect(confirm).toContainText('Work/Deep')
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.locator('[data-path="Work/Deep"]')).toHaveCount(0)
    await expect(page.locator('[data-path="Work/Other"]')).toBeVisible()
    await expect(page.locator('.quick-note-content .cm-content')).toHaveText('Body 2')
  })

  test('saves the current draft and deletes only the other note selected by context menu', async ({ page }) => {
    const editor = page.locator('.quick-note-content .cm-content')
    await editor.fill('Unsaved work in A')
    const other = page.locator('[data-path="Work/Deep/B.md"]')
    await other.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    const confirm = page.getByRole('dialog', { name: 'Delete' })
    await expect(confirm).toContainText('Delete “B”')
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(other).toHaveCount(0)
    await page.reload()
    await page.locator('[data-path="Work/Deep/A.md"]').click()
    await expect(editor).toHaveText('Unsaved work in A')
    await expect(other).toHaveCount(0)
    await expect(page.locator('[data-path="Inbox/Report.md"]')).toBeVisible()
  })

  test('dismisses a pending deletion when the workspace switches', async ({ page }) => {
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: 'Delete' })
    await expect(confirm).toContainText('Delete “A”')
    await page.evaluate(async () => {
      const { settingsApi } = await import('/src/platform/api/settingsApi.ts')
      const settings = await settingsApi.get()
      await settingsApi.update({ ...settings, vault: { ...settings.vault, quickNotePath: '/other' } })
    })
    await expect(confirm).toHaveCount(0)
    await expect(page.locator('[data-path="Work/Deep/A.md"]')).toBeVisible()
  })

  test('rejects a stale deletion before the file watcher reports the change', async ({ page }) => {
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: 'Delete' })
    await expect(confirm).toBeVisible()
    await page.evaluate(() => {
      const key = 'mootool-next-tauri:quick-notes:v1'
      const notes = JSON.parse(localStorage.getItem(key)!)
      notes[0].content = 'Replaced externally'
      localStorage.setItem(key, JSON.stringify(notes))
    })
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.locator('.quick-note-content .cm-content')).toHaveText('Replaced externally')
    await expect(page.locator('[data-path="Work/Deep/A.md"]')).toBeVisible()
  })

  test('exports the saved path after a syntax change and handles cancellation', async ({ page }) => {
    await page.evaluate(async module => {
      const { localDataApi } = await import(module)
      localDataApi.exportNotes = async (paths: string[], workspace: string) => {
        sessionStorage.setItem('export-request', JSON.stringify({ paths, workspace }))
        return null
      }
    }, '/src/platform/api/localDataApi.ts')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole('combobox', { name: 'Syntax' }).selectOption('application/json')
    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('dialog', { name: 'More actions' }).getByRole('button', { name: 'Export', exact: true }).click()
    await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('export-request') ?? 'null')))
      .toEqual({ paths: ['Work/Deep/A.json'], workspace: '/quick-notes' })
    await expect(page.getByText('Exported 1 files')).toHaveCount(0)
    await expect(page.locator('[data-path="Work/Deep/A.json"]')).toHaveAttribute('aria-selected', 'true')
  })

  test('routes queued note imports to their own workspace without losing edits', async ({ page }) => {
    const editor = page.locator('.quick-note-content .cm-content')
    await expect(editor).toHaveText('Body 0')
    await page.evaluate(async path => {
      const { queuePreviewFileImport } = await import(path)
      queuePreviewFileImport('quick-note', { rootDirectory: '/other', relativePath: 'Work/Deep/B.md' })
    }, '/src/platform/api/externalFilesApi.ts')
    await expect.poll(() => page.evaluate(() => localStorage.getItem(
      'mootool-next-tauri:vault-selection:' + JSON.stringify(['quickNote', '/other'])
    ))).toBe('Work/Deep/B.md')
    await expect(editor).toHaveText('Body 0')
    await editor.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' saved')
    await page.evaluate(async path => {
      const { queuePreviewFileImport } = await import(path)
      queuePreviewFileImport('quick-note', { rootDirectory: '/quick-notes', relativePath: 'Inbox/Report.md' })
      queuePreviewFileImport('quick-note', { rootDirectory: '/quick-notes', relativePath: 'Work/Deep/B.md' })
    }, '/src/platform/api/externalFilesApi.ts')
    await expect(editor).toHaveText('Body 1')
    await page.locator('[data-path="Work/Deep/A.md"]').click()
    await expect(editor).toHaveText('Body 0 saved')
  })

  test('uses a single toolbar and saves the selected swatch and editor settings with the note', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const toolbar = page.locator('.quick-note-toolbar')
    const color = toolbar.getByRole('button', { name: 'Note color' })
    const panel = page.getByRole('menu', { name: 'Note color' })
    const row = page.locator('[data-path="Work/Deep/A.md"]')
    await expect(toolbar).toHaveCSS('height', '51px')
    await expect(page.locator('.quick-note-content')).toHaveCSS('height', '821px')
    expect(await toolbar.evaluate((bar) => bar.scrollWidth - bar.clientWidth)).toBe(0)
    await expect(toolbar.getByRole('tab')).toHaveCount(3)
    await expect(toolbar.getByRole('tab', { selected: true })).toHaveAccessibleName('Editor')
    await color.click()
    await expect(panel.getByRole('menuitemradio')).toHaveCount(7)
    await expect(panel.getByRole('menuitemradio', { checked: true })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(color).toHaveAttribute('data-color', 'blue')
    await expect(color).toBeFocused()
    await toolbar.locator('.quick-note-font-select').selectOption('Georgia')
    await toolbar.getByRole('spinbutton', { name: 'Font size' }).fill('18')
    await toolbar.getByRole('combobox', { name: 'Line spacing' }).selectOption('1.4')
    const scroller = page.locator('.quick-note-content .cm-scroller')
    await expect(scroller).toHaveCSS('font-size', '18px')
    await expect(scroller).toHaveCSS('font-family', /^Georgia,/)
    await expect(scroller).toHaveCSS('line-height', '41.58px')
    await expect(row.locator('span').last()).toHaveCSS('color', 'rgb(79, 131, 204)')
    await color.click()
    await expect(panel.getByRole('menuitemradio', { name: 'Blue' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(color).toBeFocused()
    await expect(panel).toHaveCount(0)
    await page.locator('[data-path="Work/Deep/B.md"]').click()
    await expect(color).toHaveAttribute('data-color', 'default')
    await row.click()
    await expect(color).toHaveAttribute('data-color', 'blue')
    await expect(scroller).toHaveCSS('font-family', /^Georgia,/)
    await expect(scroller).toHaveCSS('line-height', '41.58px')
    await expect(toolbar.getByRole('spinbutton')).toHaveValue('18')
    await expect(toolbar.getByRole('combobox', { name: 'Line spacing' })).toHaveValue('1.4')
    await page.locator('[data-path="Inbox"]').click()
    await expect(color).toBeDisabled()
    await expect(page.locator('.quick-note-statusbar span').first()).toHaveText('Inbox')
  })

  test('navigates and replaces from the two-row search bar without losing keyboard focus', async ({ page }) => {
    const editor = page.locator('.quick-note-content .cm-content')
    await editor.fill('cat CAT catalog cat')
    await editor.press('Home')
    await editor.press('ControlOrMeta+f')
    const bar = page.locator('.quick-note-find')
    const find = bar.getByRole('textbox', { name: 'Find', exact: true })
    await expect(find).toBeFocused()
    await expect(bar.locator('.find-replace-bar__row')).toHaveCount(2)
    await page.setViewportSize({ width: 600, height: 700 })
    expect(await bar.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
    const next = bar.getByRole('button', { name: 'Next occurrence' })
    await expect(next).toBeDisabled()
    await expect(next).toHaveCSS('width', '30px')
    await expect(bar.locator('.lucide-circle-x')).toBeVisible()
    await next.hover()
    await expect(page.getByRole('tooltip')).toHaveText('Next occurrence')
    await expect(find).toBeFocused()
    await find.hover()
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await find.fill('cat')
    await expect(bar.getByText('Found: 4')).toBeVisible()
    await bar.getByRole('checkbox', { name: 'Whole word' }).check()
    await expect(bar.getByText('Found: 3')).toBeVisible()
    await find.press('Enter')
    await expect(find).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(find).toBeFocused()
    const replace = bar.getByRole('textbox', { name: 'Replace with' })
    await replace.fill('dog')
    await replace.press('Enter')
    await expect(editor).toHaveText('cat dog catalog cat')
    await expect(bar.getByText('Replaced: 1')).toBeVisible()
    await expect(replace).toBeFocused()
    await replace.press('ControlOrMeta+f')
    await expect(find).toBeFocused()
    await expect.poll(() => find.evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart!, input.selectionEnd!))).toBe('cat')
    await bar.getByRole('checkbox', { name: 'Use regex' }).check()
    await find.fill('c.t')
    await bar.getByRole('button', { name: 'Replace all' }).click()
    await expect(editor).toHaveText('dog dog catalog dog')
    await expect(bar.getByText('Replaced: 2')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(bar).toHaveCount(0)
    await expect(editor).toBeFocused()
  })

  test('switches grammars in place and undoes a Java format in a single step', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const syntax = page.locator('.quick-note-syntax')
    const editor = page.locator('.quick-note-content .cm-content')
    const source = 'class Demo{int x=1;}'
    await editor.fill(source)
    await syntax.selectOption('text/java')
    await expect(editor).toHaveAttribute('data-language', 'java')
    const format = page.locator('.quick-note-toolbar').getByRole('button', { name: 'Format', exact: true })
    await format.click()
    await expect(editor.locator('.cm-line')).toHaveText(['class Demo {', '', 'int x = 1;', '}'])
    await syntax.selectOption('text/plain')
    await expect(page.locator('.quick-note-content .cm-foldGutter')).toHaveCount(0)
    await editor.press('ControlOrMeta+z')
    await expect(editor).toHaveText(source)
    await syntax.selectOption('text/java')
    await editor.fill('class {')
    await format.click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(editor).toHaveText('class {')
  })

  test('undo after switching notes never restores text from the previous file', async ({ page }) => {
    const editor = page.locator('.quick-note-content .cm-content')
    await expect(editor).toHaveText('Body 0')
    await page.locator('[data-path="Work/Deep/B.md"]').click()
    await expect(editor).toHaveText('Body 1')
    await editor.press('ControlOrMeta+z')
    await expect(editor).toHaveText('Body 1')
    await editor.press('End')
    await editor.pressSequentially(' local')
    await editor.press('ControlOrMeta+z')
    await expect(editor).toHaveText('Body 1')
    await editor.press('ControlOrMeta+z')
    await expect(editor).toHaveText('Body 1')
  })

  test('Alt-drag edits a column across lines and undo restores the entire selection', async ({ page }) => {
    const editor = page.locator('.quick-note-content .cm-content')
    await editor.fill('aaa\naaa\naaa')
    const lines = editor.locator('.cm-line')
    await expect(lines).toHaveCount(3)
    const points = await lines.evaluateAll((nodes) => nodes.map((node) => {
      const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode()!
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, 1)
      const box = range.getBoundingClientRect()
      return { x: box.right, y: box.y + box.height / 2, width: box.width }
    }))
    await page.keyboard.down('Alt')
    await page.mouse.move(points[0].x, points[0].y)
    await page.mouse.down()
    await page.mouse.move(points[2].x + points[2].width, points[2].y, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await page.keyboard.press('x')
    await expect(lines).toHaveText(['axa', 'axa', 'axa'])
    await editor.press('ControlOrMeta+z')
    await expect(lines).toHaveText(['aaa', 'aaa', 'aaa'])
  })

  test('restores the selection after Markdown preview and deletes a line with the editor shortcut', async ({ page }) => {
    const editor = page.locator('.quick-note-content .cm-content')
    await editor.fill('one\ntwo\nthree')
    await editor.press('ControlOrMeta+Home')
    await editor.press('ArrowDown')
    await editor.press('Home')
    await editor.press('Shift+End')
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('two')
    await page.getByRole('tab', { name: 'Preview', exact: true }).click()
    await page.getByRole('tab', { name: 'Editor', exact: true }).click()
    await editor.focus()
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('two')
    await editor.press('ControlOrMeta+d')
    await expect(editor.locator('.cm-line')).toHaveText(['one', 'three'])
    await editor.press('ControlOrMeta+z')
    await expect(editor.locator('.cm-line')).toHaveText(['one', 'two', 'three'])
  })

  test('keeps undo and highlights while switching wrap and split mode', async ({ page }) => {
    const editor = page.locator('.quick-note-content .cm-content')
    await editor.press('ControlOrMeta+a')
    await editor.pressSequentially('apple apple')
    await editor.evaluate((node) => { node.dataset.originalEditor = 'true' })
    await page.getByRole('button', { name: 'Find & replace', exact: true }).click()
    await page.getByRole('textbox', { name: 'Find', exact: true }).fill('apple')
    await expect(editor.locator('.cm-searchMatch')).toHaveCount(2)
    await expect(editor.locator('.cm-searchMatch').first()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await page.getByRole('button', { name: 'Disable line wrapping' }).click()
    await expect(editor).not.toHaveClass(/cm-lineWrapping/)
    await page.getByRole('tab', { name: 'Split' }).click()
    await expect(page.locator('.quick-note-preview')).toContainText('apple apple')
    await expect(editor.locator('.cm-searchMatch')).toHaveCount(2)
    await page.getByRole('tab', { name: 'Editor' }).click()
    await page.locator('.quick-note-find').getByRole('button', { name: 'Close', exact: true }).click()
    await expect(editor.locator('.cm-searchMatch')).toHaveCount(0)
    await expect(editor).toHaveAttribute('data-original-editor', 'true')
    await editor.press('ControlOrMeta+z')
    await expect(editor).toHaveText('Body 0')
  })

  test('keeps title editing and file actions accessible from the overflow in a narrow window', async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 })
    const more = page.getByRole('button', { name: 'More actions' })
    const actions = page.getByRole('dialog', { name: 'More actions' })
    await expect(more).toBeInViewport({ ratio: 1 })
    await more.click()
    await expect(actions.getByRole('spinbutton', { name: 'Font size' })).toBeVisible()
    const title = actions.getByRole('textbox', { name: 'Note title' })
    await expect(title).toHaveValue('A')
    await expect(title).toBeFocused()
    await expect(actions).toBeInViewport({ ratio: 1 })
    for (const name of ['Import', 'Export', 'Duplicate', 'Document information', 'Bold', 'Italic', 'Inline code']) {
      await expect(actions.getByRole('button', { name, exact: true })).toBeEnabled()
    }
    await title.fill('New title')
    await title.press('Enter')
    await expect(more).toBeFocused()
    await expect(page.locator('[data-path="Work/Deep/A.md"]')).toHaveText('New title')
    await more.click()
    await page.locator('.quick-note-content .cm-content').click({ position: { x: 12, y: 12 } })
    await expect(actions).toHaveCount(0)
  })

  test('keeps the draft on conflict and follows the actual path after rename, move and reload', async ({ page }) => {
    const row = (path: string) => page.locator(`[data-path="${path}"]`)
    const dialog = page.getByRole('dialog')
    const title = page.getByRole('treeitem', { selected: true })
    const editor = page.locator('.quick-note-content .cm-content')
    await editor.fill('Edited before rename')
    await row('Work/Deep/A.md').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const name = dialog.getByRole('textbox')
    await name.fill('B')
    await name.press('Enter')
    await expect(dialog.getByRole('alert')).toContainText('already exists')
    await expect(name).toHaveValue('B')
    await name.fill('Report')
    await name.press('Enter')
    await expect(row('Work/Deep/A.md')).toHaveCount(0)
    await expect(row('Work/Deep/Report.md')).toHaveAttribute('aria-selected', 'true')
    await expect(title).toHaveText('Report')
    await row('Work/Deep/Report.md').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Move' }).click()
    await dialog.getByRole('combobox').selectOption('Inbox')
    await dialog.getByRole('button', { name: 'Apply' }).click()
    await expect(row('Work/Deep/Report.md')).toHaveCount(0)
    await expect(row('Inbox/Report (2).md')).toHaveAttribute('aria-selected', 'true')
    await expect(editor).toHaveText('Edited before rename')
    await editor.fill('Edited after move')
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:quick-notes:v1')!)
      .map((note: { id: string; content: string }) => [note.id, note.content]).sort())).toEqual([
      ['Inbox/Report (2).md', 'Edited after move'], ['Inbox/Report.md', 'Body 2'], ['Work/Deep/B.md', 'Body 1']
    ])
    await page.reload()
    await expect(row('Inbox/Report (2).md')).toHaveAttribute('aria-selected', 'true')
    await expect(editor).toHaveText('Edited after move')
  })

  test('autosaving a syntax change keeps the current editor focused and undoable at the new path', async ({ page }) => {
    const time = new Date('2025-06-15T08:30:00Z')
    await page.clock.install({ time })
    await page.clock.pauseAt(new Date(time.getTime() + 60_000))
    const editor = page.locator('.quick-note-content .cm-content')
    await editor.fill('Updated text')
    await page.getByRole('combobox', { name: 'Syntax', exact: true }).selectOption('text/plain')
    await editor.focus()
    await page.clock.runFor(500)
    await expect(page.locator('[data-path="Work/Deep/A.txt"]')).toHaveAttribute('aria-selected', 'true')
    await expect(editor).toBeFocused()
    await page.keyboard.press('ControlOrMeta+z')
    await expect(editor).toHaveText('Body 0')
  })

  test('uses the new extension if autosave runs inside the rename dialog', async ({ page }) => {
    const time = new Date('2025-06-15T08:30:00Z')
    await page.clock.install({ time })
    await page.clock.pauseAt(new Date(time.getTime() + 60_000))
    await page.getByRole('combobox', { name: 'Syntax', exact: true }).selectOption('text/plain')
    await page.locator('[data-path="Work/Deep/A.md"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const name = page.getByRole('dialog').getByRole('textbox')
    await name.fill('Updated')
    await page.clock.runFor(500)
    await expect(page.locator('[data-path="Work/Deep/A.txt"]')).toHaveAttribute('aria-selected', 'true')
    await name.press('Enter')
    await expect(page.locator('[data-path="Work/Deep/Updated.txt"]')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.quick-note-content .cm-content')).toHaveText('Body 0')
  })

  test('keeps the current selection when a draft cannot be saved before switching folders', async ({ page }) => {
    await page.evaluate(() => {
      const key = 'mootool-next-tauri:quick-notes:v1'
      const notes = JSON.parse(localStorage.getItem(key)!)
      notes.find((note: { title: string }) => note.title === 'A').content = 'Edited outside'
      localStorage.setItem(key, JSON.stringify(notes))
    })
    const editor = page.locator('.quick-note-content .cm-content')
    await editor.fill('Unsaved here')
    await page.locator('[data-path="Inbox"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await expect(page.getByRole('alert')).toContainText('Autosave is paused')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('[data-path="Work/Deep/A.md"]')).toHaveAttribute('aria-selected', 'true')
    await expect(editor).toHaveText('Unsaved here')
  })

  test('restores the last file after selecting and renaming its parent folder', async ({ page }) => {
    const editor = page.locator('.quick-note-content .cm-content')
    await page.locator('[data-path="Work/Deep/B.md"]').click()
    await expect(editor).toHaveText('Body 1')
    const parent = page.locator('[data-path="Work/Deep"]')
    await parent.click()
    await parent.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const field = page.getByRole('dialog').getByRole('textbox')
    await field.fill('Archive')
    await field.press('Enter')
    await expect(page.locator('[data-path="Work/Archive"]')).toHaveAttribute('aria-selected', 'true')
    await page.reload()
    await expect(editor).toHaveText('Body 1')
    await expect(page.locator('[data-path="Work/Archive/B.md"]')).toHaveAttribute('aria-selected', 'true')
  })

  test('keeps the open note when dragging an ancestor and refuses a folder collision', async ({ page }) => {
    const row = (path: string) => page.locator(`[data-path="${path}"]`)
    const editor = page.locator('.quick-note-content .cm-content')
    await editor.fill('Draft in nested note')
    await row('Work').dragTo(row('Inbox'))
    await expect(row('Inbox/Work/Deep/A.md')).toHaveAttribute('aria-selected', 'true')
    await expect(row('Work')).toHaveCount(0)
    await expect(editor).toHaveText('Draft in nested note')
    await row('Inbox/Work').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Move' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').selectOption('')
    await dialog.getByRole('button', { name: 'Apply' }).click()
    await expect(row('Work')).toHaveAttribute('aria-selected', 'true')
    await row('Work').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await dialog.getByRole('textbox').fill('Inbox')
    await dialog.getByRole('textbox').press('Enter')
    await expect(dialog.getByRole('alert')).toContainText('already exists')
    await page.keyboard.press('Escape')
    await row('Work/Deep/A.md').click()
    await expect(editor).toHaveText('Draft in nested note')
  })

  test('continues a batch after a failed copy and numbers subsequent copies', async ({ page }) => {
    await page.evaluate(() => {
      const key = 'mootool-next-tauri:quick-notes:v1'
      const notes = JSON.parse(localStorage.getItem(key)!)
      notes.find((note: { title: string }) => note.title === 'B').title = 'B'.repeat(180)
      localStorage.setItem(key, JSON.stringify(notes))
      window.dispatchEvent(new StorageEvent('storage', { key }))
    })
    const row = (path: string) => page.locator(`[data-path="${path}"]`)
    await expect(row('Work/Deep/B.md')).toContainText('B'.repeat(180))
    await row('Work/Deep/B.md').click()
    await row('Work/Deep/A.md').click({ modifiers: ['ControlOrMeta'] })
    await row('Work/Deep/A.md').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Duplicate' }).click()
    await expect(page.getByRole('alert')).toContainText('Work/Deep/B.md')
    await expect(row('Work/Deep/A Copy.md')).toHaveAttribute('aria-selected', 'true')
    await row('Work/Deep/A.md').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Duplicate' }).click()
    await expect(row('Work/Deep/A Copy (2).md')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.quick-note-content .cm-content')).toHaveText('Body 0')
  })
})

test('Quick Note keeps the new note name when clicking the backdrop', async ({ page }) => {
  await page.goto('/?surface=quick-note')
  const opener = page.getByRole('button', { name: 'New note', exact: true })
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'New note', exact: true })
  const name = dialog.getByRole('textbox', { name: 'Name', exact: true })
  await expect(name).toBeFocused()
  await name.fill('Keep this note')
  await page.mouse.click(12, 80)
  await expect(name).toHaveValue('Keep this note')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()

  await opener.click()
  await name.fill('Created from the dialog')
  await name.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('treeitem', { selected: true })).toHaveText('Created from the dialog')
})

test('command palette copies from the keyboard and ignores a superseded clipboard read', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      readText: () => new Promise<string>((resolve) => {
        localStorage.setItem('palette-clipboard-started', 'true')
        window.addEventListener('palette-clipboard-ready', () => resolve('stale clipboard'), { once: true })
      }),
      writeText: async (value: string) => { localStorage.setItem('palette-clipboard-value', value) }
    } })
  })
  await page.goto('/')
  const opener = page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true })
  await opener.click()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const input = palette.getByRole('combobox')
  await expect(input).toBeFocused()
  await input.fill('clipboard')
  const actions = palette.locator('[data-command-kind="action"]')
  await expect(actions).toHaveCount(11)
  await expect(actions.nth(9)).toHaveAttribute('data-command-id', 'html-markdown')
  await expect(actions.last()).toHaveAttribute('data-command-id', 'table-json')
  await input.fill('clipboard text')
  await input.press('Enter')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('palette-clipboard-started'))).toBe('true')
  await input.fill('uuid')
  await expect(palette.getByRole('option', { name: /Generate UUID/ })).toHaveAttribute('aria-selected', 'true')
  await input.press('Enter')
  const code = palette.getByRole('textbox', { name: 'Result preview' })
  const uuid = /^[a-f0-9-]{36}$/i
  await expect(code).toHaveText(uuid)
  await page.evaluate(() => window.dispatchEvent(new Event('palette-clipboard-ready')))
  await expect(code).toHaveText(uuid)
  const copy = palette.getByRole('button', { name: 'Copy result' })
  await expect(copy).toBeFocused()
  await copy.press('Enter')
  await expect(palette.getByText('Result copied', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('palette-clipboard-value'))).toMatch(uuid)
  await page.keyboard.press('Escape')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('uuid')
  await page.keyboard.press('Escape')
  await expect(palette).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('command palette reads rich clipboard formats together and treats HTML as source text', async ({ page }) => {
  const html = '<table><tr><th>Code</th></tr><tr><td>001</td></tr></table>'
  await page.addInitScript((source) => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      read: async () => {
        const root = document.documentElement
        root.dataset.richReads = String(Number(root.dataset.richReads ?? '0') + 1)
        const values: Record<string, string> = { 'text/plain': 'plain fallback' }
        if (!root.dataset.plainClipboard) values['text/html'] = source
        return [{ types: Object.keys(values), getType: async (type: string) => new Blob([values[type]], { type }) }]
      },
      readText: async () => { document.documentElement.dataset.secondClipboardRead = 'true'; return 'stale text' },
      writeText: async () => { document.documentElement.dataset.wroteClipboard = 'true' }
    } })
  }, html)
  await page.goto('/')
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const input = palette.getByRole('combobox')
  const preview = palette.getByRole('textbox', { name: 'Result preview' })
  const root = page.locator('html')

  await input.fill('table json')
  await expect(root).not.toHaveAttribute('data-rich-reads')
  await input.press('Enter')
  await expect(preview).toContainText('"Code": "001"')
  await expect(root).toHaveAttribute('data-rich-reads', '1')

  await page.keyboard.press('Escape')
  await input.fill('clipboard html')
  await input.press('Enter')
  await expect(preview).toHaveText(html)
  await expect(palette.locator('table')).toHaveCount(0)
  await expect(root).toHaveAttribute('data-rich-reads', '2')

  await page.keyboard.press('Escape')
  await page.evaluate(() => { document.documentElement.dataset.plainClipboard = 'true' })
  await input.fill('markdown')
  await palette.getByRole('option', { name: /Rich text to Markdown/ }).click()
  await expect(preview).toHaveText('plain fallback')
  await expect(root).toHaveAttribute('data-rich-reads', '3')

  await page.keyboard.press('Escape')
  await input.fill('markdown inline example')
  await input.press('Enter')
  await expect(preview).toHaveText('inline example')
  await expect(root).toHaveAttribute('data-rich-reads', '3')
  await expect(root).not.toHaveAttribute('data-second-clipboard-read')
  await expect(root).not.toHaveAttribute('data-wrote-clipboard')
})

test('desktop command palette uses the native clipboard bridge for text and rich content', async ({ page }) => {
  await page.goto('/')
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const input = palette.getByRole('combobox')
  const preview = palette.getByRole('textbox', { name: 'Result preview' })

  await page.evaluate(() => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {
      invoke: async (command: string, args: { kind: string }) => {
        if (command !== 'read_command_clipboard') return
        const root = document.documentElement
        root.dataset.nativeClipboardReads = [root.dataset.nativeClipboardReads, args.kind].filter(Boolean).join(',')
        if (root.dataset.clipboardTooLarge) throw 'tooLarge'
        return args.kind === 'text' ? { text: 'native text', html: '' } : { text: '', html: '<p><strong>Native HTML</strong></p>' }
      }
    } })
  })
  const root = page.locator('html')
  await input.fill('clipboard text')
  await expect(root).not.toHaveAttribute('data-native-clipboard-reads')
  await input.press('Enter')
  await expect(preview).toHaveText('native text')
  await page.keyboard.press('Escape')
  await input.fill('markdown')
  await palette.getByRole('option', { name: /Rich text to Markdown/ }).click()
  await expect(preview).toHaveText('**Native HTML**')
  await page.keyboard.press('Escape')
  await expect(root).toHaveAttribute('data-native-clipboard-reads', 'text,rich-text')

  await page.evaluate(() => { document.documentElement.dataset.clipboardTooLarge = 'true' })
  await input.fill('clipboard html')
  await input.press('Enter')
  await expect(palette.getByRole('alert')).toHaveText('Input cannot exceed 100,000 characters.')
  await expect(root).toHaveAttribute('data-native-clipboard-reads', 'text,rich-text,html')
})

async function mockCommandVault(page: Page) {
  await page.route('**/src/platform/api/vaultApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const documents = new Map([['existing.json', '{"old":true}'], ['snippet.json', '{"previous":true}']]);
      vaultApi.snapshot = async () => ({ ...browserSnapshot, rootPath: '/fixture-json',
        files: [...documents.keys()].map(relativePath => ({ relativePath, sizeBytes: 10, modifiedAt: 1 }))
      });
      vaultApi.read = async (relativePath) => ({ relativePath, content: documents.get(relativePath), fingerprint: relativePath, modifiedAt: 1 });
      vaultApi.save = async ({ relativePath, content }) => {
        if (documents.has(relativePath)) throw Error('The imported result would overwrite a file');
        documents.set(relativePath, content);
        return vaultApi.read(relativePath);
      };
    ` })
  })
}

test('command imports select the exact new JSON or note even when another document is open', async ({ page }) => {
  await mockCommandVault(page)
  await page.goto('/')
  const navigation = page.locator('.tool-nav')
  await navigation.getByRole('button', { name: 'JSON', exact: true }).click()
  const jsonEditor = page.locator('.json-workbench .cm-content').first()
  await expect(jsonEditor).toHaveText('{"old":true}')
  const opener = page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true })
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const input = palette.getByRole('combobox')
  await opener.click()
  await input.fill('json format {"new":1}')
  await input.press('Enter')
  await expect(palette.getByRole('textbox', { name: 'Result preview' })).toContainText('"new": 1')
  await palette.getByRole('button', { name: 'Import to JSON workspace' }).click()
  await expect(palette).toHaveCount(0)
  await expect(jsonEditor).toContainText('"new": 1')
  await expect(page.locator('.json-vault [data-path="snippet (2).json"]')).toHaveText('snippet (2)')

  await opener.click()
  await input.fill('clipboard text Imported note fixture')
  await input.press('Enter')
  await palette.getByRole('button', { name: 'Import to Quick Note' }).click()
  await expect(palette).toHaveCount(0)
  await expect(page.getByRole('treeitem', { selected: true })).toHaveText('Clipboard plain text')
  await expect(page.getByRole('textbox', { name: 'Quick Note Markdown content' })).toHaveText('Imported note fixture')
})

test('Markdown outline jumps to headings in the editor and the rendered note', async ({ page }) => {
  await page.addInitScript(() => {
    const content = [
      '# **Start**',
      '',
      '```md',
      '# Ignore fenced example',
      '```',
      '',
      ...Array.from({ length: 70 }, (_, index) => `Paragraph ${index + 1}.\n`),
      'Second section',
      '--------------',
      '',
      '| Item | Status |',
      '| --- | --- |',
      '| Preview | Ready |',
      '',
      '<img src="unknown.png" alt="Missing attachment" onerror="window.badPreview = true">'
    ].join('\n')
    window.localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'outline.md', relativePath: 'outline.md', title: 'Outline example', content,
      syntax: 'text/markdown', createdAt: 1, updatedAt: 1
    }]))
  })
  await page.goto('/?surface=quick-note')
  await page.getByRole('button', { name: 'Outline', exact: true }).click()
  const outline = page.getByRole('navigation', { name: 'Outline' })
  await expect(outline.getByRole('button')).toHaveText(['Start', 'Second section'])
  await outline.getByRole('button', { name: 'Second section' }).click()
  await expect.poll(() => page.locator('.cm-activeLine').textContent()).toBe('Second section')
  await page.getByRole('tab', { name: 'Split', exact: true }).click()
  const preview = page.locator('.quick-note-preview')
  await expect(preview.getByRole('heading', { name: 'Start', level: 1 })).toBeVisible()
  await outline.getByRole('button', { name: 'Second section' }).click()
  await expect.poll(() => preview.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await expect(preview.locator('[onerror]')).toHaveCount(0)
  await expect(preview).toContainText('Missing attachment')
  await expect(preview.getByRole('heading', { name: 'Second section' })).toHaveCSS('font-size', '19px')
  await expect(preview.getByRole('table')).toHaveCSS('border-collapse', 'collapse')
  await expect(preview.getByRole('cell', { name: 'Ready', exact: true })).toHaveCSS('border-top-width', '1px')

  await page.getByRole('button', { name: 'Outline', exact: true }).click()
  await page.setViewportSize({ width: 760, height: 560 })
  const split = page.locator('.quick-note-editor-preview')
  await expect.poll(() => split.evaluate((pane) => {
    const workspace = pane.closest('.quick-note-content')!.getBoundingClientRect()
    const editor = pane.querySelector('.utility-code-editor')!.getBoundingClientRect()
    const preview = pane.querySelector('.quick-note-preview')!.getBoundingClientRect()
    return Math.abs(editor.top - preview.top) < 1 && Math.abs(preview.height - workspace.height) < 1 && preview.left >= editor.right - 1
  })).toBe(true)
})

test('Quick Note keeps the editor and selection when resizing and opening quick replace', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 })
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'Note.md', relativePath: 'Note.md', title: 'Note',
      content: 'alpha beta gamma', syntax: 'text/markdown', createdAt: 1, updatedAt: 1
    }]))
  })
  await page.goto('/')
  await page.locator('.tool-nav').getByRole('button', { name: 'Quick Note', exact: true }).click()
  const editor = page.getByRole('textbox', { name: 'Quick Note Markdown content' })
  await expect(editor).toHaveText('alpha beta gamma')
  await editor.press('Home')
  for (let i = 0; i < 'alpha '.length; i++) await editor.press('ArrowRight')
  for (let i = 0; i < 'beta'.length; i++) await editor.press('Shift+ArrowRight')
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('beta')
  await editor.evaluate((element) => { element.dataset.originalEditor = 'true' })

  const layout = page.locator('.quick-note-layout')
  const tree = layout.locator('.quick-note-sidebar')
  const replace = layout.locator('.quick-replace-panel')
  const toggle = page.getByRole('button', { name: 'Quick replace', exact: true })
  const divider = layout.getByRole('separator', { name: 'Resize panels' })
  await toggle.click()
  await expect(divider).toHaveCount(2)
  const leftWidth = (await tree.boundingBox())!.width
  const initialWidth = (await replace.boundingBox())!.width
  await movePaneDivider(page, divider.last(), -54)
  await expect.poll(async () => (await replace.boundingBox())!.width).toBeGreaterThan(initialWidth + 45)
  expect((await tree.boundingBox())!.width).toBeCloseTo(leftWidth, 0)
  const resizedWidth = (await replace.boundingBox())!.width
  await replace.getByRole('button', { name: 'Uppercase', exact: true }).press('Escape')
  await expect(toggle).toBeFocused()
  await toggle.click()
  await expect.poll(async () => (await replace.boundingBox())?.width).toBeCloseTo(resizedWidth, 0)

  await page.setViewportSize({ width: 760, height: 560 })
  await expect(replace).toHaveCSS('position', 'absolute')
  await expect(divider).toHaveCount(1)
  const center = layout.locator('.quick-note-editor')
  const widthWithOverlay = (await center.boundingBox())!.width
  const action = replace.getByRole('button', { name: 'Uppercase', exact: true })
  await action.click()
  await expect(editor).toHaveText('alpha BETA gamma')
  await action.press('Escape')
  await expect(replace).toHaveCount(0)
  const toolbar = layout.locator('.quick-note-toolbar')
  await expect(toolbar).toHaveAttribute('data-size', /^(small|tiny)$/)
  // The narrower rail gives the note an actual compact (small) toolbar rather
  // than forcing the action into the tiny overflow menu. Restore focus to its
  // visible originating control in both presentations.
  await expect(await toolbar.getAttribute('data-size') === 'tiny'
    ? layout.getByRole('button', { name: 'More actions', exact: true })
    : toggle).toBeFocused()
  expect((await center.boundingBox())!.width).toBeCloseTo(widthWithOverlay, 0)
  await editor.press('ControlOrMeta+z')
  await expect(editor).toHaveText('alpha beta gamma')
  await page.getByRole('button', { name: 'Hide notes sidebar' }).click()
  await expect(editor).toHaveAttribute('data-original-editor', 'true')
})

test('Quick Note opens web links outside the workbench and keeps note anchors in the preview', async ({ page }) => {
  await page.addInitScript(() => {
    const content = [
      '<a href="http://example.test/guide" target="_blank"><strong>HTML link</strong></a>',
      '[Markdown link](https://example.test/guide?q=note#intro)',
      '[Protocol-relative link](//example.test/docs)',
      '[Other note](Other.md)',
      '[Local file](file:///tmp/notes.md)',
      '[Email](mailto:notes@example.test)',
      '<a href="javascript:alert(1)">Script link</a>',
      '<a href="#section" download target="_blank">Jump to section</a>',
      ...Array.from({ length: 60 }, (_, index) => `Paragraph ${index + 1}.`),
      '<h2 id="section">Section</h2>',
      '[Browser error](https://example.test/fail)'
    ].join('\n\n')
    localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'Links.md', relativePath: 'Links.md', title: 'Links', content,
      syntax: 'text/markdown', createdAt: 1, updatedAt: 1
    }]))
    window.open = (url, target, features) => {
      if (String(url).endsWith('/fail')) throw new Error('Browser launch failed')
      const opens = JSON.parse(sessionStorage.getItem('quick-note-opened-links') ?? '[]')
      sessionStorage.setItem('quick-note-opened-links', JSON.stringify([...opens, { url, target, features }]))
      return null
    }
  })
  await page.goto('/?surface=quick-note')
  const initialUrl = page.url()
  const preview = page.locator('.quick-note-preview')
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  await preview.getByText('HTML link', { exact: true }).click()
  await expect(page).toHaveURL(initialUrl)

  await page.getByRole('tab', { name: 'Split', exact: true }).click()
  const markdownLink = preview.getByRole('link', { name: 'Markdown link' })
  await markdownLink.press('Enter')
  await markdownLink.click({ button: 'middle' })
  await preview.getByRole('link', { name: 'Protocol-relative link' }).click({ modifiers: ['ControlOrMeta'] })
  for (const label of ['Other note', 'Local file', 'Email', 'Script link']) {
    await preview.getByText(label, { exact: true }).click()
    await expect(page).toHaveURL(initialUrl)
  }

  const jump = preview.getByRole('link', { name: 'Jump to section' })
  await jump.click({ button: 'middle' })
  await expect(page).toHaveURL(initialUrl)
  await jump.click()
  await expect(page).toHaveURL(`${initialUrl}#section`)
  await expect.poll(() => preview.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await expect(page.getByRole('textbox', { name: 'Quick Note Markdown content' })).toContainText('Protocol-relative link')

  await preview.getByRole('link', { name: 'Browser error' }).click()
  await expect(page.getByRole('alert')).toContainText('Could not open the link in the system browser.')
  await expect(page).toHaveURL(`${initialUrl}#section`)
  const opened = await page.evaluate(() => JSON.parse(sessionStorage.getItem('quick-note-opened-links') ?? '[]'))
  expect(opened).toEqual([
    'http://example.test/guide',
    'https://example.test/guide?q=note#intro',
    'https://example.test/guide?q=note#intro',
    'https://example.test/docs'
  ].map((url) => ({ url, target: '_blank', features: 'noopener,noreferrer' })))
})

test('Quick Note queues image pastes at the selection, switches to Markdown and previews both images', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'Illustrations.txt', relativePath: 'Illustrations.txt', title: 'Illustrations',
      content: 'head\nreplace\ntail', syntax: 'text/plain', createdAt: 1, updatedAt: 1
    }]))
  })
  await page.route('**/src/platform/api/quickNoteAttachmentApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const importFile = quickNoteAttachmentApi.importImageFile;
      quickNoteAttachmentApi.importImageFile = async (root, file) => {
        if (file.name === 'first.png') {
          document.documentElement.dataset.imageImportPending = 'true';
          await new Promise(resolve => window.addEventListener('finish-image-import', resolve, { once: true }));
        }
        const attachment = await importFile(root, file);
        return { ...attachment, markdown: attachment.markdown.replace('[image]', '[' + file.name + ']') };
      };
    ` })
  })
  await page.goto('/?surface=quick-note')
  const editor = page.getByRole('textbox', { name: 'Quick Note Markdown content' })
  await editor.locator('.cm-line').nth(1).dblclick()
  const paste = (name: string) => editor.evaluate((element, fileName) => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWEQAAAAASUVORK5CYII='), (char) => char.charCodeAt(0))
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], fileName, { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
  }, name)
  await paste('first.png')
  await expect(page.locator('html')).toHaveAttribute('data-image-import-pending', 'true')
  await paste('second.png')
  await page.evaluate(() => window.dispatchEvent(new Event('finish-image-import')))
  await expect(editor.locator('.cm-line')).toHaveText([
    'head', /^!\[first\.png\]\(data:image\/png;base64,/, /^!\[second\.png\]\(data:image\/png;base64,/, 'tail'
  ])
  await page.getByRole('tab', { name: 'Split', exact: true }).click()
  const preview = page.locator('.quick-note-preview')
  await expect(preview.getByRole('img', { name: 'first.png' })).toBeVisible()
  await expect(preview.getByRole('img', { name: 'second.png' })).toBeVisible()
  await expect.poll(() => preview.locator('img').evaluateAll((images) =>
    images.every((image) => (image as HTMLImageElement).naturalWidth === 1))).toBe(true)
  await expect.poll(() => page.evaluate(() => {
    const notes = JSON.parse(localStorage.getItem('mootool-next-tauri:quick-notes:v1') ?? '[]')
    return notes[0]?.syntax
  })).toBe('text/markdown')
})

test('Quick Note drops images at the pointer and keeps successful imports if another image fails', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'Drop.md', relativePath: 'Drop.md', title: 'Drop',
      content: 'head\ntarget\ntail', syntax: 'text/markdown', createdAt: 1, updatedAt: 1
    }]))
  })
  await page.route('**/src/platform/api/quickNoteAttachmentApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const importFile = quickNoteAttachmentApi.importImageFile;
      quickNoteAttachmentApi.importImageFile = (root, file) => file.name === 'broken.png'
        ? Promise.reject(new Error('Broken image fixture')) : importFile(root, file);
    ` })
  })
  await page.goto('/?surface=quick-note')
  const lines = page.getByRole('textbox', { name: 'Quick Note Markdown content' }).locator('.cm-line')
  await lines.last().click()
  await lines.nth(1).evaluate((line) => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWEQAAAAASUVORK5CYII='), (char) => char.charCodeAt(0))
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([bytes], 'broken.png', { type: 'image/png' }))
    dataTransfer.items.add(new File([bytes], 'dropped.PNG'))
    dataTransfer.items.add(new File(['not an image'], 'ignored.txt', { type: 'text/plain' }))
    const { left, top, height } = line.getBoundingClientRect()
    line.dispatchEvent(new DragEvent('drop', {
      dataTransfer, clientX: left + 2, clientY: top + height / 2, bubbles: true, cancelable: true
    }))
  })
  await expect(lines).toHaveText(['head', /^!\[image\]\(data:image\/png;base64,/, 'target', 'tail'])
  await expect(page.getByText('Broken image fixture')).toBeVisible()
})

test('Quick Note restores the last selected file by relative path', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify(
      ['First', ...Array.from({ length: 60 }, (_, index) => 'Middle ' + index), 'Second'].map((title, index) => ({
        id: `${title}.md`, relativePath: `${title}.md`, title, content: `# ${title}`,
        syntax: 'text/markdown', createdAt: 1, updatedAt: 62 - index
      }))
    ))
  })
  await page.goto('/?surface=quick-note')
  const title = page.getByRole('treeitem', { selected: true })
  await expect(title).toHaveText('First')
  await page.locator('[data-path="Second.md"]').click()
  await expect(title).toHaveText('Second')
  await page.reload()
  await expect(title).toHaveText('Second')
  await expect(title).toBeInViewport()
  await expect(title).not.toBeFocused()
})

test('Quick Note opens a starter in an empty Vault and restores the next file after deletion', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: 'en-US' }, vault: { quickNotePath: '/fixture/main' }
    }))
    localStorage.setItem('mootool-next-tauri:vault-selection:' + JSON.stringify(['quickNote', '/fixture/main']), 'selected.md')
  })
  await page.route('**/src/platform/api/localDataApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const note = (path, title, content, folderPath = '', updatedAt = 1) => normalizeQuickNote({
        id: path, relativePath: path, title, content, folderPath, syntax: 'text/markdown', createdAt: 1, updatedAt
      });
      const roots = {
        '/fixture/main': [
          note('selected.md', 'Remembered', 'Remembered note', '', 10),
          note('root.md', 'Root file', 'Root note', '', 9),
          note('folder/first.md', 'Nested file', 'Nested note', 'folder', 2)
        ],
        '/fixture/empty': []
      };
      const active = () => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')).vault.quickNotePath;
      localDataApi.listNotes = async () => [...roots[active()]];
      localDataApi.listNoteFolders = async () => active() === '/fixture/main'
        ? [{ path: 'folder', createdAt: 1, updatedAt: 1 }] : [];
      localDataApi.deleteNote = async ({ id }, workspace) => {
        if (workspace !== active()) throw new Error('Unexpected workspace');
        roots[active()] = roots[active()].filter(note => note.id !== id);
        return true;
      };
      localDataApi.ensureNoteWorkspaceDocument = async workspace => {
        if (workspace !== '/fixture/empty' || workspace !== active() || roots[workspace].length) {
          throw new Error('Unexpected Quick Note starter request');
        }
        const starter = { ...note('Untitled.txt', 'Untitled', ''), syntax: 'text/plain' };
        roots[workspace].push(starter);
        return starter;
      };
    ` })
  })
  await page.goto('/?surface=quick-note')
  const title = page.getByRole('treeitem', { selected: true })
  const editor = page.locator('.cm-content')
  await expect(title).toHaveText('Remembered')
  await page.locator('[data-path="selected.md"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await page.getByRole('dialog', { name: 'Delete' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(title).toHaveText('Nested file')
  await expect(editor).toHaveText('Nested note')

  async function changeVault(path: string) {
    await page.evaluate(async (path) => {
      const { settingsApi } = await import('/src/platform/api/settingsApi.ts')
      const settings = await settingsApi.get()
      await settingsApi.update({ ...settings, vault: { ...settings.vault, quickNotePath: path } })
    }, path)
  }
  await changeVault('/fixture/empty')
  await expect(title).toHaveText('Untitled')
  await expect(editor).toHaveText('')
  await expect(page.locator('[data-path="Untitled.txt"]')).toBeVisible()
  await expect(page.locator('[data-path="root.md"]')).toHaveCount(0)
  await changeVault('/fixture/main')
  await expect(title).toHaveText('Nested file')
  await expect(editor).toHaveText('Nested note')
})

test('Quick Note preserves an unsaved draft when a restored folder becomes active', async ({ page }) => {
  const time = new Date('2025-06-15T08:30:00Z')
  await page.clock.install({ time })
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: 'en-US' },
      vault: { quickNotePath: '/fixture/current-notes' }
    }))
    localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'example.md', relativePath: 'example.md', title: 'Example',
      content: 'Current note', syntax: 'text/markdown', createdAt: 1, updatedAt: 1
    }]))
  })
  await page.route('**/src/platform/api/localDataApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const listExistingNotes = localDataApi.listNotes;
      localDataApi.listNotes = async () => {
        const settings = JSON.parse(localStorage.getItem('mootool-next-tauri:settings'));
        const notes = await listExistingNotes();
        return settings.vault.quickNotePath === '/fixture/restored-notes'
          ? notes.map(note => ({ ...note, content: 'Restored note' }))
          : notes;
      };
      localDataApi.saveNote = async note => {
        localStorage.setItem('test-unexpected-note-save', note.content);
        return note;
      };
    ` })
  })
  await page.route('**/src/platform/api/clipboardApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      clipboardApi.writeText = async text => localStorage.setItem('test-copied-note', text);
    ` })
  })
  await page.goto('/?surface=quick-note')
  const editor = page.locator('.cm-content')
  await expect(editor).toHaveText('Current note')
  await page.clock.pauseAt(new Date(time.getTime() + 60_000))
  await editor.fill('Unsaved draft in the current folder')
  await page.evaluate(async () => {
    const { settingsApi } = await import('/src/platform/api/settingsApi.ts')
    const settings = await settingsApi.get()
    await settingsApi.update({ ...settings, vault: { ...settings.vault, quickNotePath: '/fixture/restored-notes' } })
  })
  await expect(editor).toHaveText('Restored note')
  await page.clock.runFor(500)
  await page.getByRole('button', { name: 'Copy previous draft', exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem('test-unexpected-note-save'))).toBeNull()
  expect(await page.evaluate(() => localStorage.getItem('test-copied-note'))).toBe('Unsaved draft in the current folder')
})

test.describe('Quick Note external changes', () => {
  const notesKey = 'mootool-next-tauri:quick-notes:v1'
  const time = new Date('2025-06-15T08:30:00Z')

  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time })
    await page.addInitScript((key) => {
      localStorage.setItem(key, JSON.stringify([{
        id: 'watch.md', relativePath: 'watch.md', title: 'Watched note',
        content: 'Original note', syntax: 'text/markdown', createdAt: 1, updatedAt: 1
      }]))
    }, notesKey)
    await page.route('**/src/platform/api/clipboardApi.ts', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        clipboardApi.writeText = async text => localStorage.setItem('test-copied-note', text);
      ` })
    })
    await page.goto('/?surface=quick-note')
    await expect(page.getByRole('textbox', { name: 'Quick Note Markdown content' })).toHaveText('Original note')
    await page.clock.pauseAt(new Date(time.getTime() + 60_000))
  })

  test('refreshes clean notes and preserves a draft when the same file changes again', async ({ page }) => {
    const editor = page.getByRole('textbox', { name: 'Quick Note Markdown content' })
    await page.evaluate((key) => {
      const [note] = JSON.parse(localStorage.getItem(key)!)
      localStorage.setItem(key, JSON.stringify([{ ...note, title: 'Updated title', content: 'Updated on disk' }]))
      window.dispatchEvent(new StorageEvent('storage', { key }))
    }, notesKey)
    await expect(editor).toHaveText('Updated on disk')
    await expect(page.locator('[data-path="watch.md"]')).toContainText('Updated title')

    await editor.fill('My unfinished draft')
    await page.evaluate((key) => {
      const [note] = JSON.parse(localStorage.getItem(key)!)
      localStorage.setItem(key, JSON.stringify([{ ...note, content: 'Newer disk version' }]))
      window.dispatchEvent(new StorageEvent('storage', { key }))
    }, notesKey)
    await expect(page.getByRole('alert')).toContainText('Autosave is paused')
    await page.clock.runFor(1_000)
    await expect(editor).toHaveText('My unfinished draft')
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!)[0].content, notesKey)).toBe('Newer disk version')

    await page.getByRole('button', { name: 'Load disk version' }).click()
    await expect(editor).toHaveText('Newer disk version')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await page.getByRole('button', { name: 'Copy previous draft' }).click()
    expect(await page.evaluate(() => localStorage.getItem('test-copied-note'))).toBe('My unfinished draft')
  })

  test('rejects a save if the note was deleted before the watcher reported it', async ({ page }) => {
    const editor = page.getByRole('textbox', { name: 'Quick Note Markdown content' })
    await editor.fill('Unsaved note')
    await page.evaluate((key) => localStorage.setItem(key, '[]'), notesKey)
    await editor.press('ControlOrMeta+s')
    await expect(page.getByRole('alert')).toContainText('Autosave is paused')
    await expect(editor).toHaveText('Unsaved note')
    expect(await page.evaluate((key) => localStorage.getItem(key), notesKey)).toBe('[]')

    await page.getByRole('button', { name: 'Load disk version' }).click()
    await expect(editor).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Copy previous draft' })).toBeVisible()
  })
})

test.describe('Quick Note Git workspace', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
        id: 'sample.md', relativePath: 'sample.md', title: 'Sample', content: 'Original note',
        syntax: 'text/markdown', createdAt: 1, updatedAt: 1
      }]))
      localStorage.setItem('mootool-next-tauri:quick-note-folders:v1', JSON.stringify([
        { path: 'Moved', createdAt: 1, updatedAt: 1 }
      ]))
    })
    await page.route('**/src/platform/api/quickNoteGitApi.ts', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        const noteKey = 'mootool-next-tauri:quick-notes:v1';
        const changes = () => [{ path: 'sample.md', status: ' M', conflict: false }];
        let remote = 'file:///fixture/notes.git';
        quickNoteGitApi.status = async () => ({
          ...emptyStatus(), available: true, repository: true, branch: 'main', remote, changes: changes()
        });
        quickNoteGitApi.history = async () => ['Edited note', 'Initial commit'].map((message, index) => ({
          hash: 'abc123' + index, shortHash: 'abc123' + index, author: 'MooTool', date: '2025-06-15T08:30:00Z', message
        }));
        quickNoteGitApi.diff = async ({ commit }) => {
          if (sessionStorage.getItem('test-long-git-diff')) {
            const before = Array.from({ length: 150 }, (_, i) => 'Line ' + i).join('\\n');
            return { files: [{ path: 'sample.md', status: ' M', before, after: before.replace('Line 1', 'New line'), preview: 'text' }] };
          }
          if (commit === 'abc1231') {
            await new Promise(resolve => window.addEventListener('release-older-diff', resolve, { once: true }));
            throw new Error('Older diff failed');
          }
          return { files: [
            { path: 'sample.md', status: ' M', before: 'Original note', after: 'Latest draft', preview: 'text' },
            ...(commit ? [
              { path: 'data.json', originalPath: 'old.json', status: 'R', before: '{"count": 1}', after: '{"count": 2}', preview: 'text' },
              { path: 'logo.png', status: 'A', before: '', after: '', preview: 'binary' },
              { path: 'huge.txt', status: 'A', before: '', after: '', preview: 'too-large' }
            ] : [])
          ] };
        };
        quickNoteGitApi.action = async ({ action, remote: nextRemote }) => {
          if (action === 'configure-remote') remote = nextRemote;
          const notes = JSON.parse(localStorage.getItem(noteKey));
          const log = JSON.parse(localStorage.getItem('quick-note-git-actions') || '[]');
          localStorage.setItem('quick-note-git-actions', JSON.stringify([...log, { action, content: notes[0].content }]));
          if (action === 'pull' || action === 'discard') {
            const content = action === 'pull' ? 'Pulled note' : 'Original note';
            localStorage.setItem(noteKey, JSON.stringify(notes.map(note => ({ ...note, content }))));
          }
          return { success: true, message: action === 'pull' ? 'Pulled fixture' : 'Git action completed' };
        };
      ` })
    })
    await page.route('**/src/platform/api/localDataApi.ts', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        const saveNote = localDataApi.saveNote;
        localDataApi.saveNote = async (...args) => {
          if (localStorage.getItem('quick-note-fail-save') === 'true') throw new Error('Could not save fixture');
          if (args[0].content === 'Initial pending edit') {
            document.documentElement.dataset.quickNoteSavePending = 'true';
            await new Promise(resolve => window.addEventListener('release-note-save', resolve, { once: true }));
            const saved = await saveNote(...args);
            const key = 'mootool-next-tauri:quick-notes:v1';
            const moved = { ...saved, id: saved.relativePath };
            localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key))
              .map(note => note.id === saved.id ? moved : note)));
            return moved;
          }
          return saveNote(...args);
        };
      ` })
    })
  })

  test('keeps the selected commit while switching files and ignores a late diff result', async ({ page }) => {
    await page.goto('/?surface=quick-note')
    const sync = page.getByRole('button', { name: 'Git sync (1)', exact: true })
    await sync.hover()
    await expect(page.getByRole('tooltip')).toHaveText('Git sync (1)')
    await sync.click()
    const git = page.getByRole('dialog', { name: 'Quick Note Vault Git' })
    await git.getByRole('tab', { name: 'Commit history' }).click()
    const latest = git.getByRole('button', { name: /Edited note/ })
    await git.getByRole('button', { name: /Initial commit/ }).click()
    await expect(git.getByText('Loading Git details…')).toBeVisible()
    await latest.click()
    const files = git.getByRole('combobox', { name: 'Changed file' })
    await expect(files).toHaveValue('sample.md')
    await files.selectOption('data.json')
    await page.evaluate(() => window.dispatchEvent(new Event('release-older-diff')))
    await expect(latest).toHaveAttribute('aria-pressed', 'true')
    await expect(git.getByRole('alert')).toHaveCount(0)
    await expect(files.locator('option:checked')).toHaveText('R old.json → data.json')
    await expect(git.locator('.git-diff-editor .cm-content')).toHaveText(['{"count": 1}', '{"count": 2}'])
    const layout = git.getByRole('button', { name: 'Switch to stacked layout' })
    await layout.hover()
    await expect(git.getByRole('tooltip')).toHaveText('Switch to stacked layout')
    await expect(git.getByRole('tooltip')).toBeInViewport({ ratio: 1 })
    await layout.click()
    await expect(git.getByRole('tooltip')).toHaveCount(0)
    await expect(git.locator('.git-diff__comparison')).toHaveAttribute('data-pane-layout', 'stacked')
    await files.selectOption('logo.png')
    await expect(git.getByText(/unavailable for binary files/)).toBeVisible()
    await files.selectOption('huge.txt')
    await expect(git.getByText('This file is too large to preview')).toBeVisible()
    await expect(latest).toHaveAttribute('aria-pressed', 'true')
    await git.getByRole('tab', { name: /Working changes/ }).click()
    await expect(files).toHaveCount(0)
    await expect(git.getByText('Select a change or commit to inspect its diff')).toBeVisible()
  })

  test('scrolls a long comparison together and keeps the commit controls in reach in a small window', async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 })
    await page.addInitScript(() => sessionStorage.setItem('test-long-git-diff', 'true'))
    await page.goto('/?surface=quick-note')
    await page.getByRole('button', { name: 'Git sync (1)', exact: true }).click()
    const git = page.getByRole('dialog', { name: 'Quick Note Vault Git' })
    await git.getByRole('button', { name: /sample\.md/ }).click()
    const panes = git.locator('.git-diff-editor .cm-scroller')
    await expect(panes).toHaveCount(2)
    await expect(git.getByRole('button', { name: 'Commit all changes' })).toBeInViewport({ ratio: 1 })
    await panes.first().evaluate(el => { el.scrollTop = 300 })
    await expect.poll(() => panes.last().evaluate(el => el.scrollTop)).toBe(300)
    await git.getByRole('button', { name: 'Switch to stacked layout' }).click()
    await expect(git.locator('.git-diff__comparison')).toHaveAttribute('data-pane-layout', 'stacked')
    await panes.last().evaluate(el => { el.scrollTop = 540 })
    await expect.poll(() => panes.first().evaluate(el => el.scrollTop)).toBe(540)
    await page.setViewportSize({ width: 540, height: 640 })
    await expect.poll(() => git.locator('.git-workspace').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect.poll(() => git.locator('.git-diff').evaluate(el => el.getBoundingClientRect().top >= el.previousElementSibling!.getBoundingClientRect().bottom)).toBe(true)
  })

  test('persists a configured remote to Vault settings and disables removal when origin is empty', async ({ page }) => {
    await page.goto('/?surface=quick-note')
    await page.getByRole('button', { name: 'Git sync (1)', exact: true }).click()
    const git = page.getByRole('dialog', { name: 'Quick Note Vault Git' })
    const remote = git.getByRole('textbox', { name: 'Remote repository' })
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).vault?.gitRemote)
    await expect(remote).toHaveValue('file:///fixture/notes.git')
    await remote.fill('  file:///fixture/new.git  ')
    await git.getByRole('button', { name: 'Save remote URL' }).click()
    await expect(remote).toHaveValue('file:///fixture/new.git')
    await expect.poll(saved).toBe('file:///fixture/new.git')
    await remote.fill('')
    const remove = git.getByRole('button', { name: 'Remove remote' })
    await remove.click()
    await expect(remove).toBeDisabled()
    await expect.poll(saved).toBe('')
    await git.getByRole('button', { name: 'Refresh' }).click()
    await expect(remote).toHaveValue('')
    await expect(git.getByRole('button', { name: 'Pull', exact: true })).toBeDisabled()
  })

  test('waits for autosave and commits the latest editor content before reloading a pull', async ({ page }) => {
    await page.goto('/?surface=quick-note')
    const editor = page.getByRole('textbox', { name: 'Quick Note Markdown content' })
    await expect(editor).toHaveText('Original note')
    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('combobox', { name: 'Move to folder' }).selectOption('Moved')
    await page.keyboard.press('Escape')
    await editor.fill('Initial pending edit')
    await expect(page.locator('html')).toHaveAttribute('data-quick-note-save-pending', 'true')
    await editor.fill('Latest draft')
    const opener = page.getByRole('button', { name: 'Git sync (1)', exact: true })
    await opener.click()
    const git = page.getByRole('dialog', { name: 'Quick Note Vault Git' })
    await expect(git).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('release-note-save')))
    await git.getByRole('button', { name: 'Commit all changes', exact: true }).click()
    await expect(git.getByRole('status')).toHaveText('Git action completed')
    await git.getByRole('button', { name: 'Pull', exact: true }).click()
    await expect(git.getByRole('status')).toHaveText('Pulled fixture')
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
    await expect(editor).toHaveText('Pulled note')
    const files = await page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:quick-notes:v1')!))
    expect(files).toEqual([expect.objectContaining({ relativePath: 'Moved/sample.md', content: 'Pulled note' })])
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('quick-note-git-actions')!))).toEqual([
      { action: 'commit', content: 'Latest draft' },
      { action: 'pull', content: 'Latest draft' }
    ])
  })

  test('keeps a failed save in the editor and requires confirmation before Git discards it', async ({ page }) => {
    await page.goto('/?surface=quick-note')
    const editor = page.getByRole('textbox', { name: 'Quick Note Markdown content' })
    await expect(editor).toHaveText('Original note')
    await page.evaluate(() => localStorage.setItem('quick-note-fail-save', 'true'))
    await editor.fill('Unsaved note')
    await page.getByRole('button', { name: 'Git sync (1)', exact: true }).click()
    const git = page.getByRole('dialog', { name: 'Quick Note Vault Git' })
    const alert = git.getByRole('alert')
    await expect(alert).toContainText('The current note could not be saved')
    await git.getByRole('button', { name: 'Pull', exact: true }).click()
    await expect(alert).toContainText('The current note could not be saved')
    expect(await page.evaluate(() => localStorage.getItem('quick-note-git-actions'))).toBeNull()

    await page.evaluate(() => localStorage.removeItem('quick-note-fail-save'))
    await git.getByRole('button', { name: 'Refresh', exact: true }).click()
    await git.getByRole('button', { name: /sample\.md/ }).click()
    const discard = git.getByRole('button', { name: 'Discard change', exact: true })
    await discard.click()
    const confirmation = git.getByRole('dialog', { name: 'Discard', exact: true })
    await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(discard).toBeFocused()
    expect(await page.evaluate(() => localStorage.getItem('quick-note-git-actions'))).toBeNull()

    await discard.click()
    await confirmation.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(git.getByRole('status')).toHaveText('Git action completed')
    await git.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(editor).toHaveText('Original note')
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('quick-note-git-actions')!))).toEqual([
      { action: 'discard', content: 'Unsaved note' }
    ])
  })
})

test('File Preview fills the workspace and restores per-file reading controls', async ({ page }) => {
  await page.goto('/?surface=file-preview')
  const preview = page.locator('.file-preview-workbench')
  const drop = page.getByRole('button', { name: /Drop files to preview/ })
  await expect(drop).toBeVisible()
  await expect.poll(async () => (await drop.boundingBox())?.height).toBeGreaterThan(750)
  await preview.locator('input[type="file"]').setInputFiles([
    { name: 'first.txt', mimeType: 'text/plain', buffer: Buffer.from('One needle\nTwo needles\n') },
    { name: 'second.json', mimeType: 'application/json', buffer: Buffer.from('{"count":9007199254740993}') }
  ])

  const files = page.getByRole('navigation', { name: 'Files in this batch' })
  await expect(files.getByRole('button', { name: /first.txt/ })).toHaveAttribute('aria-current', 'true')
  await expect(preview.locator('.cm-content')).toHaveText(/One needle/)
  await page.getByRole('checkbox', { name: 'Wrap lines' }).uncheck()
  await page.getByRole('button', { name: 'Find', exact: true }).click()
  await page.getByRole('textbox', { name: 'Find', exact: true }).fill('needle')

  await page.getByRole('button', { name: 'Next file' }).click()
  await expect(files.getByRole('button', { name: /second.json/ })).toHaveAttribute('aria-current', 'true')
  await expect(preview.locator('.cm-content')).toHaveText(/9007199254740993/)
  await expect(page.getByRole('checkbox', { name: 'Wrap lines' })).toBeChecked()

  await page.getByRole('button', { name: 'Previous file' }).click()
  await expect(page.getByRole('checkbox', { name: 'Wrap lines' })).not.toBeChecked()
  await expect(page.getByRole('textbox', { name: 'Find', exact: true })).toHaveValue('needle')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(drop).toBeVisible()

  await drop.evaluate((target) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['Previewed from a drop'], 'dropped.txt', { type: 'text/plain' }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  })
  await expect(files.getByRole('button', { name: /dropped.txt/ })).toHaveAttribute('aria-current', 'true')
  await expect(preview.locator('.cm-content')).toHaveText('Previewed from a drop')
})

test('File Preview searches from the toolbar and keeps the same reader when changing format or encoding', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 760, height: 560 })
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      if (this.name === 'tokens.json') {
        const root = document.documentElement
        root.dataset.previewReads = String(Number(root.dataset.previewReads ?? 0) + 1)
      }
      return read.call(this)
    }
  })
  await page.goto('/?surface=file-preview')
  const raw = '{"id":9007199254740993,"value":"a.b A.B","other":"abb"}'
  await page.locator('input[type="file"]').setInputFiles({ name: 'tokens.json', mimeType: 'application/json', buffer: Buffer.from(raw) })
  const editor = page.getByRole('textbox', { name: 'File content preview' })
  await expect(editor).toContainText('9007199254740993')
  const reads = await page.locator('html').getAttribute('data-preview-reads')
  expect(Number(reads)).toBeGreaterThan(0)
  await editor.evaluate((element) => { element.dataset.originalReader = 'true' })

  const choose = page.locator('.file-preview-toolbar').getByRole('button', { name: 'Choose files', exact: true })
  await choose.press('ControlOrMeta+f')
  const find = page.getByRole('textbox', { name: 'Find', exact: true })
  await expect(find).toBeFocused()
  await find.fill('a.b')
  const bar = page.locator('.file-preview-find')
  await expect(bar.getByRole('textbox')).toHaveCount(1)
  await expect(bar.getByRole('checkbox', { name: 'Use regex' })).toHaveCount(0)
  await expect(bar.getByText('Found: 2')).toBeVisible()
  await bar.getByRole('checkbox', { name: 'Match case' }).check()
  await expect(bar.getByText('Found: 1')).toBeVisible()
  const barHeight = await bar.evaluate((element) => element.clientHeight)
  await find.press('Enter')
  await find.press('Enter')
  await expect(page.locator('.toast--info').first()).toContainText('Reached the last match')
  await expect(find).toBeFocused()
  expect(await bar.evaluate((element) => element.clientHeight)).toBe(barHeight)
  await editor.press('ControlOrMeta+f')
  await expect(find).toBeFocused()
  await expect(find).toHaveValue('a.b')
  await choose.press('Escape')
  await expect(bar).toHaveCount(0)
  await expect(editor).toBeFocused()

  await page.getByRole('checkbox', { name: 'Format JSON' }).uncheck()
  await expect(editor).toHaveText(raw)
  await page.getByRole('combobox', { name: 'Encoding' }).selectOption('utf-8')
  await expect(editor).toHaveAttribute('data-original-reader', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-preview-reads', reads!)
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect(page.getByText('Preview copied', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(raw)
})

test('File Preview accepts mixed drops over the reader and retains the batch at the file count limit', async ({ page }) => {
  const pdf = await PDFDocument.create()
  pdf.addPage([360, 500])
  pdf.addPage([360, 500])
  const pdfBytes = Array.from(await pdf.save())
  await page.setViewportSize({ width: 760, height: 560 })
  await page.goto('/?surface=file-preview')
  await page.locator('input[type="file"]').setInputFiles({ name: 'original.txt', mimeType: 'text/plain', buffer: Buffer.from('Original batch') })
  const editor = page.getByRole('textbox', { name: 'File content preview' })
  await expect(editor).toHaveText('Original batch')
  await editor.evaluate((element, pdfBytes) => {
    const files = new DataTransfer()
    files.items.add(new File(['<b>Read as source</b>'], 'source.html', { type: 'text/html' }))
    files.items.add(new File([new Uint8Array([97, 0, 98])], 'binary.txt'))
    files.items.add(new File([new Uint8Array(pdfBytes)], 'two-pages.pdf', { type: 'application/pdf' }))
    element.addEventListener('drop', (event) => event.stopPropagation(), { once: true })
    element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: files }))
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: files }))
  }, pdfBytes)
  const batch = page.getByRole('navigation', { name: 'Files in this batch' })
  await expect(batch.getByRole('button')).toHaveCount(3)
  await expect(editor).toHaveText('<b>Read as source</b>')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('alert')).toContainText('contains binary data')
  await page.getByRole('button', { name: 'Next file', exact: true }).click()
  const rendered = page.locator('canvas[data-rendered="true"]')
  await expect(rendered).toHaveAttribute('data-page', '1')
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await expect(rendered).toHaveAttribute('data-page', '2')

  await page.locator('.file-preview-workbench').evaluate((element) => {
    const files = new DataTransfer()
    for (let position = 0; position < 101; position++) files.items.add(new File(['text'], `${position}.txt`))
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: files }))
  })
  await expect(page.getByRole('alert')).toContainText('Up to 100 files per batch')
  await expect(batch.getByRole('button')).toHaveCount(3)
  await expect(rendered).toHaveAttribute('data-page', '2')

  await batch.getByRole('button', { name: /source.html/ }).click()
  await batch.getByRole('button', { name: /two-pages.pdf/ }).click()
  await expect(rendered).toHaveAttribute('data-page', '2')
})

test('File Preview finds the correct text after Windows line breaks with focus outside the editor', async ({ page }) => {
  await page.goto('/')
  const navigation = page.locator('.tool-nav')
  const preview = navigation.getByRole('button', { name: 'Quick File Preview', exact: true })
  await preview.click()
  await page.getByTestId('preview-file-input').setInputFiles({
    name: 'windows.txt', mimeType: 'text/plain', buffer: Buffer.from('one\r\ntwo\r\nneedle here')
  })
  const editor = page.getByRole('textbox', { name: 'File content preview' })
  await expect(editor).toContainText('needle here')
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await page.keyboard.press('ControlOrMeta+f')
  const find = page.getByRole('textbox', { name: 'Find', exact: true })
  await expect(find).toBeFocused()
  await find.fill('needle')
  await find.press('ArrowDown')
  await expect(editor).toBeFocused()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('needle')
  await editor.press('ControlOrMeta+f')
  await find.press('ArrowUp')
  await expect(editor).toBeFocused()
  await editor.press('ControlOrMeta+f')
  await page.getByRole('button', { name: 'Next occurrence' }).click()
  await expect(editor).toBeFocused()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('needle')
  await page.keyboard.press('Escape')
  await expect(find).toHaveCount(0)

  await navigation.getByRole('button', { name: 'Calculator', exact: true }).click()
  await expect(editor).toBeHidden()
  const unhandled = await page.evaluate(() => window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true })
  ))
  expect(unhandled).toBe(true)
  await preview.click()
  await expect(editor).toBeVisible()
  await expect(find).toHaveCount(0)
  await editor.press('ControlOrMeta+f')
  await expect(find).toHaveValue('needle')
})

test('File Preview retains independent image and PDF zoom, including changes during loading', async ({ page }) => {
  // Older system WebViews can lack these APIs even when Chromium supports them.
  await page.addInitScript(() => {
    Reflect.deleteProperty(Promise, 'try')
    Reflect.deleteProperty(Uint8Array.prototype, 'toHex')
    Reflect.deleteProperty(Uint8Array.prototype, 'toBase64')
  })
  const pdf = await PDFDocument.create()
  pdf.addPage([360, 500])
  pdf.addPage([360, 500])
  const buffer = Buffer.from(await pdf.save())
  await page.goto('/?surface=file-preview')
  await page.getByTestId('preview-file-input').evaluate(async (element: HTMLInputElement, bytes) => {
    const read = File.prototype.arrayBuffer
    const gate = new Promise<void>(resolve => window.addEventListener('resume-pdf', () => resolve(), { once: true }))
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'two.pdf') await gate
      return read.call(this)
    }
    const canvas = document.createElement('canvas')
    canvas.width = 1600
    canvas.height = 800
    const image = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))
    const files = new DataTransfer()
    files.items.add(new File([image], 'wide.png', { type: 'image/png' }))
    files.items.add(new File([new Uint8Array(bytes)], 'two.pdf', { type: 'application/pdf' }))
    element.files = files.files
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }, Array.from(buffer))
  const image = page.getByRole('img', { name: 'wide.png' })
  await expect(page.getByRole('button', { name: 'Fit window' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.file-preview-options')).toContainText('1600 × 800')
  await page.getByRole('button', { name: '100%', exact: true }).click()
  await expect(image).toHaveCSS('width', '1600px')
  await page.getByRole('button', { name: 'Zoom out' }).click()
  await expect(image).toHaveCSS('width', '1280px')
  const next = page.getByRole('button', { name: 'Next file' })
  await next.click()
  const nextPage = page.getByRole('button', { name: 'Next page' })
  await expect(nextPage).toBeDisabled()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.evaluate(() => window.dispatchEvent(new Event('resume-pdf')))
  const rendered = page.locator('.file-preview-pdf canvas[data-rendered="true"]')
  await expect(rendered).toHaveAttribute('data-page', '1')
  await nextPage.click()
  await expect(rendered).toHaveAttribute('data-page', '2')
  await page.getByRole('button', { name: 'Previous file' }).click()
  await expect(image).toHaveCSS('width', '1280px')
  await next.click()
  await expect(rendered).toHaveAttribute('data-page', '2')
  await expect(page.locator('.file-preview-options')).toContainText('125%')
  await page.getByTestId('preview-file-input').setInputFiles({ name: 'two.pdf', mimeType: 'application/pdf', buffer })
  await expect(rendered).toHaveAttribute('data-page', '1')
  await expect(page.locator('.file-preview-options')).toContainText('100%')
})

test('Batch Rename keeps its control rows aligned and the empty table fills the workspace', async ({ page }) => {
  await page.goto('/?surface=batch-rename')
  const table = page.locator('.batch-rename-table-wrap')
  await expect.poll(async () => (await table.boundingBox())?.height).toBeGreaterThan(520)
  await expect(page.getByRole('button', { name: 'Preview rename' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Rename files' })).toBeDisabled()
  await expect(page.getByRole('spinbutton', { name: 'Starting number' })).toBeDisabled()
  await page.getByRole('checkbox', { name: 'Sequential numbering' }).check()
  await expect(page.getByRole('spinbutton', { name: 'Starting number' })).toBeEnabled()
})

test('Batch Rename invalidates conflicts and previews, numbers in file order and restores names', async ({ page }) => {
  await mockBatchRename(page)
  await page.goto('/?surface=batch-rename')
  const select = page.getByRole('button', { name: 'Select files' })
  const all = page.getByLabel('Select all files')
  const preview = page.getByRole('button', { name: 'Preview rename' })
  const run = page.getByRole('button', { name: 'Rename files' })
  const undo = page.getByRole('button', { name: 'Undo last batch' })
  await select.click()
  await expect(all).toBeChecked()
  await all.uncheck()
  await expect(preview).toBeDisabled()
  await all.check()
  await page.getByLabel('Prefix').fill('new_')
  await preview.click()
  await expect(page.locator('.batch-rename-row--conflict')).toContainText('Name already exists')
  await expect(page.getByRole('alert')).toContainText('cannot run')
  await expect(run).toBeDisabled()
  await page.getByLabel('beta.txt').uncheck()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await preview.click()
  await expect(run).toBeEnabled()
  await page.getByLabel('Sequential numbering').check()
  await expect(run).toBeDisabled()
  await page.getByLabel('beta.txt').check()
  await preview.click()
  await page.getByLabel('alpha.txt').uncheck()
  await expect(run).toBeDisabled()
  await page.getByLabel('alpha.txt').check()
  await page.getByLabel('Starting number').fill('7')
  await preview.click()
  const names = page.locator('.batch-rename-new-name')
  await expect(names).toHaveText(['new_alpha_007.txt', 'new_beta_008.txt'])
  await select.click() // Cancelling a second picker keeps the plan.
  await run.click()
  await expect(page.locator('.batch-rename-notice')).toContainText('Renamed 2 files')
  await expect(page.getByLabel('new_alpha_007.txt')).toBeChecked()
  await expect(names).toHaveText(['—', '—'])
  await undo.click()
  await expect(page.locator('.batch-rename-notice')).toContainText('Restored the names of 2 files')
  await expect(page.getByLabel('alpha.txt')).toBeChecked()
  await expect(undo).toBeDisabled()
})

test('Batch Rename recovery takes precedence over a delayed status and an old preview', async ({ page }) => {
  await mockBatchRename(page, true)
  await page.goto('/?surface=batch-rename')
  await page.getByRole('button', { name: 'Select files' }).click()
  await page.getByLabel('Prefix').fill('safe_')
  const preview = page.getByRole('button', { name: 'Preview rename' })
  const run = page.getByRole('button', { name: 'Rename files' })
  await preview.click()
  await expect(run).toBeEnabled()
  await page.evaluate(() => {
    window.dispatchEvent(new Event('batch-recovery'))
    window.dispatchEvent(new Event('resolve-status'))
  })
  await expect(page.getByRole('alert')).toContainText('/Samples/journal.json')
  await expect(preview).toBeDisabled()
  await expect(run).toBeDisabled()
  await page.getByRole('button', { name: 'Recover unfinished operation' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(preview).toBeEnabled()
  await expect(run).toBeDisabled()
})

test('Settings open in the workspace and returning restores the selected tool', async ({ page }) => {
  await page.goto('/')
  const json = page.locator('.tool-nav').getByRole('button', { name: 'JSON', exact: true })
  await json.click()
  const workspace = page.locator('.json-workbench')
  await expect(workspace).toBeVisible()
  const popup = page.waitForEvent('popup', { timeout: 500 }).catch(() => null)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.locator('.settings-page')
  await expect(settings.getByRole('heading', { name: 'General' })).toBeVisible()
  expect(await popup).toBeNull()
  await expect(workspace).toBeHidden()
  await settings.getByRole('button', { name: 'Back to workspace' }).click()
  await expect(workspace).toBeVisible()
  await expect(json).toHaveAttribute('aria-current', 'page')

  await page.locator('.tool-nav').getByRole('button', { name: 'Translation', exact: true }).click()
  await page.getByRole('combobox', { name: 'Provider' }).selectOption('deepl')
  await page.getByRole('button', { name: 'DeepL API key settings' }).click()
  await expect(settings.getByRole('heading', { name: 'Tool Defaults' })).toBeVisible()
})

test('settings recover invalid preferences independently and preserve groups and drafts after saving', async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'mootool-next-tauri:settings'
    if (localStorage.getItem('settings-seeded')) return
    localStorage.setItem('settings-seeded', '1')
    localStorage.setItem(key, JSON.stringify({
      general: { language: 'en-US', closeBehavior: 'other' },
      appearance: { accentColor: 'obsolete', theme: 'dark', interfaceStyle: 'missing' },
      layout: { customGroups: [
        { id: 'work', name: 'Work', toolIds: ['json', 'missing', 'json'] },
        { id: 'work', name: 'Review', toolIds: ['pdf'] },
        { name: 'Notes', toolIds: ['quick-note'] }
      ] },
      runtime: { drafts: { python: 'print(1)' } },
      tools: { qrCodeSize: -1, qrErrorCorrection: '?', randomStringLength: 9999 },
      network: { requestTimeoutMs: 1256.6 },
      vault: { autoCommitInactiveSeconds: 4000, autoPullMinutes: -1 }
    }))
  })
  await page.goto('/')
  const names = page.locator('.tool-nav .tool-group--custom > h2')
  await expect(names).toHaveText(['Work', 'Review', 'Notes'])
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'blue')
  await expect(page.locator('html')).toHaveAttribute('data-interface-style', 'modern')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.locator('.settings-page')
  await settings.getByRole('button', { name: 'Tool Defaults', exact: true }).click()
  const size = settings.getByRole('spinbutton', { name: 'QR code size' })
  await expect(size).toHaveValue('120')
  await expect(settings.getByRole('combobox', { name: 'QR error correction' })).toHaveValue('M')
  await expect(settings.getByRole('spinbutton', { name: 'Random string length' })).toHaveValue('4096')
  await size.fill('480')
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!))
  await expect.poll(stored).toMatchObject({
    tools: { qrCodeSize: 480, qrErrorCorrection: 'M', randomStringLength: 4096 },
    network: { requestTimeoutMs: 1257 },
    vault: { autoCommitInactiveSeconds: 3600, autoPullMinutes: 0 },
    runtime: { drafts: { java: '', node: '', python: 'print(1)', groovy: '' } },
    layout: { customGroups: [{ id: 'work', toolIds: ['json'] }, { id: 'work-2' }, { id: 'custom-3' }] }
  })
  await page.reload()
  await expect(names).toHaveText(['Work', 'Review', 'Notes'])
})

test('settings controls follow the interface style and retain theme and accent after reload', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 720 })
  await page.goto('/')
  const settings = page.locator('.settings-page')
  const openAppearance = async () => {
    await page.locator('.sidebar-settings-button').click()
    await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
  }
  await openAppearance()
  await expect(settings.locator('.settings-page__header')).toHaveAttribute('data-tauri-drag-region')
  await expect(settings.getByRole('button', { name: 'Back to workspace' })).not.toHaveAttribute('data-tauri-drag-region')
  const style = settings.getByRole('combobox', { name: 'Interface style' })
  const toggle = settings.getByRole('switch', { name: 'Unified workspace background' })
  for (const [id, width] of [['modern', 38], ['quiet', 38], ['hero', 40], ['claude', 40], ['smartisan', 40], ['miui-v5', 42]] as const) {
    await style.selectOption(id)
    await expect(page.locator('html')).toHaveAttribute('data-interface-style', id)
    await expect(toggle).toHaveCSS('width', `${width}px`)
    expect(await settings.locator('.settings-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  const dark = settings.getByRole('button', { name: 'Dark', exact: true })
  const purple = settings.getByRole('button', { name: 'Accent purple' })
  await dark.click()
  await purple.click()
  await settings.getByText('Theme', { exact: true }).click()
  await settings.getByText('Accent', { exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(purple).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await openAppearance()
  await expect(style).toHaveValue('miui-v5')
  await expect(dark).toHaveAttribute('aria-pressed', 'true')
  await expect(purple).toHaveAttribute('aria-pressed', 'true')
  await settings.getByRole('button', { name: 'Back to workspace' }).click()
  await expect(settings).toHaveCount(0)
})

test('settings rows keep controls reachable when the navigation pane is widened', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 720 })
  await page.goto('/')
  await page.locator('.sidebar-settings-button').click()
  const settings = page.locator('.settings-page')
  await movePaneDivider(page, settings.getByRole('separator'), 400)
  await expect(settings.locator('.settings-content')).toHaveCSS('width', '420px')
  for (const name of ['General', 'Appearance', 'Layout & Habits', 'Editor', 'Network', 'Vault', 'Tool Defaults', 'Shortcuts']) {
    await settings.locator('.settings-nav').getByRole('button', { name, exact: true }).click()
    const rows = settings.locator('.setting-row:visible')
    await expect(rows.first()).toBeVisible()
    expect(await rows.evaluateAll(elements => elements
      .filter(el => el.scrollWidth > el.clientWidth || el.querySelector('.setting-row__control')!.scrollWidth > el.clientWidth)
      .map(el => el.querySelector('.setting-row__label')?.textContent)), name).toEqual([])
  }
})

test('global shortcut settings validate combinations and restore the saved switch state', async ({ page }) => {
  await page.goto('/')
  const openShortcuts = async () => {
    await page.locator('.sidebar-settings-button').click()
    await page.locator('.settings-nav').getByRole('button', { name: 'Shortcuts' }).click()
  }
  await openShortcuts()
  const panel = page.locator('.global-shortcut-settings')
  const toggle = panel.getByRole('switch', { name: 'Enable global command palette shortcut' })
  const input = panel.getByRole('textbox', { name: 'Global shortcut combination' })
  const original = await input.inputValue()
  const primary = await page.evaluate(() => navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl')
  await expect(page.locator('.settings-page kbd:visible')).toHaveText([primary + '+K', primary + '+,'])
  await input.fill('Ctrl+K')
  await expect(panel.getByRole('alert')).toContainText('conflicts')
  await expect(toggle).toBeDisabled()
  await input.fill('Ctrl+Alt+M')
  await toggle.focus()
  await toggle.press('Space')
  await expect(toggle).toBeChecked()
  await page.reload()
  await openShortcuts()
  await expect(toggle).toBeChecked()
  await expect(input).toHaveValue('Ctrl+Alt+M')
  await input.fill('Shift')
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await panel.getByRole('button', { name: 'Restore default combination' }).click()
  await expect(input).toHaveValue(original)
  await expect(panel.getByRole('alert')).toHaveCount(0)
})

test('window material persists the preference separately from the running window', async ({ page }) => {
  await materialPreferences(page)
  await page.setViewportSize({ width: 1080, height: 720 })
  const openAppearance = async () => {
    await page.locator('.sidebar-settings-button').click()
    await page.locator('.settings-nav').getByRole('button', { name: 'Appearance' }).click()
  }
  await page.goto('/')
  await openAppearance()
  const mode = page.getByRole('combobox', { name: 'Window material' })
  const status = page.locator('.window-material-status')
  await expect(mode).toHaveValue('auto')
  await expect(status).toContainText('Solid surfaces on this platform')
  await mode.selectOption('solid')
  await expect(page.locator('html')).toHaveAttribute('data-control-material', 'solid')
  await expect(status).toContainText('Restart the app')
  await mode.selectOption('auto')
  await expect(status).not.toContainText('Restart the app')
  await mode.selectOption('liquid-glass')
  await expect(status).toContainText('Restart the app')
  await expect(page.locator('html')).toHaveAttribute('data-control-material', 'glass')
  await page.reload()
  await openAppearance()
  await expect(mode).toHaveValue('liquid-glass')
  await expect(status).not.toContainText('Restart the app')
  await expect(status).toContainText('Current material: Solid')
  expect(await page.locator('.window-material-row').evaluate(row => row.scrollWidth <= row.clientWidth)).toBe(true)
})

test('window material responds to contrast changes without changing the saved selection', async ({ page }) => {
  const setPreferences = await materialPreferences(page)
  await page.route('**/src/platform/api/windowMaterialApi.ts', route => route.fulfill({
    contentType: 'application/javascript',
    body: `export async function getWindowMaterialStatus() {
      return { requested: 'auto', effective: 'liquid-glass', reason: 'selected' }
    }`
  }))
  await page.goto('/')
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-window-material', 'liquid-glass')
  await expect(page.locator('.app-shell')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.sidebar')).toHaveCSS('background-image', /linear-gradient/)
  await setPreferences('dark')
  await expect(root).toHaveAttribute('data-theme', 'dark')
  for (const layer of ['html', 'body', '#root', '.app-shell']) {
    await expect(page.locator(layer)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  }
  await expect(page.locator('.sidebar')).toHaveCSS('background-image', /linear-gradient/)
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: 'Appearance' }).click()
  const status = page.locator('.window-material-status')
  await expect(status).toContainText('Current material: Liquid Glass')
  for (const preference of ['contrast', 'reduce'] as const) {
    await setPreferences('dark', preference)
    await expect(root).toHaveAttribute('data-window-material', 'solid')
    await expect(root).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(status).toContainText('accessibility preferences')
    await expect(page.getByRole('combobox', { name: 'Window material' })).toHaveValue('auto')
    await setPreferences('dark')
    await expect(root).toHaveAttribute('data-window-material', 'liquid-glass')
    await expect(status).not.toContainText('Restart the app')
  }
})

test('home page opens the Electron project and contributor destinations', async ({ page }) => {
  await page.addInitScript(() => {
    window.open = (url, target, features) => {
      sessionStorage.setItem('external', JSON.stringify([url, target, features]))
      return null
    }
  })
  await page.goto('/')
  for (const [name, url] of [
    ['Gitee', 'https://gitee.com/zhoubochina/MooTool'],
    ['felixnan168', 'https://gitee.com/felixnan168'],
    ['Lyp', 'https://gitee.com/L1yp']
  ]) {
    await page.locator('.home-page button').filter({ hasText: name }).click()
    expect(await page.evaluate(() => sessionStorage.getItem('external')))
      .toEqual(JSON.stringify([url, '_blank', 'noopener,noreferrer']))
  }
})

test('General, Appearance and Data Directory save immediately', async ({ page }) => {
  await page.route('**/src/platform/api/backupApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      backupApi.getInfo = async () => {
        const { data } = JSON.parse(localStorage.getItem('mootool-next-tauri:settings'));
        const root = data?.directory || '/opt/example/default-data';
        return {
          defaultDataDirectory: '/opt/example/default-data',
          databasePath: root + '/mootool-tauri.sqlite3',
          settingsPath: '/opt/example/config/mootool-tauri.json',
          imagesPath: root + '/images'
        };
      };
      backupApi.openLocation = async (location) => localStorage.setItem('opened-backup-location', location);
      backupApi.chooseExportDirectory = async () => '/opt/example/exports';
      backupApi.exportTo = async (_, kind) => {
        localStorage.setItem('exported-backup-kind', kind);
        return { backupPath: '/opt/example/exports/' + kind };
      };
    ` })
  })
  await page.goto('/')
  const settings = page.locator('.settings-page')
  const categories = settings.getByRole('navigation', { name: 'Settings' })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(settings.getByRole('heading', { name: 'General' })).toBeVisible()
  const maximize = settings.getByRole('switch', { name: /start maximized/i })
  await maximize.click()
  await expect(maximize).toBeChecked()
  await categories.getByRole('button', { name: 'Appearance' }).click()
  await settings.getByRole('button', { name: 'Dark', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  const data = categories.getByRole('button', { name: 'Data & Backup', exact: true })
  const directory = settings.getByRole('textbox', { name: 'Data directory', exact: true })
  await data.click()
  await expect(directory).toHaveAttribute('placeholder', '/opt/example/default-data')
  await directory.fill('  /opt/example/mootool-data  ')
  await directory.press('Enter')
  await expect(directory).toHaveValue('/opt/example/mootool-data')
  await expect(settings.getByText('/opt/example/mootool-data/images', { exact: true })).toBeVisible()
  await expect(settings.getByRole('button', { name: 'Save settings' })).toHaveCount(0)

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(maximize).toBeChecked()
  await data.click()
  await expect(directory).toHaveValue('/opt/example/mootool-data')
  await settings.getByRole('button', { name: 'Open Folder Settings File', exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem('opened-backup-location'))).toBe('settings')

  for (const [label, kind] of [['Data File', 'database'], ['Settings File', 'settings'], ['Image Directory', 'images']]) {
    const row = settings.locator('.settings-backup-row').filter({ hasText: label })
    await row.getByRole('button', { name: 'Export', exact: true }).click()
    await expect(settings.getByRole('status')).toHaveText(`Backup created: /opt/example/exports/${kind}`)
    expect(await page.evaluate(() => localStorage.getItem('exported-backup-kind'))).toBe(kind)
  }
  await settings.getByRole('button', { name: 'Full Backup', exact: true }).click()
  await expect(settings.getByRole('status')).toHaveText('Backup created: /opt/example/exports/all')
  await directory.fill('')
  await directory.press('Tab')
  await expect(settings.getByText('/opt/example/default-data/images', { exact: true })).toBeVisible()
})

test('dark tool canvases match in the shell, standalone views and HTTP response window', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
    general: { language: 'en-US' },
    appearance: { theme: 'dark', interfaceStyle: 'modern', windowMaterial: 'solid' }
  })))
  const canvas = 'rgb(25, 26, 28)'
  const checkEditor = async () => {
    const editor = page.locator('.text-code-editor:visible').first()
    await expect(editor.locator('.cm-editor')).toHaveCSS('background-color', canvas)
    await expect(editor.locator('.cm-gutters')).toHaveCSS('background-color', canvas)
    await expect(editor.locator('.cm-activeLine')).toHaveCSS('background-color', 'rgba(37, 38, 44, 0.5)')
    await expect(editor.locator('.cm-activeLineGutter').first()).toHaveCSS('background-color', 'rgb(31, 32, 36)')
  }
  await page.goto('/')
  await page.locator('.tool-nav').getByRole('button', { name: 'Code Runner', exact: true }).click()
  await expect(page.locator('.sidebar')).toHaveCSS('background-color', 'rgb(36, 36, 38)')
  await expect(page.locator('.runtime-workbench')).toHaveCSS('background-color', canvas)
  await checkEditor()
  await page.goto('/?surface=runtime')
  await checkEditor()
  await page.goto('/?surface=cron')
  await expect(page.locator('.cron-fields input').first()).toHaveCSS('background-color', canvas)
  await page.goto('/?surface=http-response')
  await expect(page.locator('.http-response-window .cm-editor')).toHaveCSS('background-color', canvas)
})

test('runtime paths save from the settings page and refresh the open Code Runner', async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'mootool-next-tauri:settings'
    const stored = JSON.parse(localStorage.getItem(key) || '{}')
    if (stored.runtime) return
    localStorage.setItem(key, JSON.stringify({ ...stored, runtime: { autoDetect: false } }))
  })
  for (const api of ['runtimeApi', 'codeRuntimeApi']) {
    await page.route(`**/src/platform/api/${api}.ts`, async (route) => {
      const response = await route.fetch()
      const method = api === 'runtimeApi' ? 'detectRuntimes' : 'detect'
      await route.fulfill({ response, body: `${await response.text()}
        ${api}.${method} = async () => {
          const { runtime } = JSON.parse(localStorage.getItem('mootool-next-tauri:settings'));
          const command = runtime.nodePath || 'node';
          await new Promise(resolve => setTimeout(resolve, 250));
          return [{ id: 'node', available: !!runtime.nodePath, command, version: runtime.nodePath ? 'Node fixture v24' : '' }];
        };
        ${api === 'codeRuntimeApi' ? `codeRuntimeApi.run = async (spec) => ({
          command: spec.runtime, exitCode: 0, stdout: 'Node fixture output', stderr: '', durationMs: 1,
          timedOut: false, cancelled: false, truncated: false
        });` : ''}
      ` })
    })
  }
  await page.goto('/')
  await page.locator('.tool-nav').getByRole('button', { name: 'Code Runner', exact: true }).click()
  await page.getByRole('tab', { name: 'Node.js', exact: true }).click()
  const run = page.getByRole('button', { name: 'Run', exact: true })
  await expect(run).toBeDisabled()
  await page.getByRole('button', { name: 'Open runtime settings', exact: true }).click()
  const settings = page.locator('.settings-page')
  await expect(settings.getByRole('heading', { name: 'Local Runtimes', exact: true })).toBeVisible()
  const detect = settings.getByRole('button', { name: 'Detect again', exact: true })
  const node = settings.getByRole('textbox', { name: 'Node.js path', exact: true })
  await expect(node).toHaveAttribute('placeholder', 'node')
  await detect.click()
  await expect(detect).toBeDisabled()
  await expect(detect).toBeEnabled()
  await node.fill('   custom-node   ')
  await expect(settings.getByRole('button', { name: 'Save settings' })).toHaveCount(0)
  await node.press('Enter')
  await expect(node).toHaveValue('custom-node')
  await expect(settings.getByText('Node fixture v24', { exact: true })).toBeVisible()
  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).runtime)
  expect(persisted.nodePath).toBe('custom-node')
  expect(persisted).not.toHaveProperty('autoDetect')
  await settings.getByRole('button', { name: 'Back to workspace' }).click()
  await expect(page.locator('.runtime-command-path')).toHaveText('custom-node')
  await expect(run).toBeEnabled()
  await run.click()
  await expect(page.locator('.runtime-stdout')).toHaveText('Node fixture output')
  await page.getByRole('button', { name: 'Run Options', exact: true }).click()
  await page.getByRole('textbox', { name: 'Program arguments' }).fill('"unfinished')
  await page.keyboard.press('Escape')
  await run.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Runtime arguments contain an unclosed quote' })).toBeVisible()
  await expect(page.locator('.runtime-stdout')).toHaveText('Node fixture output')
  await expect(page.locator('.runtime-output-state')).toHaveText('Run completed')
})

test('Code Runner isolates language drafts and supports paired delimiters and line deletion', async ({ page }) => {
  await page.goto('/?surface=runtime')
  const editor = page.getByRole('textbox', { name: 'Runtime source' })
  const path = page.locator('.runtime-command-path')
  await expect(path).toHaveText('Java was not detected')
  await page.setViewportSize({ width: 1120, height: 800 })
  await expect(path).toBeHidden()
  await expect(page.locator('.runtime-missing-banner')).toBeVisible()
  await page.setViewportSize({ width: 1121, height: 800 })
  await expect(path).toBeVisible()
  await editor.fill('java draft')
  await page.getByRole('tab', { name: 'Python', exact: true }).click()
  await expect(editor).not.toHaveText('java draft')
  const python = await editor.innerText()
  await editor.press('ControlOrMeta+z')
  expect(await editor.innerText()).toBe(python)
  await editor.fill('print')
  await editor.press('End')
  await editor.pressSequentially('(')
  await expect(editor).toHaveText('print()')
  await editor.press('Backspace')
  await expect(editor).toHaveText('print')
  await editor.press('ControlOrMeta+d')
  await expect(editor).toHaveText('')
  await editor.press('ControlOrMeta+z')
  await expect(editor).toHaveText('print')
  await page.getByRole('tab', { name: 'Java / Groovy', exact: true }).click()
  await expect(editor).toHaveText('java draft')
})

test('Code Runner saves only edited fields while another window updates drafts and options', async ({ page }) => {
  await page.goto('/?surface=runtime')
  const editor = page.getByRole('textbox', { name: 'Runtime source' })
  const options = page.getByRole('button', { name: 'Run Options', exact: true })
  const args = page.getByRole('textbox', { name: 'Program arguments' })
  const directory = page.getByRole('textbox', { name: 'Working directory' })
  const languages = page.getByRole('tablist', { name: 'Code Runner' })
  await editor.fill('class LocalEdit {}')
  await options.click()
  await expect(args).toHaveAttribute('maxlength', '2000')
  await expect(directory).toHaveAttribute('maxlength', '1000')
  await args.fill('--local')
  await page.evaluate(() => {
    const key = 'mootool-next-tauri:settings'
    const prior = JSON.parse(localStorage.getItem(key) ?? '{}')
    const newValue = JSON.stringify({
      ...prior, revision: (prior.revision ?? 0) + 1,
      runtime: {
        ...prior.runtime, pythonPath: 'custom-python',
        drafts: { ...prior.runtime?.drafts, python: 'print("remote")' },
        options: { ...prior.runtime?.options, java: { arguments: '--remote', workingDirectory: '/remote' } }
      }
    })
    localStorage.setItem(key, newValue)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }))
  })
  await expect(directory).toHaveValue('/remote')
  await expect(args).toHaveValue('--local')
  await page.keyboard.press('Escape')
  await expect(editor).toHaveText('class LocalEdit {}')
  await languages.getByRole('tab', { name: 'Python' }).click()
  await expect(editor).toHaveText('print("remote")')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).runtime))
    .toMatchObject({
      pythonPath: 'custom-python',
      drafts: { java: 'class LocalEdit {}', python: 'print("remote")', node: '', groovy: '' },
      options: { java: { arguments: '--local', workingDirectory: '/remote' } }
    })
  await editor.fill('')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).runtime.drafts.python)).toBe('')
  await expect(editor).toHaveText('')
  await page.reload()
  await expect(editor).toHaveText('class LocalEdit {}')
  await options.click()
  await expect(args).toHaveValue('--local')
  await expect(directory).toHaveValue('/remote')
})

test('Code Runner keeps options per runtime and separates streamed output from the next session', async ({ page }) => {
  await page.route('**/src/platform/api/codeRuntimeApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      codeRuntimeApi.detect = async () => ['java', 'groovy', 'python', 'node'].map(
        id => ({ id, available: true, command: id, version: 'fixture' })
      );
      let stop;
      codeRuntimeApi.run = async (spec, onOutput) => {
        localStorage.setItem('runtime-run-fixture', JSON.stringify(spec));
        onOutput({ requestId: 'earlier', stream: 'stdout', text: 'earlier output' });
        onOutput({ requestId: spec.requestId, stream: 'stdout', text: 'first output' });
        onOutput({ stream: 'stderr', text: 'first diagnostic' });
        return new Promise(resolve => {
          stop = () => resolve({
            exitCode: null, stdout: 'first output', stderr: 'first diagnostic', durationMs: 20,
            command: 'node main.mjs', timedOut: false, cancelled: true, truncated: false
          });
        });
      };
      codeRuntimeApi.cancel = async () => { stop(); return true; };
    ` })
  })

  await page.goto('/?surface=runtime')
  const languages = page.getByRole('tablist', { name: 'Code Runner' })
  const javaModes = page.getByRole('tablist', { name: 'Java / Groovy mode' })
  await expect(languages.getByRole('tab')).toHaveText(['Java / Groovy', 'Python', 'Node.js'])
  await javaModes.getByRole('tab', { name: 'Groovy' }).click()
  await expect(javaModes.getByRole('tab', { name: 'Groovy' })).toHaveAttribute('aria-selected', 'true')
  const node = languages.getByRole('tab', { name: 'Node.js' })
  await node.click()
  await expect(javaModes).toHaveCount(0)

  const options = page.getByRole('button', { name: 'Run Options', exact: true })
  const programArguments = page.getByRole('textbox', { name: 'Program arguments' })
  await expect(programArguments).toHaveCount(0)
  await options.click()
  const dialog = page.getByRole('dialog', { name: 'Run Options · Node.js' })
  await expect(dialog).toBeVisible()
  await programArguments.fill("--name 'Moo Tool'")
  await dialog.getByRole('textbox', { name: 'Working directory' }).fill('/opt/example/workspace')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(options).toBeFocused()

  const source = page.getByRole('textbox', { name: 'Runtime source' })
  await source.fill('console.log("fixture")')
  await source.press('Control+Enter')
  const consoleOutput = page.getByRole('region', { name: 'Console output' })
  await expect(consoleOutput.getByRole('status')).toHaveText('Running Node.js…')
  await expect(consoleOutput.getByText('first output', { exact: true })).toBeVisible()
  await expect(consoleOutput.getByText('first diagnostic', { exact: true })).toBeVisible()
  await expect(node).toBeDisabled()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(consoleOutput.getByRole('status')).toHaveText('Run stopped')
  await expect(consoleOutput).toContainText('Command: node main.mjs')
  await expect(consoleOutput.locator('header')).toHaveCSS('font-size', '12px')
  await expect(consoleOutput.locator('footer')).toHaveCSS('font-size', '12px')
  await expect(consoleOutput).toContainText('20 ms')
  const submitted = await page.evaluate(() => JSON.parse(localStorage.getItem('runtime-run-fixture')!))
  expect(submitted).toMatchObject({
    requestId: expect.stringMatching(/^run-/), runtime: 'node', code: 'console.log("fixture")', arguments: ['--name', 'Moo Tool'], workingDirectory: '/opt/example/workspace'
  })

  await languages.getByRole('tab', { name: 'Python' }).click()
  await expect(consoleOutput).toContainText('Run code to see output')
  await expect(consoleOutput.getByText('first diagnostic', { exact: true })).toHaveCount(0)
  await options.click()
  await expect(programArguments).toHaveValue('')
  await page.keyboard.press('Escape')
  await node.click()
  await expect(source).toHaveText('console.log("fixture")')
  await options.click()
  await expect(programArguments).toHaveValue("--name 'Moo Tool'")
  await page.keyboard.press('Escape')
  await languages.getByRole('tab', { name: 'Java / Groovy' }).click()
  await expect(javaModes.getByRole('tab', { name: 'Groovy' })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).runtime?.options.node))
    .toEqual({ arguments: "--name 'Moo Tool'", workingDirectory: '/opt/example/workspace' })
  await page.reload()
  await node.click()
  await expect(source).toHaveText('console.log("fixture")')
  await options.click()
  await expect(programArguments).toHaveValue("--name 'Moo Tool'")
  await expect(dialog.getByRole('textbox', { name: 'Working directory' })).toHaveValue('/opt/example/workspace')
})

async function openImageBatchFixture(page: Page, mode?: 'fail' | 'pause' | 'svg') {
  if (mode) await page.route('**/src/platform/api/imageApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      if ('${mode}' === 'svg') {
        imageApi.vectorize = async (names, options, signal, publish) => {
          if (names.join(',') !== 'first.png,second.png,third.png' || options.preset !== 'poster' || options.colorCount !== 64 || options.filterSpeckle !== 0 || options.detail !== 'high') {
            throw new Error('Unexpected SVG batch inputs');
          }
          const outputPath = '/fixtures/svg output';
          const current = { total: 3, completed: 2, succeeded: 1, current: 'third.png',
            failures: [{ name: 'second.png', error: 'Cannot decode second image' }], cancelled: false };
          publish(current);
          await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
          return { outputPath, files: [outputPath + '/first.svg'],
            progress: { ...current, current: '', cancelled: true } };
        };
      } else {
        const readFixture = imageApi.read;
        imageApi.read = async (name) => {
          if (name === 'second.png') {
            if ('${mode}' === 'fail') throw new Error('Cannot decode second image');
            document.documentElement.dataset.imageRead = 'pending';
            await new Promise(resolve => window.addEventListener('fixture-image-resume', resolve, { once: true }));
            document.documentElement.dataset.imageRead = 'resumed';
          }
          return readFixture(name);
        };
      }
    ` })
  })
  await page.goto('/?surface=image')
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 20
    const context = canvas.getContext('2d')!
    context.fillStyle = '#315da1'
    context.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const sources = ['first.png', 'second.png', 'third.png']
  await page.locator('input[type=file]').setInputFiles(sources.map((name) => ({
    name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64')
  })))
  const library = page.locator('.image-library')
  for (const name of sources) await library.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check()
  return library
}

async function pasteGalleryImage(target: Locator, width: number) {
  return target.evaluate(async (element, width) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = 12
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!)))
    const data = new DataTransfer()
    data.items.add(new File([blob], 'clipboard.png', { type: 'image/png' }))
    return !element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, width)
}

test('image paste follows the active workspace, leaves dialogs alone and keeps same-second copies', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-01-02T03:04:05Z'))
  await page.goto('/')
  const images = page.locator('.tool-nav').getByRole('button', { name: 'Images', exact: true })
  await images.click()
  const gallery = page.locator('.image-library')
  await expect(gallery).toBeVisible()
  const body = page.locator('body')
  expect(await pasteGalleryImage(body, 25)).toBe(true)
  const first = 'Untitled-2026-01-02T03-04-05.png'
  const next = 'Untitled-2026-01-02T03-04-05-2.png'
  await expect(gallery.getByRole('checkbox', { name: 'Select ' + first })).toBeChecked()
  await page.getByRole('button', { name: 'Import Base64', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Import Base64' })
  expect(await pasteGalleryImage(dialog.getByRole('textbox'), 32)).toBe(false)
  expect(await pasteGalleryImage(body, 32)).toBe(false)
  await page.keyboard.press('Escape')
  await page.locator('.tool-nav').getByRole('button', { name: 'Calculator', exact: true }).click()
  await expect(gallery).toBeHidden()
  expect(await pasteGalleryImage(body, 40)).toBe(false)
  await images.click()
  await expect(gallery).toBeVisible()
  expect(await pasteGalleryImage(body, 48)).toBe(true)
  await expect(page.locator('.image-preview img')).toHaveAttribute('alt', next)
  await expect(gallery.getByRole('checkbox', { name: 'Select ' + next })).toBeChecked()
  await expect(gallery.getByRole('checkbox', { name: 'Select ' + first })).not.toBeChecked()
  await expect(gallery.locator('article')).toHaveCount(2)
  await page.getByRole('button', { name: 'Resize', exact: true }).click()
  const preview = page.getByRole('region', { name: 'Output size preview' })
  await expect(preview.locator('tbody td')).toHaveText([next, '48 × 12', '48 × 12'])
})

test('image clipboard import keeps the checked batch and blocks overlapping paste requests', async ({ page }) => {
  const gallery = await openImageBatchFixture(page)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      read: async () => {
        document.documentElement.dataset.clipboardRead = 'pending'
        await new Promise(resolve => window.addEventListener('resume-clipboard-read', resolve, { once: true }))
        const canvas = document.createElement('canvas')
        canvas.width = 36
        canvas.height = 18
        const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!)))
        return [{ types: ['image/png'], getType: async () => blob }]
      }
    } })
  })
  const importButton = page.getByRole('button', { name: 'Clipboard', exact: true })
  await importButton.click()
  await expect(page.locator('html')).toHaveAttribute('data-clipboard-read', 'pending')
  await expect(importButton).toBeDisabled()
  expect(await pasteGalleryImage(page.locator('body'), 64)).toBe(false)
  await page.evaluate(() => window.dispatchEvent(new Event('resume-clipboard-read')))
  await expect(importButton).toBeEnabled()
  await expect(gallery.locator('article')).toHaveCount(4)
  await expect(gallery.locator('.image-library-item--active')).toContainText('36 × 18')
  await page.getByRole('button', { name: 'Resize', exact: true }).click()
  const preview = page.getByRole('region', { name: 'Output size preview' })
  await expect(preview.locator('tbody td:first-child')).toHaveText(['first.png', 'second.png', 'third.png'])
})

test('pinned image keeps both zoom controls clickable at the minimum window size', async ({ page }) => {
  const settings = defaultAppSettings()
  settings.general.language = 'en-US'
  await page.setViewportSize({ width: 144, height: 72 })
  await page.addInitScript((settings) => {
    const label = 'pinned-image-0'
    let eventId = 0
    Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', { value: { unregisterListener() {} } })
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {
      metadata: { currentWindow: { label }, currentWebview: { label } },
      transformCallback: () => ++eventId,
      invoke: async (command: string, args: { direction?: number }) => {
        if (command === 'get_settings') return settings
        if (command === 'plugin:event|listen') return ++eventId
        if (command === 'get_pinned_image') return {
          name: 'Screenshot-2026-12-21-0001.png',
          dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
        }
        if (command === 'pinned_image_ready') document.body.dataset.pinReady = 'true'
        if (command === 'zoom_pinned_image') document.body.dataset.zoomDirection = String(args.direction)
      }
    } })
  }, settings)
  await page.goto('/?surface=pinned-image')
  await expect(page.locator('body')).toHaveAttribute('data-pin-ready', 'true')
  for (const [action, direction] of [['zoom-in', '1'], ['zoom-out', '-1']]) {
    const button = page.locator('button[data-image-action="' + action + '"]')
    await expect(button).toBeInViewport({ ratio: 1 })
    await button.click()
    await expect(page.locator('body')).toHaveAttribute('data-zoom-direction', direction)
  }
})

test('image gallery refreshes external changes on focus and preserves unchanged zoom and checks', async ({ page }) => {
  const gallery = await openImageBatchFixture(page)
  const preview = page.locator('.image-preview img')
  const actual = page.getByRole('button', { name: 'Original size', exact: true })
  await actual.click()
  await expect(actual).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(async () => {
    const { imageApi } = await import('/src/platform/api/imageApi.ts')
    const asset = await imageApi.read('first.png')
    await imageApi.delete(['second.png'])
    await imageApi.save({ ...asset, name: 'new.png', createOnly: true })
    window.dispatchEvent(new Event('focus'))
  })
  await expect(gallery.getByText('new.png', { exact: true })).toBeVisible()
  await expect(gallery.getByText('second.png', { exact: true })).toHaveCount(0)
  await expect(gallery.locator('input:checked')).toHaveCount(2)
  await expect(preview).toHaveAttribute('alt', 'first.png')
  await expect(actual).toHaveAttribute('aria-pressed', 'true')

  await page.evaluate(async () => {
    const { imageApi } = await import('/src/platform/api/imageApi.ts')
    const canvas = document.createElement('canvas')
    canvas.width = 51
    canvas.height = 12
    await imageApi.save({ name: 'first.png', dataUrl: canvas.toDataURL(), width: 51, height: 12 })
    window.dispatchEvent(new Event('focus'))
  })
  await expect(gallery.locator('.image-library-item--active')).toContainText('51 × 12')
  await expect(page.locator('.image-preview footer')).toContainText('51 × 12')
  await expect(actual).toHaveAttribute('aria-pressed', 'false')
  await page.evaluate(async () => {
    const { imageApi } = await import('/src/platform/api/imageApi.ts')
    await imageApi.delete(['first.png', 'third.png'])
    window.dispatchEvent(new Event('focus'))
  })
  await expect(preview).toHaveAttribute('alt', 'new.png')
  await expect(gallery.getByRole('checkbox', { name: 'Select new.png' })).toBeChecked()
})

test('image gallery rejects stale save, rename and batch deletion without losing other images', async ({ page }) => {
  const gallery = await openImageBatchFixture(page)
  const dialog = page.getByRole('dialog')
  const changeFirst = () => page.evaluate(async () => {
    const { imageApi } = await import('/src/platform/api/imageApi.ts')
    const asset = await imageApi.read('first.png')
    await imageApi.save({ ...asset, createOnly: false })
  })
  for (const name of ['Save', 'Rename']) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(dialog).toBeVisible()
    if (name === 'Rename') await dialog.getByRole('textbox').fill('renamed.png')
    await changeFirst()
    await dialog.getByRole('textbox').press('Enter')
    await expect(dialog.getByRole('alert')).toContainText('changed on disk')
    await page.keyboard.press('Escape')
  }
  await gallery.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog).toContainText('Delete the selected 3 images?')
  await changeFirst()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('changed on disk')
  await expect(gallery.locator('article')).toHaveCount(3)
  expect(await page.evaluate(async () => {
    const { imageApi } = await import('/src/platform/api/imageApi.ts')
    return (await imageApi.list()).map((entry: { name: string }) => entry.name).sort()
  })).toEqual(['first.png', 'second.png', 'third.png'])
})

test('image gallery isolates data directories and discards an old delete confirmation', async ({ page }) => {
  const gallery = await openImageBatchFixture(page)
  const changeDirectory = (directory: string) => page.evaluate(async directory => {
    const { settingsApi } = await import('/src/platform/api/settingsApi.ts')
    const settings = await settingsApi.get()
    await settingsApi.update({ ...settings, data: { ...settings.data, directory } })
  }, directory)
  const preview = page.locator('.image-preview img')
  await changeDirectory('/fixtures/other')
  await expect(gallery.locator('article')).toHaveCount(0)
  await expect(preview).toHaveCount(0)
  await pasteGalleryImage(page.locator('body'), 46)
  await expect(gallery.locator('article')).toContainText('46 ×')
  await gallery.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await changeDirectory('')
  await expect(gallery.locator('article')).toHaveCount(3)
  // A confirmation for the previous library must disappear without another click.
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await changeDirectory('/fixtures/other')
  await expect(gallery.locator('article')).toHaveCount(1)
  await expect(gallery.locator('article')).toContainText('46 ×')
})

test('image gallery ignores a late read after another image has been selected', async ({ page }) => {
  const gallery = await openImageBatchFixture(page, 'pause')
  await gallery.getByRole('checkbox', { name: 'Select second.png' }).uncheck()
  await gallery.getByRole('checkbox', { name: 'Select third.png' }).uncheck()
  await gallery.getByRole('button', { name: /second\.png/ }).click()
  await expect(page.locator('html')).toHaveAttribute('data-image-read', 'pending')
  await gallery.getByRole('button', { name: /third\.png/ }).click()
  const image = page.locator('.image-preview img')
  await expect(image).toHaveAttribute('alt', 'third.png')
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-image-resume')))
  await expect(page.locator('html')).toHaveAttribute('data-image-read', 'resumed')
  await page.getByRole('button', { name: 'Resize', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Output size preview' }).locator('tbody td').first()).toHaveText('third.png')
  await expect(image).toHaveAttribute('alt', 'third.png')
})

test('image workspace fills the window and keeps the same canvas when hiding the library', async ({ page }) => {
  await page.setViewportSize({ width: 1192, height: 920 })
  await page.goto('/?surface=image')
  const workspace = page.locator('.image-workbench')
  const toolbar = workspace.locator('.image-toolbar')
  const gallery = workspace.locator('.image-library')
  const preview = workspace.locator('.image-preview')
  const canvas = preview.locator('.image-preview-canvas')
  const toggle = toolbar.getByRole('button', { name: 'Show or hide image list', exact: true })
  const separator = workspace.getByRole('separator')

  await expect(gallery).toBeVisible()
  expect(Math.round((await gallery.boundingBox())!.width)).toBe(274)
  for (const selector of ['.image-library > header', '.image-library > footer', '.image-preview > footer']) {
    expect((await workspace.locator(selector).boundingBox())!.height).toBe(40)
  }
  expect(await preview.evaluate((el) => el.getBoundingClientRect().bottom))
    .toBe(await workspace.evaluate((el) => el.getBoundingClientRect().bottom))

  await separator.press('ArrowRight')
  const width = () => gallery.evaluate((el) => el.getBoundingClientRect().width)
  await expect.poll(width).toBeGreaterThan(274)
  const resized = await width()
  await canvas.evaluate((el) => { el.setAttribute('data-test-original-canvas', 'yes') })
  await toggle.click()
  await expect(gallery).toHaveCount(0)
  await expect(separator).toHaveCount(0)
  await expect(canvas).toHaveAttribute('data-test-original-canvas', 'yes')
  await expect.poll(async () => (await preview.boundingBox())!.width).toBe(1192)
  await toggle.click()
  await expect.poll(width).toBe(resized)
  await expect(canvas).toHaveAttribute('data-test-original-canvas', 'yes')

  await page.setViewportSize({ width: 480, height: 650 })
  await expect.poll(() => toolbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0)
  const lastCommand = toolbar.getByRole('button', { name: 'To Base64', exact: true })
  await lastCommand.scrollIntoViewIfNeeded()
  await expect.poll(() => toolbar.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  const bounds = (await preview.boundingBox())!
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(480)
})

test('image gallery imports BMP copies and zooms around the preview pointer', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 750 })
  await page.goto('/?surface=image')
  const width = 1200
  const height = 800
  const bmp = Buffer.alloc(54 + width * height * 3, 0x97)
  bmp.fill(0, 0, 54)
  bmp.write('BM')
  bmp.writeUInt32LE(bmp.length, 2)
  bmp.writeUInt32LE(54, 10)
  bmp.writeUInt32LE(40, 14)
  bmp.writeInt32LE(width, 18)
  bmp.writeInt32LE(height, 22)
  bmp.writeUInt16LE(1, 26)
  bmp.writeUInt16LE(24, 28)
  const picker = page.locator('input[type=file]')
  const file = { name: 'sample.bmp', mimeType: 'image/x-ms-bmp', buffer: bmp }
  await picker.setInputFiles(file)
  const preview = page.locator('.image-preview')
  const bitmap = preview.getByRole('img', { name: 'sample.bmp', exact: true })
  await expect(bitmap).toBeVisible()
  await expect(page.locator('.image-notice').getByRole('status')).toBeVisible()
  expect(await preview.evaluate(el => el.getBoundingClientRect().bottom)).toBe(750)
  await expect(preview.locator('footer')).toContainText(/Fit.*\d+%/i)
  const fit = await bitmap.boundingBox()
  expect(fit!.width).toBeLessThan(width)

  await preview.getByRole('button', { name: 'Zoom in', exact: true }).click()
  const enlarged = await bitmap.boundingBox()
  expect(enlarged!.width / fit!.width).toBeCloseTo(1.1, 2)
  await preview.getByRole('button', { name: 'Fit window', exact: true }).click()
  await expect.poll(async () => Math.round((await bitmap.boundingBox())!.width)).toBe(Math.round(fit!.width))

  const sample = { x: Math.round(fit!.x + fit!.width * 0.42), y: Math.round(fit!.y + fit!.height * 0.4) }
  const xRatio = (sample.x - fit!.x) / fit!.width
  const yRatio = (sample.y - fit!.y) / fit!.height
  await page.keyboard.down('Control')
  await page.mouse.move(sample.x, sample.y)
  await page.mouse.wheel(0, -100)
  await page.keyboard.up('Control')
  await expect.poll(async () => (await bitmap.boundingBox())!.width).toBeGreaterThan(width)
  const zoomed = (await bitmap.boundingBox())!
  expect(Math.abs(zoomed.x + zoomed.width * xRatio - sample.x)).toBeLessThan(2)
  expect(Math.abs(zoomed.y + zoomed.height * yRatio - sample.y)).toBeLessThan(2)
  await preview.getByRole('button', { name: 'Original size', exact: true }).click()
  await expect.poll(async () => (await bitmap.boundingBox())!.width).toBe(width)
  await preview.getByRole('button', { name: 'Fit window', exact: true }).click()

  const download = page.waitForEvent('download')
  await bitmap.dblclick()
  expect((await download).suggestedFilename()).toBe('sample.bmp')
  await picker.setInputFiles(file)
  const library = page.locator('.image-library')
  await expect(library.getByRole('checkbox', { name: 'Select sample.bmp', exact: true })).toBeVisible()
  await expect(library.getByRole('checkbox', { name: 'Select sample-2.bmp', exact: true })).toBeVisible()
})

test('image import skips unreadable items and numbers long duplicate names without losing their extensions', async ({ page }) => {
  await page.goto('/?surface=image')
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL())
  const file = { name: '图'.repeat(83) + '.png', mimeType: 'image/png', buffer: Buffer.from(png.split(',')[1], 'base64') }
  await page.locator('input[type=file]').setInputFiles([
    file,
    { ...file, name: 'skipped.txt' },
    { ...file, name: 'damaged.png', buffer: Buffer.from('invalid') },
    file, file
  ])
  const gallery = page.locator('.image-library')
  await expect(gallery.locator('article')).toHaveCount(3)
  await expect(gallery.getByRole('checkbox', { name: 'Select ' + file.name, exact: true })).toBeChecked()
  await expect(gallery.locator('strong', { hasText: '图'.repeat(83) + '-3.png' })).toHaveCount(1)
  await gallery.getByRole('button', { name: 'Rename', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('图'.repeat(83) + '-2.png')
  await dialog.getByRole('textbox').press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('already exists')
  await page.keyboard.press('Escape')
  await expect(gallery.locator('article')).toHaveCount(3)
})

test('image save converts the pixels, rename preserves the format and Base64 uses PNG snapshots', async ({ page }) => {
  await page.goto('/?surface=image')
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 24
    canvas.height = 16
    return canvas.toDataURL()
  })
  await page.locator('input[type=file]').setInputFiles({
    name: 'original image.png', mimeType: 'image/png', buffer: Buffer.from(png.split(',')[1], 'base64')
  })
  const preview = page.locator('.image-preview img')
  const gallery = page.locator('.image-library')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  await expect(preview).toHaveAttribute('alt', 'original_image.png')
  await button('Save').click()
  await dialog.getByRole('textbox').fill('photo copy.JPEG')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(preview).toHaveAttribute('alt', 'photo_copy.JPEG')
  const jpeg = await preview.getAttribute('src')
  expect(jpeg).toMatch(/^data:image\/jpeg;base64,\/9j\//)
  await expect(gallery.getByRole('button', { name: /photo_copy.JPEG/ })).toContainText('24 × 16')
  await expect(gallery.getByRole('button', { name: /original_image.png/ })).toBeVisible()
  await button('Rename').click()
  await dialog.getByRole('textbox').fill('new.png')
  await dialog.getByRole('textbox').press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('Use Save')
  await dialog.getByRole('textbox').fill('renamed')
  await dialog.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(preview).toHaveAttribute('alt', 'renamed.jpeg')
  await expect(preview).toHaveAttribute('src', jpeg!)
  await button('To Base64').click()
  const output = dialog.getByRole('textbox')
  await expect(output).toHaveValue(/^data:image\/png;base64,iVBOR/)
  await dialog.getByRole('checkbox').uncheck()
  await expect(output).toHaveValue(/^iVBOR/)
  await page.keyboard.press('Escape')
  await button('Import Base64').click()
  await dialog.getByRole('textbox').fill(jpeg!.split(',')[1])
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(preview).toHaveAttribute('alt', /^Base64-.*\.png$/)
  await expect(preview).toHaveAttribute('src', /^data:image\/png;base64,iVBOR/)
  await expect(gallery.locator('article')).toHaveCount(3)
})

test('image export shows the destination for several items and preserves selection on cancellation', async ({ page }) => {
  await page.route('**/src/platform/api/imageApi.ts', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: await response.text() + `
      imageApi.export = async names => {
        document.body.dataset.exportNames = names.join(',');
        return names.length === 1 ? null : '/fixtures/Export folder';
      };
    ` })
  })
  const library = await openImageBatchFixture(page)
  const action = library.getByRole('button', { name: 'Export', exact: true })
  await action.click()
  await expect(page.locator('body')).toHaveAttribute('data-export-names', 'first.png,second.png,third.png')
  await expect(page.getByText('Exported to /fixtures/Export folder', { exact: true })).toBeVisible()
  await library.getByRole('checkbox', { name: 'Select second.png' }).uncheck()
  await library.getByRole('checkbox', { name: 'Select third.png' }).uncheck()
  await action.click()
  await expect(page.locator('body')).toHaveAttribute('data-export-names', 'first.png')
  await expect(library.getByRole('checkbox', { name: 'Select first.png' })).toBeChecked()
  await expect(action).toBeEnabled()
})

test('image import accepts 100 files and rejects larger selections without partial writes', async ({ page }) => {
  await page.goto('/?surface=image')
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
  const input = page.locator('input[type=file]')
  const files = Array.from({ length: 101 }, (_, i) => ({
    name: 'image-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')
  }))
  const rows = page.locator('.image-library-item')
  await input.setInputFiles(files)
  await expect(page.getByText('Select up to 100 images at a time.', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(0)
  await input.setInputFiles(files.slice(0, 100))
  await expect(rows).toHaveCount(100)
})

test('image processing shows batch results and continues after a file fails', async ({ page }) => {
  await page.route('**/src/platform/api/ocrApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      ocrApi.status = async () => ({ available: true, engine: 'apple-vision', languages: ['auto'], reason: null });
    ` })
  })
  const library = await openImageBatchFixture(page, 'fail')
  const compress = page.getByRole('button', { name: 'Compress', exact: true })
  await compress.click()
  const options = page.getByRole('dialog', { name: 'Compress images' })
  await expect(options).toBeVisible()
  await expect(options.getByRole('radio', { name: 'Keep original and create a new file' })).toBeChecked()
  await options.getByRole('button', { name: 'Start processing' }).click()
  const progress = page.getByRole('dialog', { name: 'Image processing' })
  await expect(progress.getByText('Batch finished', { exact: true })).toBeVisible()
  await expect(progress.getByText('Processed 3/3 · 2 succeeded · 1 failed')).toBeVisible()
  await expect(progress.getByText('Cannot decode second image')).toBeVisible()
  await progress.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(library.getByRole('checkbox', { name: 'Select first_compressed.png', exact: true })).toBeVisible()
  await expect(library.getByRole('checkbox', { name: 'Select third_compressed.png', exact: true })).toBeVisible()
  await expect(library.getByRole('checkbox', { name: 'Select second.png', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const save = page.getByRole('dialog')
  await expect(save.getByRole('textbox')).toHaveValue('first_compressed.png')
  await save.getByRole('textbox').fill('saved-copy.png')
  await save.getByRole('textbox').press('Enter')
  await expect(library.getByRole('checkbox', { name: 'Select saved-copy.png', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Recognize text', exact: true }).click()
  const recognition = page.getByRole('dialog', { name: 'Recognize text' })
  await expect(recognition.getByRole('img', { name: 'saved-copy.png' })).toBeVisible()
  await expect(recognition.getByRole('button', { name: 'Start recognition' })).toBeEnabled()
})

test('image OCR edits, copies and saves text, and cancels without applying late results', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.route('**/src/platform/api/ocrApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const fixture = document.documentElement.dataset;
      ocrApi.status = async () => ({ available: true, engine: 'apple-vision', languages: ['auto', 'en-US'], reason: null });
      ocrApi.recognize = async ({ requestId, language, source }) => {
        fixture.ocrRequestId = requestId;
        if (fixture.ocrMode === 'timeout') throw { code: 'timeout', message: 'image.ocr.error.timeout', retryable: true };
        if (fixture.ocrMode === 'hold') {
          await new Promise(resolve => window.addEventListener('finish-ocr', resolve, { once: true }));
          fixture.ocrLateResult = requestId;
        }
        return { requestId, language, sourceName: source.name, engine: 'apple-vision', width: 20, height: 20, text: 'MooTool OCR',
          lines: [{ text: 'MooTool OCR', confidence: 0.99, box: { x: 0, y: 0, width: 18, height: 10 } }], durationMs: 12 };
      };
      ocrApi.cancel = async (requestId) => {
        fixture.ocrCancelledId = requestId;
        return true;
      };
    ` })
  })
  await openImageBatchFixture(page, 'fail')
  const trigger = page.getByRole('button', { name: 'Recognize text', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Recognize text' })
  const language = dialog.getByRole('combobox', { name: 'Recognition language' })
  const start = dialog.getByRole('button', { name: 'Start recognition' })
  const again = dialog.getByRole('button', { name: 'Recognize again' })
  const result = dialog.getByRole('textbox', { name: 'Recognized text' })
  const root = page.locator('html')

  await trigger.click()
  await expect(language).toBeFocused()
  await language.selectOption('en-US')
  await start.click()
  await expect(result).toHaveValue('MooTool OCR')
  await expect(result).toBeFocused()
  await expect(dialog.getByText('macOS Vision · English · 1 lines · 12 ms')).toBeVisible()
  await result.fill('Reviewed MooTool text')
  await dialog.getByRole('button', { name: 'Copy text' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Reviewed MooTool text')
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Save text' }).click()
  const saved = await download
  expect(saved.suggestedFilename()).toBe('recognized-text.txt')
  expect(await readFile((await saved.path())!, 'utf8')).toBe('Reviewed MooTool text')

  await root.evaluate(el => el.setAttribute('data-ocr-mode', 'timeout'))
  await again.click()
  await expect(dialog.getByRole('alert')).toHaveText('Recognition timed out. Select a smaller image region and try again.')

  await root.evaluate(el => el.setAttribute('data-ocr-mode', 'hold'))
  await start.click()
  const requestId = (await root.getAttribute('data-ocr-request-id'))!
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(root).toHaveAttribute('data-ocr-cancelled-id', requestId)
  await expect(dialog.getByRole('status')).toHaveText('Recognition cancelled')
  await page.evaluate(() => window.dispatchEvent(new Event('finish-ocr')))
  await expect(root).toHaveAttribute('data-ocr-late-result', requestId)
  await expect(result).toHaveValue('')

  await start.click()
  const nextRequest = (await root.getAttribute('data-ocr-request-id'))!
  expect(nextRequest).not.toBe(requestId)
  await expect(dialog.getByRole('button', { name: 'Close Recognize text' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(root).toHaveAttribute('data-ocr-cancelled-id', nextRequest)
  await page.evaluate(() => window.dispatchEvent(new Event('finish-ocr')))
  await expect(root).toHaveAttribute('data-ocr-late-result', nextRequest)
})

test('screenshot OCR opens the captured region without adding a gallery image', async ({ page }) => {
  await page.route(url => url.pathname === '/src/features/image/ImageSurface.tsx', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: (await response.text()).replace(/const desktop = Boolean\(window\.__TAURI_INTERNALS__\)/, 'const desktop = true') })
  })
  await page.route(url => url.pathname === '/src/platform/api/ocrApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      ocrApi.status = async () => ({ available: true, engine: 'apple-vision', languages: ['auto'], reason: null });
    ` })
  })
  await page.route(url => url.pathname === '/src/platform/api/nativeDesktopApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      nativeDesktopApi.captureScreenRegion = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 36;
        canvas.height = 24;
        return { dataUrl: canvas.toDataURL('image/png'), width: 36, height: 24 };
      };
    ` })
  })
  await page.goto('/?surface=image')
  const library = page.locator('.image-library')
  const emptyGallery = library.locator('.image-library-empty')
  await expect(emptyGallery).toBeVisible()
  const trigger = page.getByRole('button', { name: 'Capture text', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Recognize text' })
  await trigger.click()
  await expect(dialog.getByRole('img', { name: 'Captured region' })).toBeVisible()
  await expect(dialog.getByText('Captured region · 36 × 24')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close Recognize text' }).click()
  await expect(trigger).toBeFocused()
  await expect(emptyGallery).toBeVisible()
  await page.reload()
  await expect(emptyGallery).toBeVisible()
})

test('image OCR offers an explicit component download, continues when closed and offers restart', async ({ page }) => {
  await page.route('**/src/platform/api/ocrApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const fixture = document.documentElement.dataset;
      let component = { status: 'missing', percent: 0, total: 31163977 };
      ocrApi.status = async () => ({ available: false, engine: null, languages: [], reason: 'component', component });
      ocrApi.downloadComponent = async () => {
        if (!fixture.ocrDownloads) {
          fixture.ocrDownloads = '1';
          return component = { ...component, status: 'error' };
        }
        fixture.ocrDownloads = '2';
        component = { ...component, status: 'downloading', percent: 39 };
        await new Promise(resolve => window.addEventListener('finish-ocr-component', resolve, { once: true }));
        return component = { ...component, status: 'restart', percent: 100 };
      };
      ocrApi.restartForComponent = async () => { fixture.ocrRestarted = 'yes'; };
    ` })
  })
  await openImageBatchFixture(page, 'fail')
  const capture = page.getByRole('button', { name: 'Capture text', exact: true })
  const recognize = page.getByRole('button', { name: 'Recognize text', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Download text recognition' })
  const download = dialog.getByRole('button', { name: 'Download component' })
  const html = page.locator('html')

  await capture.click()
  await expect(dialog.getByText(/about 29.7 MiB/)).toBeVisible()
  await expect(html).not.toHaveAttribute('data-ocr-downloads')
  await download.click()
  await expect(dialog.getByRole('alert')).toContainText('Download or verification failed')
  await download.click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '39')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(capture).toBeFocused()
  await recognize.click()
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '39')
  await expect(html).toHaveAttribute('data-ocr-downloads', '2')
  await page.evaluate(() => window.dispatchEvent(new Event('finish-ocr-component')))
  await expect(dialog.getByRole('status')).toContainText('downloaded and verified')
  await dialog.getByRole('button', { name: 'Restart later' }).click()
  await expect(recognize).toBeFocused()
  await expect(html).not.toHaveAttribute('data-ocr-restarted')
  await capture.click()
  await dialog.getByRole('button', { name: 'Restart now' }).click()
  await expect(html).toHaveAttribute('data-ocr-restarted', 'yes')
})

test('image OCR OpenCV bindings run under the desktop worker content policy', async ({ page }) => {
  await page.route('**/ocr-csp-worker.js', route => route.fulfill({
    contentType: 'text/javascript',
    headers: { 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'" },
    body: `import cv from '/@id/__x00__mootool-ocr-opencv';
      function checkBindings() {
        const pixels = cv.Mat.ones(1, 2, cv.CV_8UC1);
        postMessage(Array.from(pixels.data));
        pixels.delete();
      }
      if (cv.Mat) checkBindings();
      else cv.onRuntimeInitialized = checkBindings;
    `
  }))
  await page.goto('/?surface=image')
  const pixels = await page.evaluate(() => new Promise((resolve, reject) => {
    const worker = new Worker('/ocr-csp-worker.js', { type: 'module' })
    worker.onmessage = ({ data }) => { worker.terminate(); resolve(data) }
    worker.onerror = ({ message }) => { worker.terminate(); reject(new Error(message)) }
  }))
  expect(pixels).toEqual([1, 1])
})

test('image batch dialogs keep overwrite and draft settings specific to each operation', async ({ page }) => {
  await openImageBatchFixture(page)
  const dialog = page.getByRole('dialog')
  const keep = dialog.getByRole('radio', { name: 'Keep original and create a new file' })
  const overwrite = dialog.getByRole('radio', { name: 'Overwrite original' })
  const compress = page.getByRole('button', { name: 'Compress', exact: true })
  await compress.click()
  await overwrite.check()
  await dialog.getByRole('slider', { name: /Quality/ }).press('ArrowLeft')
  await page.keyboard.press('Escape')
  await expect(compress).toBeFocused()
  for (const name of ['Watermark', 'Resize']) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(keep).toBeChecked()
    await expect(dialog.getByText('3 images selected')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  }
  await compress.click()
  await expect(overwrite).toBeChecked()
  await expect(dialog.getByRole('slider', { name: /Quality/ })).toHaveValue('79')
})

test('image resize previews every source, validates sizes and writes the displayed geometry', async ({ page }) => {
  const library = await openImageBatchFixture(page)
  await page.getByRole('button', { name: 'Resize', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Batch resize images' })
  const preview = dialog.getByRole('region', { name: 'Output size preview' })
  const rows = preview.locator('tbody tr')
  await expect(rows).toHaveCount(3)
  await expect(rows.first().getByRole('cell')).toHaveText(['first.png', '20 × 20', '20 × 20'])
  const width = dialog.getByRole('spinbutton', { name: 'Width (px)' })
  const height = dialog.getByRole('spinbutton', { name: 'Height (px)' })
  const start = dialog.getByRole('button', { name: 'Start processing' })
  const fit = dialog.getByRole('combobox', { name: 'Resize mode' })
  await expect(dialog).toHaveCSS('width', '720px')
  expect((await width.boundingBox())!.y).toBe((await height.boundingBox())!.y)
  await width.fill('')
  await height.fill('')
  await expect(start).toBeDisabled()
  await expect(dialog.getByRole('alert')).toContainText('Enter at least one valid size')
  await width.fill('10')
  await expect(rows.last().getByRole('cell')).toHaveText(['third.png', '20 × 20', '10 × 10'])
  await fit.selectOption('fill')
  await expect(dialog.getByText(/target box also shrinks/)).toBeVisible()
  await dialog.getByRole('checkbox', { name: /Shrink only/ }).uncheck()
  await width.fill('6000')
  await expect(start).toBeDisabled()
  await expect(dialog.getByRole('alert')).toContainText('Output is too large')
  await width.fill('12')
  await height.fill('8')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(rows.nth(1).getByRole('cell')).toHaveText(['second.png', '20 × 20', '12 × 8'])
  await page.setViewportSize({ width: 480, height: 650 })
  await expect.poll(() => dialog.locator('.tool-dialog__body').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await start.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Processed 3/3 · 3 succeeded · 0 failed')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(library.getByRole('checkbox', { name: 'Select first.png', exact: true })).toBeVisible()
  const result = page.locator('.image-preview img')
  await expect(result).toHaveAttribute('alt', 'first_resized.png')
  await expect.poll(() => result.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual([12, 8])
})

test('image resize overwrite preserves a different library image with the target extension', async ({ page }) => {
  await page.goto('/?surface=image')
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 48
    canvas.height = 24
    const png = canvas.toDataURL('image/png')
    canvas.width = 10
    canvas.height = 30
    return { png, jpg: canvas.toDataURL('image/jpeg') }
  })
  await page.locator('input[type=file]').setInputFiles([
    { name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from(data.png.split(',')[1], 'base64') },
    { name: 'cover.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(data.jpg.split(',')[1], 'base64') }
  ])
  const library = page.locator('.image-library')
  await expect(library.getByRole('checkbox', { name: 'Select cover.png' })).toBeChecked()
  await page.getByRole('button', { name: 'Resize', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Batch resize images' })
  await dialog.getByRole('combobox', { name: 'Output format' }).selectOption('jpeg')
  await dialog.getByRole('radio', { name: 'Overwrite original' }).check()
  await dialog.getByRole('spinbutton', { name: 'Width (px)' }).fill('16')
  await expect(dialog.getByRole('cell', { name: '16 × 8' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Start processing' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(library.getByRole('checkbox', { name: 'Select cover.png' })).toHaveCount(0)
  await expect(library.getByRole('button', { name: /cover-2.jpg/ })).toContainText('16 × 8')
  await library.getByRole('button', { name: /cover.jpg/ }).click()
  await expect(page.locator('.image-preview img')).toHaveAttribute('src', data.jpg)
})

test('image batch overwrite skips a source changed after the size preview', async ({ page }) => {
  const gallery = await openImageBatchFixture(page)
  await page.getByRole('button', { name: 'Resize', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: 'Overwrite original' }).check()
  await dialog.getByRole('spinbutton', { name: 'Width (px)' }).fill('10')
  await page.evaluate(async () => {
    const { imageApi } = await import('/src/platform/api/imageApi.ts')
    const canvas = document.createElement('canvas')
    canvas.width = 45
    canvas.height = 18
    await imageApi.save({ name: 'second.png', dataUrl: canvas.toDataURL(), width: 45, height: 18 })
  })
  await dialog.getByRole('button', { name: 'Start processing' }).click()
  await expect(dialog).toContainText('changed on disk')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(gallery.getByRole('button', { name: /first.png/ })).toContainText('10 × 10')
  await expect(gallery.getByRole('button', { name: /second.png/ })).toContainText('45 × 18')
  await expect(gallery.getByRole('button', { name: /third.png/ })).toContainText('10 × 10')
})

test('image batch cancellation keeps finished files and stops before writing the next input', async ({ page }) => {
  const library = await openImageBatchFixture(page, 'pause')
  await page.getByRole('button', { name: 'Resize', exact: true }).click()
  const options = page.getByRole('dialog', { name: 'Batch resize images' })
  await options.getByRole('button', { name: 'Start processing', exact: true }).click()
  const progress = page.getByRole('dialog', { name: 'Image processing' })
  await expect(progress.getByText('second.png', { exact: true })).toBeVisible()
  await expect(progress.getByRole('progressbar')).toHaveAttribute('value', '1')
  await progress.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(progress.getByRole('button', { name: 'Cancelling…', exact: true })).toBeDisabled()
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-image-resume')))
  await expect(progress.getByText('Cancelled. Completed results kept.', { exact: true })).toBeVisible()
  await expect(progress.getByText('Processed 1/3 · 1 succeeded · 0 failed')).toBeVisible()
  await progress.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(library.getByRole('checkbox', { name: 'Select first_resized.png', exact: true })).toBeVisible()
  await expect(library.getByRole('checkbox', { name: 'Select second_resized.png', exact: true })).toHaveCount(0)
  await expect(library.getByRole('checkbox', { name: 'Select third_resized.png', exact: true })).toHaveCount(0)
})

test('SVG batch shows file progress and preserves export location and failures after cancellation', async ({ page }) => {
  const library = await openImageBatchFixture(page, 'svg')
  const convert = page.getByRole('button', { name: 'To SVG', exact: true })
  await convert.click()
  const options = page.getByRole('dialog', { name: 'Image to SVG' })
  const start = options.getByRole('button', { name: 'Start conversion' })
  const colors = options.getByRole('spinbutton', { name: 'Maximum colors' })
  const speckles = options.getByRole('spinbutton', { name: /Ignore speckles/ })
  const preset = options.getByRole('combobox', { name: 'Image type' })
  await expect(colors).toHaveValue('16')
  await colors.fill('3.5')
  await expect(start).toBeDisabled()
  await expect(options.getByRole('alert')).toContainText('whole numbers')
  await colors.fill('64')
  await preset.selectOption('bw')
  await expect(colors).toBeDisabled()
  await expect(colors).toHaveValue('2')
  await preset.selectOption('poster')
  await expect(colors).toHaveValue('64')
  await speckles.fill('129')
  await expect(start).toBeDisabled()
  await speckles.fill('0')
  await options.getByRole('combobox', { name: 'Path detail' }).selectOption('high')
  await start.click()
  const batch = page.getByRole('dialog', { name: 'Image processing' })
  await expect(options).toHaveCount(0)
  await expect(batch.getByRole('progressbar')).toHaveAttribute('value', '2')
  await expect(batch.getByText('third.png', { exact: true })).toBeVisible()
  await expect(batch.getByText('Cannot decode second image')).toBeVisible()
  await batch.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(batch.getByText('Cancelled. Completed results kept.', { exact: true })).toBeVisible()
  await expect(batch.getByText('Processed 2/3 · 1 succeeded · 1 failed')).toBeVisible()
  await expect(batch.getByText('/fixtures/svg output', { exact: true })).toBeVisible()
  await batch.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(convert).toBeEnabled()
  await expect(library.getByRole('checkbox')).toHaveCount(3)
})

test('Tool Defaults persist individually and DeepL credentials use their own controls', async ({ page }) => {
  await page.goto('/')
  const settings = page.locator('.settings-page')
  const openToolDefaults = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'Tool Defaults', exact: true }).click()
  }
  await openToolDefaults()
  const size = settings.getByRole('spinbutton', { name: 'QR code size' })
  const correction = settings.getByRole('combobox', { name: 'QR error correction' })
  const length = settings.getByRole('spinbutton', { name: 'Random string length' })
  const directory = settings.getByRole('textbox', { name: 'Default export directory' })
  const provider = settings.getByRole('combobox', { name: 'Default translator' })
  const source = settings.getByRole('combobox', { name: 'Default source language' })
  const target = settings.getByRole('combobox', { name: 'Default target language' })
  const key = settings.getByLabel('DeepL API key settings')
  const saveKey = settings.getByRole('button', { name: 'Save', exact: true })
  const clearKey = settings.getByRole('button', { name: 'Clear', exact: true })

  await size.fill('2100')
  await expect(size).toHaveValue('2000')
  await size.fill('420')
  await correction.selectOption('H')
  await length.fill('32')
  await directory.fill('   /tmp/mootool-tool-exports   ')
  await directory.press('Enter')
  await expect(directory).toHaveValue('/tmp/mootool-tool-exports')
  await source.selectOption('yue')
  await target.selectOption('wyw')
  await provider.selectOption('deepl')
  await expect(source).toHaveValue('auto')
  await expect(target).toHaveValue('en')
  await expect(source.getByRole('option', { name: 'Cantonese' })).toHaveAttribute('disabled', '')
  await expect(target.getByRole('option', { name: 'Classical Chinese' })).toHaveAttribute('disabled', '')
  await source.selectOption('jp')
  await target.selectOption('jp')
  await expect(source).toHaveValue('auto')

  await expect(saveKey).toBeDisabled()
  await key.fill('mootool-test-placeholder:fx')
  await expect(settings.getByRole('button', { name: 'Save settings' })).toHaveCount(0)
  await key.press('Enter')
  await expect(key).toHaveValue('')
  await expect(key).toHaveAttribute('placeholder', 'Stored securely')
  await expect(clearKey).toBeEnabled()
  const serialized = await page.evaluate(() => localStorage.getItem('mootool-next-tauri:settings'))
  expect(serialized).not.toContain('mootool-test-placeholder')
  await clearKey.click()
  await expect(clearKey).toHaveCount(0)
  await expect(key).toHaveAttribute('placeholder', '')

  await page.reload()
  await openToolDefaults()
  await expect(size).toHaveValue('420')
  await expect(correction).toHaveValue('H')
  await expect(length).toHaveValue('32')
  await expect(directory).toHaveValue('/tmp/mootool-tool-exports')
  await expect(provider).toHaveValue('deepl')
  await expect(target).toHaveValue('jp')
  await directory.fill('')
  await source.focus()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).tools.exportDirectory)).toBe('')

  await page.goto('/?surface=qrcode')
  await expect(page.getByRole('spinbutton', { name: 'Size' })).toHaveValue('420')
  await expect(page.getByRole('combobox', { name: 'Error correction' })).toHaveValue('H')
  await page.goto('/?surface=translation')
  await expect(page.getByRole('combobox', { name: 'Provider' })).toHaveValue('deepl')
  await expect(page.getByRole('combobox', { name: 'Target language' })).toHaveValue('jp')
})

test('About formats release notes and keeps download, cancellation and installation separate', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: 'en-US', autoDownloadUpdates: false }
    }))
  })
  await page.route('**/src/platform/api/updateApi.ts', async (route) => {
    const response = await route.fetch()
    const releaseNotes = '## What changed\n\n- **Fixed** settings.\n\n<script>window.updateNoteExecuted = true</script><img src="https://example.invalid/note">'
    await route.fulfill({ response, body: `${await response.text()}
      productUpdateApi.check = async () => ({
        status: 'available', currentVersion: '0.1.0', latestVersion: '0.2.0',
        releaseNotes: ${JSON.stringify(releaseNotes)}, publishedAt: null,
        releaseUrl: 'https://github.com/rememberber/MooTool/releases/tag/next-tauri-v0.2.0',
        productName: 'MooTool Next Tauri', target: { platform: 'darwin', architecture: 'arm64' },
        download: { fileName: 'MooTool_0.2.0.app.tar.gz', size: 100 }, downloadReady: false
      });
      let rejectDownload;
      productUpdateApi.download = (onEvent) => new Promise((resolve, reject) => {
        rejectDownload = reject;
        onEvent({ event: 'progress', data: { chunkLength: 25, downloadedBytes: 25, contentLength: null } });
        window.addEventListener('finish-test-update', resolve, { once: true });
      });
      productUpdateApi.cancel = async () => {
        rejectDownload({ code: 'cancelled', message: 'Cancelled', retryable: false });
        return true;
      };
      productUpdateApi.install = async () => localStorage.setItem('test-update-installed', 'true');
      productUpdateApi.relaunch = async () => localStorage.setItem('test-update-relaunched', 'true');
      productUpdateApi.openPage = async (page, release) => localStorage.setItem('test-update-link', JSON.stringify({ page, release }));
    ` })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.locator('.settings-page')
  const about = settings.getByRole('button', { name: 'About & Updates', exact: true })
  await about.click()
  await expect(settings.getByRole('heading', { name: 'MooTool', exact: true })).toBeVisible()
  await settings.getByRole('button', { name: 'Project Page', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('test-update-link')!).page)).toBe('project')

  await settings.getByRole('button', { name: 'Check for Updates', exact: true }).click()
  await expect(settings.getByText('Version 0.2.0 is available', { exact: true })).toBeVisible()
  await expect(settings.getByText('MooTool Next Tauri · darwin/arm64', { exact: true })).toBeVisible()
  await expect(settings.getByText('MooTool_0.2.0.app.tar.gz', { exact: true })).toBeVisible()
  const notes = settings.locator('.settings-update-result__notes')
  await expect(notes.getByRole('heading', { name: 'What changed' })).toBeVisible()
  await expect(notes.locator('script, img, iframe')).toHaveCount(0)
  await settings.getByRole('button', { name: 'Open Releases', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('test-update-link')!)))
    .toEqual({ page: 'release', release: 'https://github.com/rememberber/MooTool/releases/tag/next-tauri-v0.2.0' })
  const download = settings.getByRole('button', { name: 'Download Update', exact: true })
  await download.click()
  await expect(settings.getByRole('button', { name: 'Downloading 25%', exact: true })).toBeDisabled()
  await settings.getByRole('button', { name: 'Cancel download', exact: true }).click()
  await expect(settings.getByRole('status')).toHaveText('Update download cancelled')
  await expect(download).toBeEnabled()

  await settings.getByRole('button', { name: 'General', exact: true }).click()
  await settings.getByRole('switch', { name: 'Download new versions silently', exact: true }).click()
  await about.click()
  await expect(settings.getByText('Version 0.2.0 is available', { exact: true })).toBeVisible()
  await settings.getByRole('button', { name: 'Check for Updates', exact: true }).click()
  await expect(settings.getByRole('button', { name: 'Downloading 25%', exact: true })).toBeDisabled()
  const sidebarInstall = page.locator('.sidebar').getByRole('button', { name: /^Install and Restart/ })
  await expect(sidebarInstall).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('finish-test-update')))
  await expect(settings.getByRole('button', { name: 'Install and Restart', exact: true })).toBeEnabled()
  await expect(sidebarInstall).toBeEnabled()
  expect(await page.evaluate(() => localStorage.getItem('test-update-installed'))).toBeNull()
  await settings.getByRole('button', { name: 'Install and Restart', exact: true }).click()
  await page.getByRole('dialog', { name: 'Confirm action' }).getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('test-update-relaunched'))).toBe('true')
})

test('The update menu opens About and replaces a ready update when no newer installer matches', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: 'en-US', autoDownloadUpdates: true }
    }))
    window.open = (url) => {
      sessionStorage.setItem('release-url', String(url))
      return null
    }
  })
  await page.route('**/src/platform/api/updateApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      let checks = 0;
      productUpdateApi.check = async () => {
        const ready = checks++ === 0;
        sessionStorage.setItem('update-checks', String(checks));
        const version = ready ? '0.2.0' : '0.3.0';
        return {
          status: 'available', currentVersion: '0.1.0', latestVersion: version,
          releaseNotes: 'Changes in ' + version, publishedAt: null,
          releaseUrl: 'https://github.com/rememberber/MooTool/releases/tag/next-tauri-v' + version,
          downloadFileName: ready ? 'MooTool_0.2.0.app.tar.gz' : null, downloadReady: ready
        };
      };
      productUpdateApi.download = async () => sessionStorage.setItem('download-started', 'true');
    ` })
  })
  await page.goto('/')
  const sidebar = page.locator('.sidebar')
  await expect(sidebar.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  const menu = (detail: string) => page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('mootool://open-settings', { detail }))
  }, detail)
  const settings = page.locator('.settings-page')
  await menu('about')
  const check = settings.getByRole('button', { name: 'Check for Updates', exact: true })
  await expect(check).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('update-checks'))).toBeNull()
  await menu('appearance')
  await expect(settings.getByRole('combobox', { name: 'Window material' })).toBeVisible()
  await menu('check-updates')
  await expect(sidebar.getByRole('button', { name: /^Install and Restart/ })).toBeVisible()
  await expect(check).toBeVisible()
  await check.click()
  await expect(settings.getByText('No installer matches this device yet. Check the release page.')).toBeVisible()
  await expect(settings.locator('.settings-update-result__notes')).toHaveText('Changes in 0.3.0')
  await expect(page.getByRole('button', { name: /^(Download Update|Install and Restart)/ })).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('download-started'))).toBeNull()
  expect(await page.evaluate(() => sessionStorage.getItem('update-checks'))).toBe('2')
  await settings.getByRole('button', { name: 'Open Releases', exact: true }).click()
  expect(await page.evaluate(() => sessionStorage.getItem('release-url')))
    .toBe('https://github.com/rememberber/MooTool/releases/tag/next-tauri-v0.3.0')
})

test('Sidebar keeps downloaded updates available and restores the tool after viewing release notes', async ({ page }) => {
  await page.route('**/src/platform/api/updateApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      productUpdateApi.check = async () => ({
        status: 'available', currentVersion: '0.1.0', latestVersion: '0.2.0',
        productId: 'next-tauri', productName: 'MooTool Next Tauri',
        target: { platform: 'linux', architecture: 'x86_64' }, checkedAt: '2025-06-15T08:30:00.000Z', download: null,
        releaseNotes: '## Bug fixes\\n\\nUpdated the editor.\\n\\n<img src="https://example.invalid/note">',
        publishedAt: null, releaseUrl: null, downloadFileName: 'MooTool_0.2.0.AppImage', downloadReady: true
      });
      productUpdateApi.install = async () => {
        const count = Number(sessionStorage.getItem('test-update-installs') || 0);
        sessionStorage.setItem('test-update-installs', String(count + 1));
      };
      productUpdateApi.relaunch = async () => {
        const count = Number(sessionStorage.getItem('test-update-relaunches') || 0);
        sessionStorage.setItem('test-update-relaunches', String(count + 1));
        if (count === 0) throw Error('Test restart failure');
      };
    ` })
  })
  await page.goto('/')
  const sidebar = page.locator('.sidebar')
  await sidebar.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.settings-page').getByRole('button', { name: 'About & Updates', exact: true }).click()
  await page.getByRole('button', { name: 'Check for Updates', exact: true }).click()
  await sidebar.getByRole('button', { name: 'Encode', exact: true }).click()
  const input = page.getByRole('textbox', { name: 'Native text', exact: true })
  await input.fill('Keep this draft')
  const install = sidebar.getByRole('button', { name: 'Install and Restart · Version 0.2.0 is ready' })
  await install.hover()
  const notes = page.locator('.sidebar-update-notes').and(page.getByRole('tooltip'))
  await expect(notes.getByRole('heading', { name: 'Bug fixes' })).toBeVisible()
  await expect(notes.locator('img')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Viewing what’s new' })).toBeVisible()
  await expect(input).toBeHidden()
  await notes.hover()
  await expect(notes).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(notes).toHaveCount(0)
  await expect(input).toHaveText('Keep this draft')

  await install.focus()
  await expect(notes).toBeVisible()
  await page.keyboard.press('Enter')
  const confirmation = page.getByRole('dialog', { name: 'Confirm action' })
  await expect(confirmation).toContainText('0.2.0')
  await confirmation.getByRole('button', { name: 'Cancel' }).click()
  const installs = () => page.evaluate(() => sessionStorage.getItem('test-update-installs'))
  expect(await installs()).toBeNull()
  await expect(input).toHaveText('Keep this draft')

  await install.click()
  await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click()
  const restart = sidebar.getByRole('button', { name: 'Restart Now · Version 0.2.0 is ready' })
  await expect(sidebar.getByRole('alert')).toHaveText('Unable to restart MooTool')
  await restart.click()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('test-update-relaunches'))).toBe('2')
  expect(await installs()).toBe('1')
})

test('PDF confirms splitting, explains both tabs, and exports pages in the chosen order', async ({ page, context }) => {
  const makePdf = async (name: string, widths: number[]) => {
    const document = await PDFDocument.create()
    for (const width of widths) document.addPage([width, 500])
    return { name, mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) }
  }
  const first = await makePdf('Report.PDF', [100, 200, 300])
  const second = await makePdf('Appendix.pdf', [400, 500])
  const pageWidths = async (path: string) => (await PDFDocument.load(await readFile(path))).getPages().map((pdfPage) => pdfPage.getWidth())
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?surface=pdf')

  await page.getByRole('button', { name: 'Help', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'PDF split help' })).toContainText('_split.pdf')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const picker = page.locator('input[type="file"]')
  await picker.setInputFiles(first)
  await expect(page.getByRole('combobox', { name: 'Report.PDF Split rule' })).toHaveValue('odd')
  const startSplit = page.getByRole('button', { name: 'Start split' })
  await startSplit.click()
  const confirm = page.getByRole('dialog')
  await expect(confirm).toContainText('Start splitting the selected PDFs?')
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: /Copy path/ })).toHaveCount(0)
  await startSplit.click()
  const splitDownload = page.waitForEvent('download')
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click()
  const split = await splitDownload
  expect(split.suggestedFilename()).toBe('report_split.pdf')
  expect(await pageWidths(await split.path())).toEqual([100, 300])
  const summary = page.locator('.pdf-operation-summary')
  await expect(summary).toHaveText('Split complete, 2 pages written')
  await expect(page.locator('.toast--success')).toContainText('Split complete, 2 pages written')
  await startSplit.click()
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(summary).toHaveText('Split complete, 2 pages written')
  await page.getByRole('button', { name: 'Copy path report_split.pdf' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('report_split.pdf')

  await page.getByRole('tab', { name: 'Split PDF' }).press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Merge PDF' })).toBeFocused()
  await page.getByRole('button', { name: 'Help', exact: true }).click()
  const help = page.getByRole('dialog', { name: 'PDF merge help' })
  await expect(help).toContainText('Files are merged in list order')
  const close = help.getByRole('button', { name: 'Close PDF merge help' })
  await expect(help.getByRole('button')).toHaveCount(1)
  await expect(close.locator('svg circle')).toBeVisible()
  await expect(close).toBeFocused()
  await close.press('Enter')
  await expect(page.getByRole('button', { name: 'Help', exact: true })).toBeFocused()
  await picker.setInputFiles([first, second])
  await page.getByRole('button', { name: 'Move up Appendix.pdf' }).click()
  await expect(page.getByLabel('Report.PDF Merge pages')).toHaveAttribute('maxlength', '1000')
  await page.getByRole('textbox', { name: 'Report.PDF Merge pages' }).fill('3,1')
  const mergeDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Start merge' }).click()
  const merge = await mergeDownload
  expect(merge.suggestedFilename()).toBe('merge.pdf')
  expect(await pageWidths(await merge.path())).toEqual([400, 500, 300, 100])
  await expect(summary).toHaveText('Merge complete, 4 pages')
  await expect(page.locator('.toast--success').filter({ hasText: 'Merge complete, 4 pages' })).toBeVisible()
})

test('PDF reports each saved file, locks the commit and cancels only selected merge rows', async ({ page }) => {
  const document = await PDFDocument.create()
  document.addPage()
  const buffer = Buffer.from(await document.save())
  const files = ['one.pdf', 'two.pdf', 'three.pdf'].map(name => ({ name, mimeType: 'application/pdf', buffer }))
  await page.route('**/src/platform/api/pdfFilesApi.ts*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const begin = pdfFilesApi.begin
      pdfFilesApi.begin = async names => {
        if (names[0] === 'merge.pdf') return null
        const session = await begin(names)
        session.finish = async onSaved => {
          onSaved({ jobId: 'split', phase: 'saving', completed: 1, total: 2, name: names[0] })
          await new Promise(resolve => window.addEventListener('finish-saving', resolve, { once: true }))
          return names
        }
        return session
      }
    ` })
  })
  await page.goto('/?surface=pdf')
  const picker = page.locator('input[type=file]')
  await picker.setInputFiles(files.slice(0, 2))
  await expect(page.locator('.pdf-status')).toHaveText(['Ready', 'Ready'])
  await page.getByRole('button', { name: 'Start split' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
  const saving = page.getByRole('progressbar', { name: 'Saving PDFs' })
  await expect(saving).toHaveAttribute('value', '1')
  await expect(saving).toHaveAttribute('max', '2')
  await expect(page.locator('.pdf-output-strip--progress')).toContainText('1/2')
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()
  await expect(page.getByRole('tab', { name: 'Merge PDF' })).toBeDisabled()
  await expect(page.locator('.pdf-status')).toHaveText(['Running', 'Running'])
  await page.evaluate(() => window.dispatchEvent(new Event('finish-saving')))
  await expect(page.locator('.pdf-status')).toHaveText(['Done', 'Done'])
  await expect(page.locator('.pdf-output-item')).toHaveCount(2)
  await page.getByRole('tab', { name: 'Merge PDF' }).click()
  await picker.setInputFiles(files)
  await page.getByLabel('Select two.pdf').uncheck()
  await page.getByRole('button', { name: 'Start merge' }).click()
  await expect(page.locator('.pdf-status')).toHaveText(['Cancelled', 'Ready', 'Cancelled'])
  await expect(page.locator('.pdf-operation-summary')).toHaveText('Cancelled')
  await expect(page.locator('.pdf-output-item')).toHaveCount(0)
  await expect(page.getByLabel('two.pdf Merge pages')).toBeEditable()
})

test('PDF disables an invalid range until a corrected export succeeds', async ({ page }) => {
  const document = await PDFDocument.create()
  document.addPage([100, 300])
  document.addPage([200, 300])
  await page.goto('/?surface=pdf')
  await page.locator('input[type=file]').setInputFiles({
    name: 'sheets.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save())
  })
  await page.getByLabel('sheets.pdf Split rule').selectOption('custom')
  const pages = page.getByLabel('sheets.pdf Output pages')
  await expect(page.locator('.pdf-table input:not([type=checkbox])').first()).toHaveAttribute('maxlength', '1000')
  await pages.fill('2'.padEnd(1000) + ',1')
  await expect(pages).toHaveValue('2'.padEnd(1000))
  const start = page.getByRole('button', { name: 'Start split' })
  const confirm = page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true })
  await pages.fill('3')
  await expect(start).toBeDisabled()
  await expect(page.locator('.pdf-validation')).toContainText('Page range is outside 1-2')
  const summary = page.locator('.pdf-operation-summary')
  await expect(page.locator('.pdf-output-item')).toHaveCount(0)
  await pages.fill('2')
  await expect(start).toBeEnabled()
  await expect(page.locator('.pdf-status')).toHaveText('Ready')
  await start.click()
  const download = page.waitForEvent('download')
  await confirm.click()
  const output = await PDFDocument.load(await readFile(await (await download).path()))
  expect(output.getPages().map(item => item.getWidth())).toEqual([200])
  await expect(summary).toHaveAttribute('role', 'status')
  await expect(page.locator('.pdf-status')).toHaveText('Done')
  await page.getByLabel('sheets.pdf Split rule').selectOption('odd')
  await expect(page.locator('.pdf-status')).toHaveText('Done')
  await expect(summary).toHaveText('Split complete, 1 pages written')
})

test('PDF export errors stay available for copying and dismissal', async ({ page, context }) => {
  const pdf = await PDFDocument.create()
  pdf.addPage()
  const openMessage = 'Processing failed: Unable to open the exported PDF\nThe file was moved.'
  const revealMessage = 'Processing failed: The output folder is unavailable'
  await page.route(/\/src\/platform\/api\/pdfFilesApi\.ts(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      pdfFilesApi.actOnOutput = async (_, action) => {
        const message = action === 'open'
          ? 'Unable to open the exported PDF\\nThe file was moved.'
          : 'The output folder is unavailable';
        throw { code: 'pdf_output_unavailable', message, retryable: true };
      };
    ` })
  })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.clock.install()
  await page.goto('/?surface=pdf')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save())
  })
  await expect(page.getByRole('checkbox', { name: 'Select report.pdf' })).toBeChecked()
  await page.getByRole('button', { name: 'Start split' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
  const output = page.locator('.pdf-output-item')
  const open = output.getByRole('button', { name: 'Open file report_split.pdf' })
  await open.click()
  await open.click()
  await output.getByRole('button', { name: 'Show in folder report_split.pdf' }).click()
  const errors = page.locator('.toast-viewport').getByRole('alert')
  await expect(errors.locator('.toast__message')).toHaveText([openMessage, revealMessage])

  await output.getByRole('button', { name: 'Copy path report_split.pdf' }).click()
  const success = page.locator('.toast-viewport').getByRole('status').filter({ hasText: 'Output path copied' })
  await expect(success).toContainText('Output path copied')
  await page.clock.fastForward(6_000)
  await expect(success).toHaveCount(0)
  await expect(errors).toHaveCount(2)

  const openError = errors.filter({ hasText: 'Unable to open the exported PDF' })
  await openError.getByRole('button', { name: 'Copy error details' }).click()
  await expect(openError.getByRole('button', { name: 'Copied' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(openMessage)
  await openError.getByRole('button', { name: 'Dismiss notification' }).click()
  await expect(errors.locator('.toast__message')).toHaveText([revealMessage])
})

test('workspace errors survive tool navigation', async ({ page }) => {
  await page.route(/\/src\/platform\/api\/historyApi\.ts(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      historyApi.record = async () => { throw new Error('Unable to record tool history'); };
    ` })
  })
  await page.goto('/')
  const navigation = page.locator('.tool-nav')
  await navigation.getByRole('button', { name: 'Calculator', exact: true }).click()
  const error = page.locator('.toast-viewport').getByRole('alert')
  await expect(error).toContainText('Unable to record tool history')
  const home = navigation.getByRole('button', { name: 'MooTool', exact: true })
  await home.click()
  await expect(home).toHaveAttribute('aria-current', 'page')
  await expect(error).toBeVisible()
  await error.getByRole('button', { name: 'Dismiss notification' }).click()
  await expect(error).toHaveCount(0)
})

test('PDF cancellation discards staged split outputs and makes the queue editable', async ({ page }) => {
  const document = await PDFDocument.create()
  document.addPage()
  const buffer = Buffer.from(await document.save())
  await page.route(/\/src\/platform\/api\/pdfFilesApi\.ts(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const begin = pdfFilesApi.begin;
      pdfFilesApi.begin = async (...args) => {
        const session = await begin(...args);
        const write = session.write;
        session.write = async (...params) => {
          await write(...params);
          document.documentElement.dataset.testPdfStaged = 'true';
          await new Promise(resolve => window.addEventListener('resume-pdf-export', resolve, { once: true }));
        };
        return session;
      };
    ` })
  })
  const downloads: string[] = []
  page.on('download', (download) => downloads.push(download.suggestedFilename()))
  await page.goto('/?surface=pdf')
  await page.locator('input[type="file"]').setInputFiles(['first.pdf', 'second.pdf'].map((name) => ({ name, mimeType: 'application/pdf', buffer })))
  await expect(page.getByRole('checkbox', { name: 'Select second.pdf' })).toBeChecked()
  await page.getByRole('button', { name: 'Start split' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-test-pdf-staged', 'true')
  await expect(page.getByRole('progressbar', { name: 'Processing PDFs' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Cancelling…' })).toBeDisabled()
  await page.evaluate(() => window.dispatchEvent(new Event('resume-pdf-export')))
  await expect(page.locator('.pdf-operation-summary')).toHaveText('Cancelled')
  await expect(page.getByRole('checkbox', { name: 'Select second.pdf' })).toBeEnabled()
  await expect(page.locator('.pdf-output-item')).toHaveCount(0)
  expect(downloads).toEqual([])
})

test('Network workspace keeps the Electron split, conversion fields and output across width changes', async ({ page }) => {
  await page.setViewportSize({ width: 1192, height: 920 })
  await page.goto('/?surface=network')
  const output = page.locator('.network-output-panel')
  const form = page.locator('.network-actions')
  const divider = page.locator('.network-workspace').getByRole('separator')
  const address = form.locator('.network-conversion').getByRole('textbox', { name: 'IPv4' })
  const integer = form.getByRole('textbox', { name: 'Long' })
  await expect(output.locator('header')).toHaveCSS('height', '49px')
  await expect(output.locator('pre')).toContainText('Run a network command')
  expect((await output.boundingBox())!.height).toBe(920)
  const split = () => output.evaluate(el => Math.round(el.getBoundingClientRect().width))
  expect(await split()).toBe(685)
  await expect(address).toHaveValue('127.0.0.1')
  await integer.fill('4294967295')
  await form.getByRole('button', { name: '↑ Convert' }).click()
  await expect(address).toHaveValue('255.255.255.255')
  await address.fill('0.0.0.0')
  await form.getByRole('button', { name: 'Convert ↓' }).click()
  await expect(integer).toHaveValue('0')
  await integer.fill('4294967296')
  await form.getByRole('button', { name: '↑ Convert' }).click()
  await expect(page.getByRole('alert')).toContainText('Invalid IPv4 number')
  await expect(address).toHaveValue('0.0.0.0')
  await page.getByRole('button', { name: 'Dismiss notification' }).click()
  await movePaneDivider(page, divider, 190)
  await expect.poll(split).toBe(875)
  expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.setViewportSize({ width: 720, height: 760 })
  await expect(divider).toBeHidden()
  expect(await output.boundingBox()).toMatchObject({ x: 0, width: 720, height: 310 })
  expect(await form.boundingBox()).toMatchObject({ x: 0, y: 310, width: 720 })
  await form.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.setViewportSize({ width: 1192, height: 920 })
  await expect.poll(split).toBe(875)
  await expect(integer).toHaveValue('4294967296')
  await page.reload()
  await expect.poll(split).toBe(875)
})

test('Network submits a command with Enter and reports cancellation without an error toast', async ({ page }) => {
  await page.route('**/src/platform/api/networkToolsApi.ts', route => route.fulfill({
    contentType: 'application/javascript',
    body: `export const networkToolsApi = {
      interfaces: async () => [],
      resolve: async host => [host + ' result'],
      whois: async () => { throw new Error('ABORTED') }
    }`
  }))
  await page.goto('/?surface=network')
  const commands = page.locator('.network-command-row')
  const output = page.locator('.network-output-panel pre')
  const dns = commands.nth(3).getByRole('textbox')
  await dns.fill('example.test')
  await dns.press('Enter')
  await expect(output).toHaveText('example.test result')
  await commands.last().getByRole('textbox').press('Enter')
  await expect(output).toHaveText('Command stopped')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('Network local address editors show the latest refresh without replacing the output', async ({ page }) => {
  await page.route('**/src/platform/api/networkToolsApi.ts', route => route.fulfill({
    contentType: 'application/javascript',
    body: `export const networkToolsApi = {
      interfaces: () => new Promise((resolve, reject) => {
        const id = document.documentElement.dataset.refresh = String(Number(document.documentElement.dataset.refresh || 0) + 1)
        window.addEventListener('addresses-' + id, ({ detail }) => {
          if (!detail) reject(new Error('Could not refresh addresses'))
          else resolve(detail)
        }, { once: true })
      })
    }`
  }))
  await page.goto('/?surface=network')
  const editors = page.locator('.network-local-addresses .cm-content')
  const refresh = page.getByRole('button', { name: 'Refresh', exact: true })
  await expect(editors).toHaveCount(2)
  await expect(editors.first()).toHaveAttribute('contenteditable', 'false')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mootool-operation-restore', {
    detail: { toolId: 'network', inputText: '2130706433', outputText: '127.0.0.1', metadataJson: '{"operation":"integer"}' }
  })))
  const output = page.locator('.network-output-panel pre')
  await expect(output).toHaveText('127.0.0.1')
  await refresh.click()
  await refresh.click()
  await page.evaluate(() => {
    const latest = Number(document.documentElement.dataset.refresh)
    window.dispatchEvent(new CustomEvent('addresses-' + latest, {
      detail: [
        { addresses: ['192.0.2.21', '2001:db8:1234:1234:1234:1234:1234:1234'] },
        { addresses: ['192.0.2.20', '192.0.2.21', '::1'] }
      ]
    }))
    window.dispatchEvent(new CustomEvent('addresses-' + (latest - 1), { detail: [{ addresses: ['192.0.2.1'] }] }))
  })
  await expect(editors.first().locator('.cm-line')).toHaveText(['192.0.2.20', '192.0.2.21'])
  await expect(editors.last().locator('.cm-line')).toHaveText(['2001:db8:1234:1234:1234:1234:1234:1234', '::1'])
  await refresh.click()
  await page.evaluate(() => window.dispatchEvent(new Event('addresses-' + document.documentElement.dataset.refresh)))
  await expect(page.getByRole('alert')).toContainText('Could not refresh addresses')
  await expect(editors.first().locator('.cm-line')).toHaveCount(2)
  await expect(output).toHaveText('127.0.0.1')
})

test('HTTP request and response tabs stay independent and errors leave both panes in place', async ({ page }) => {
  await page.setViewportSize({ width: 1192, height: 920 })
  await page.goto('/?surface=http')
  const request = page.locator('.http-request-card')
  const response = page.locator('.http-response-card')
  const params = request.getByRole('tab', { name: 'Params' })
  const body = request.getByRole('tab', { name: 'Body' })
  const headers = response.getByRole('tab', { name: 'Response Headers' })
  await expect(params).toHaveAttribute('aria-selected', 'true')
  await params.press('ArrowLeft')
  await expect(body).toBeFocused()
  await expect(body).toHaveAttribute('aria-selected', 'true')
  await request.getByRole('textbox', { name: 'HTTP request body' }).fill('{"draft":true}')
  await expect(request.locator('.cm-gutters')).toHaveCSS('width', '58px')
  await expect(request.locator('.cm-foldGutter')).toHaveCSS('width', '15px')
  await expect(response.locator('.cm-gutters')).toHaveCSS('width', '43px')
  await expect(request.locator('.cm-scroller')).toHaveCSS('font-size', '11px')
  await expect(response.locator('.cm-scroller')).toHaveCSS('font-size', '11px')
  await response.getByRole('tab', { name: 'Response Body' }).press('ArrowRight')
  await expect(headers).toBeFocused()
  await expect(body).toHaveAttribute('aria-selected', 'true')
  await body.press('Home')
  await expect(params).toBeFocused()
  await params.press('End')
  await expect(request.locator('.cm-content')).toHaveText('{"draft":true}')
  await expect(headers).toHaveAttribute('aria-selected', 'true')
  const bounds = await response.boundingBox()
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Enter a request URL')
  expect(await response.boundingBox()).toEqual(bounds)
})

test('HTTP keeps the collection, request fields and response controls usable side by side', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: 'en-US' }, appearance: { fontSize: 18 }
    }))
  })
  await page.setViewportSize({ width: 560, height: 650 })
  await page.route('**/layout-fixture', (route) => route.fulfill({ status: 201, body: 'sample' }))
  await page.goto('/?surface=http')
  await page.getByPlaceholder('https://api.example.com').fill(new URL('/layout-fixture', page.url()).href)
  const timeout = page.getByRole('spinbutton', { name: 'Request timeout' })
  await timeout.fill('500')
  await timeout.press('Enter')
  await expect(timeout).toHaveValue('1000')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings')!).network?.requestTimeoutMs)).toBe(1000)
  await expect(page.locator('.http-status')).toHaveText('201')
  await page.getByRole('button', { name: 'Send', exact: true }).click({ trial: true })
  await page.setViewportSize({ width: 970, height: 650 })
  expect(await page.locator('.http-response-card .utility-segment').evaluateAll((buttons) =>
    buttons.every((button) => button.scrollHeight <= button.clientHeight + 1))).toBe(true)
  await page.locator('.http-response-card > header > button').click()
  const request = page.locator('.http-request-card')
  const response = page.locator('.http-response-card')
  await request.locator('.http-add-first').click()
  await request.getByRole('textbox', { name: 'Name' }).fill('q')
  await request.getByRole('textbox', { name: 'Value' }).fill('demo')
  await expect(request.getByRole('button', { name: 'Remove entry' })).toBeInViewport({ ratio: 1 })
  await request.getByRole('tab', { name: 'Cookies', exact: true }).click()
  await request.locator('.http-add-first').click()
  await request.getByRole('textbox', { name: 'Domain' }).fill('example.test')
  for (const width of [800, 1150, 1440, 600]) {
    await page.setViewportSize({ width, height: 680 })
    const controls = page.locator('.http-collection-panel footer button, .http-collection-panel header button, .http-response-card > header button, .http-cookie-editor button')
    await expect.poll(() => controls.evaluateAll((buttons) => buttons.filter((button) => {
      const bounds = button.getBoundingClientRect()
      const center = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      return !button.contains(center)
    }).map((button) => button.title || button.textContent))).toEqual([])
    expect(await request.locator('.http-cookie-editor').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  }
  await response.getByRole('button', { name: 'Find', exact: true }).click()
  await expect(response.getByRole('textbox', { name: 'Find' })).toBeFocused()
  await page.keyboard.press('Escape')
  await response.locator('header > button').click()
  await expect(request.getByRole('textbox', { name: 'Domain' })).toHaveValue('example.test')
  await request.getByRole('tab', { name: 'Params', exact: true }).click()
  await expect(request.getByRole('textbox', { name: 'Value' })).toHaveValue('demo')
})

test('HTTP preserves saved response panes in the naming dialog, collection and detached window', async ({ page }) => {
  const stored = {
    id: 7, method: 'GET', url: 'https://example.test/snapshot', name: 'Snapshot', body: '', bodyType: 'application/json',
    params: [], headers: [], cookies: [], createTime: '', modifiedTime: '',
    responseBody: 'saved body', responseHeaders: 'X-Label:  original\nX-Label: second', responseCookies: 'pref=dark'
  }
  await page.addInitScript((item) => {
    localStorage.setItem('mootool-next-tauri:http-saved:v2', JSON.stringify([item]))
  }, stored)
  await page.goto('/?surface=http')
  await page.getByRole('button', { name: /Snapshot GET/ }).click()
  await expect(page.locator('.http-status')).toHaveCount(0)
  await page.getByRole('tab', { name: 'Response Headers' }).click()
  const lines = page.locator('.http-response-card .cm-content .cm-line')
  await expect(lines).toHaveText(stored.responseHeaders.split('\n'))
  const opened = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Open response window' }).click()
  const detached = await opened
  await detached.getByRole('tab', { name: 'Response Body' }).press('End')
  await expect(detached.getByRole('tab', { name: 'Response Cookies' })).toBeFocused()
  await expect(detached.locator('.cm-gutters')).toHaveCSS('width', '43px')
  await expect(detached.getByLabel('Response Cookies', { exact: true })).toHaveText(stored.responseCookies)
  await detached.getByRole('tab', { name: 'Response Headers' }).click()
  await expect(detached.locator('.cm-content .cm-line')).toHaveText(stored.responseHeaders.split('\n'))
  await detached.close()
  const save = page.getByRole('button', { name: 'Save request' })
  await save.click()
  const dialog = page.getByRole('dialog', { name: 'Request name' })
  const field = dialog.getByRole('textbox')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue(stored.name)
  await field.fill('   ')
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await field.press('Escape')
  await expect(save).toBeFocused()
  await save.click()
  await field.fill('  Renamed  ')
  await field.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('OS protected storage unavailable')
  await expect(field).toHaveValue('  Renamed  ')
  await expect(page.locator('.http-saved-request strong')).toHaveText('Snapshot')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:http-saved:v2')!))
  expect(saved).toEqual([stored])

})

test('HTTP imports multiline cURL with editable validation and keeps a late response out of the imported draft', async ({ page }) => {
  let releaseResponse!: () => void
  const responsePending = new Promise<void>((resolve) => { releaseResponse = resolve })
  await page.route('**/http-fixture/slow', async (route) => {
    await responsePending
    await route.fulfill({ json: { oldResponse: true } })
  })
  await page.goto('/?surface=http')
  const url = page.getByPlaceholder('https://api.example.com')
  await url.fill('http://127.0.0.1:1421/http-fixture/slow')
  const firstRequest = page.waitForRequest('**/http-fixture/slow')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await firstRequest
  const opener = page.getByRole('button', { name: 'Import cURL', exact: true })
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Import cURL', exact: true })
  const command = dialog.getByRole('textbox', { name: 'Paste a cURL command' })
  const submit = dialog.getByRole('button', { name: 'Import', exact: true })
  await expect(command).toBeFocused()
  await expect(submit).toBeDisabled()
  await command.fill('curl')
  await submit.click()
  await expect(dialog.getByRole('alert')).toHaveText('The curl command has no URL')
  await expect(command).toHaveValue('curl')

  const endpoint = 'https://example.test/new'
  const continuation = ' ' + '\\' + '\n  '
  await command.fill([
    `curl '${endpoint}'`,
    "-H 'Content-Type: application/json; charset=UTF-8'",
    `--data-raw '{"ok":true}'`
  ].join(continuation))
  await submit.click()
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
  await expect(url).toHaveValue(endpoint)
  await expect(page.getByRole('combobox', { name: 'Method', exact: true })).toHaveValue('POST')
  await expect(page.getByRole('combobox', { name: 'Body type', exact: true })).toHaveValue('application/json; charset=UTF-8')
  const body = page.getByRole('textbox', { name: 'HTTP request body' })
  await expect(body).toHaveText('{"ok":true}')
  await expect(body).toHaveAttribute('data-language', 'json')
  await page.getByRole('button', { name: 'Format', exact: true }).click()
  await expect(body.locator('.cm-line')).toHaveText(['{', '"ok": true', '}'])

  releaseResponse()
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  await expect(page.getByText('Send a request to inspect its response')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'HTTP response' })).not.toContainText('oldResponse')
  await expect(url).toHaveValue(endpoint)
})

test('HTTP response windows keep independent responses, find matches and copy the selected pane', async ({ context, page }) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { document.documentElement.dataset.copiedText = text } }
    })
  })
  await page.route('**/http-window-fixture/*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1)!
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json', 'x-fixture': id },
      body: JSON.stringify({ message: `response ${id}` })
    })
  })
  await page.goto('/?surface=http')
  const firstUrl = new URL('/http-window-fixture/first', page.url()).href
  const secondUrl = new URL('/http-window-fixture/second', page.url()).href
  const url = page.getByPlaceholder('https://api.example.com')
  await url.fill(firstUrl)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'HTTP response' })).toContainText('response first')
  const response = page.getByRole('textbox', { name: 'HTTP response' })
  await response.press('ControlOrMeta+f')
  const bar = page.locator('.http-find')
  const query = bar.getByRole('textbox')
  await expect(query).toBeFocused()
  await bar.getByRole('checkbox', { name: 'Use regex' }).check()
  await query.fill('missing')
  await query.press('Enter')
  await expect(page.locator('.toast--info')).toHaveText('No matches found')
  await query.fill('resp.nse')
  await expect(bar.getByText('Found: 1')).toBeVisible()
  await query.press('Enter')
  await expect(query).toBeFocused()
  await query.press('Escape')
  await expect(response).toBeFocused()
  await expect(bar).toHaveCount(0)
  const firstOpened = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Open response window' }).click()
  const first = await firstOpened
  await expect(first.locator('.http-response-window header strong')).toHaveText(firstUrl)
  const find = first.getByRole('textbox', { name: 'Find', exact: true })
  await find.fill('response first')
  await expect(first.locator('.cm-searchMatch')).toHaveText('response first')

  await url.fill(secondUrl)
  const secondOpened = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Send to response window' }).click()
  const second = await secondOpened
  await expect(second.getByLabel('Response Body', { exact: true })).toContainText('response second')
  await expect(first.getByLabel('Response Body', { exact: true })).toContainText('response first')
  await first.getByRole('tab', { name: 'Response Headers' }).click()
  await expect(first.getByLabel('Response Headers', { exact: true })).toContainText('x-fixture: first')
  await first.getByRole('button', { name: 'Copy current response' }).click()
  await expect(first.locator('html')).toHaveAttribute('data-copied-text', /x-fixture: first/)
  await second.close()
  await expect(first.getByLabel('Response Headers', { exact: true })).toContainText('x-fixture: first')
  await first.close()
})

test('HTTP keeps non-2xx bodies, finds CRLF text in both windows and copies the original bytes as text', async ({ context, page }) => {
  const source = 'first\r\nsecond\r\nlast'
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { document.documentElement.dataset.copiedText = text } }
    })
  })
  await page.route('**/missing-fixture', route => route.fulfill({ status: 404, contentType: 'text/plain', body: source }))
  await page.goto('/?surface=http')
  await page.getByPlaceholder('https://api.example.com').fill(new URL('/missing-fixture', page.url()).href)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Not Found')
  await expect(page.locator('.http-status--error')).toHaveText('404')
  const response = page.getByRole('textbox', { name: 'HTTP response' })
  await expect(response).toContainText('second')
  await response.press('ControlOrMeta+f')
  const query = page.locator('.http-find').getByRole('textbox')
  await query.fill('last')
  await query.press('Enter')
  await query.press('Escape')
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('last')
  const opened = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Open response window' }).click()
  const popup = await opened
  await expect(popup.locator('header span')).toContainText('404 Not Found')
  const find = popup.getByRole('textbox', { name: 'Find', exact: true })
  await find.fill('last')
  await find.press('Enter')
  await popup.locator('.cm-content').focus()
  await expect.poll(() => popup.evaluate(() => window.getSelection()?.toString())).toBe('last')
  await popup.getByRole('button', { name: 'Copy current response' }).click()
  await expect.poll(() => popup.evaluate(() => document.documentElement.dataset.copiedText)).toBe(source)
  await popup.close()
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:http-history:v2')!))
  expect(history).toHaveLength(1)
  expect(history[0]).toMatchObject({ status: '404', responseBody: '', headers: [], cookies: [], body: '' })
})

test('HTTP invalid URLs release the send button and restore the failure without a duplicated zero', async ({ page }) => {
  await page.goto('/?surface=http')
  await page.getByPlaceholder('https://api.example.com').fill('http://[')
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await send.click()
  await expect(page.getByRole('alert')).toContainText('Invalid request')
  await expect(send).toBeEnabled()
  await expect(page.locator('.http-status')).toHaveText('INVALID_REQUEST')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const record = page.locator('.http-history-record')
  await expect(record).toContainText('0 INVALID_REQUEST')
  await record.click()
  await expect(page.locator('.http-status')).toHaveText('INVALID_REQUEST')
})

test('HTTP history search follows the latest query and restoring a record uses its saved request link', async ({ page }) => {
  await page.addInitScript(() => {
    const details = {
      method: 'GET', params: [], headers: [], cookies: [], body: '', bodyType: 'application/json',
      responseBody: '', responseHeaders: '', responseCookies: '',
      createTime: '2025-06-15 16:30:00', modifiedTime: '2025-06-15 16:30:00'
    }
    localStorage.setItem('mootool-next-tauri:http-saved:v2', JSON.stringify([
      { ...details, id: 2, name: 'Original saved request', url: 'https://example.test/original' },
      { ...details, id: 12, name: 'Unrelated saved request', url: 'https://example.test/unrelated' }
    ]))
    localStorage.setItem('mootool-next-tauri:http-history:v2', JSON.stringify([
      {
        ...details, id: 12, requestIdValue: 2, name: 'Linked record', title: 'Linked record', url: 'https://linked.example.test/secret',
        status: '201 Created', costTime: 42, responseBody: '{"linked":true}', responseHeaders: 'Content-Type: application/json'
      },
      {
        ...details, id: 13, requestIdValue: 999, name: 'Orphan record', title: 'Orphan record', url: 'https://orphan.example.test/secret',
        status: '404 Not Found', costTime: 13, responseBody: 'historical response'
      }
    ]))
  })
  await page.route((url) => url.pathname === '/src/platform/api/httpApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const listHistory = httpApi.listHistory;
      httpApi.listHistory = async (query) => {
        const result = await listHistory(query);
        if (query === 'Linked') {
          document.documentElement.dataset.httpHistoryPending = 'true';
          await new Promise(resolve => window.addEventListener('resume-http-history', resolve, { once: true }));
        }
        return result;
      };
    ` })
  })

  await page.goto('/?surface=http')
  const opener = page.getByRole('button', { name: 'History', exact: true })
  const history = page.getByRole('dialog', { name: 'HTTP request history' })
  const search = history.getByRole('textbox', { name: 'Search name or URL' })
  const clear = history.getByRole('button', { name: 'Clear all' })
  const url = page.getByPlaceholder('https://api.example.com')
  await opener.click()
  await expect(search).toBeFocused()
  await expect(history.locator('article')).toHaveCount(2)
  await search.fill('Linked')
  await expect(page.locator('html')).toHaveAttribute('data-http-history-pending', 'true')
  await search.fill('Orphan')
  await expect(history.locator('article')).toHaveCount(1)
  await page.evaluate(() => window.dispatchEvent(new Event('resume-http-history')))
  await expect(history.getByText('Linked record')).toHaveCount(0)
  await expect(history).not.toContainText('/secret')
  await history.getByRole('button', { name: /GET.*orphan.example.test/ }).click()
  await expect(opener).toBeFocused()
  await expect(url).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Delete request' })).toBeDisabled()

  await page.getByPlaceholder('Search', { exact: true }).fill('Unrelated')
  await expect(page.getByRole('button', { name: /Original saved request/ })).toHaveCount(0)
  await opener.click()
  await history.getByRole('button', { name: /GET.*linked.example.test/ }).click()
  await expect(url).toHaveValue('https://example.test/original')
  await expect(page.getByRole('textbox', { name: 'HTTP response' })).not.toContainText('linked')
  await expect(page.getByRole('button', { name: 'Delete request' })).toBeEnabled()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:http-saved:v2')!))
  expect(saved).toHaveLength(2)
  expect(saved).toContainEqual(expect.objectContaining({ id: 2, name: 'Original saved request', url: 'https://example.test/original' }))

  await opener.click()
  await clear.click()
  const confirm = page.getByRole('dialog', { name: 'Confirm action' })
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(clear).toBeFocused()
  await expect(history.locator('article')).toHaveCount(2)
  await clear.click()
  await confirm.getByRole('button', { name: 'Clear all' }).click()
  await expect(history.getByText('No request history')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(opener).toBeFocused()
})

test('Calculator restores saved conversions and older Electron integer operations to their input fields', async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'mootool.func-history.v1'
    if (localStorage.getItem(key)) return
    const legacy = { funcType: 'calculator', extraData: null, createTime: '2025-06-15 16:30:00' }
    localStorage.setItem(key, JSON.stringify([
      { ...legacy, id: 1, summary: '最大公約数', inputText: '18, 12', outputText: '6' },
      { ...legacy, id: 2, summary: 'IEEE 754 32 (big) HEX → DEC', inputText: '40000000', outputText: '2.0' }
    ]))
  })
  await page.goto('/?surface=calculator')
  const expression = page.getByRole('textbox', { name: 'Expression' })
  const result = page.getByRole('status', { name: 'Result' })
  const hex = page.locator('#calculator-hex')
  const decimal = page.locator('#calculator-decimal')
  const floatHex = page.locator('#calculator-float-hex')
  const format = page.getByRole('combobox', { name: 'Float format' })
  const byteOrder = page.getByRole('combobox', { name: 'Byte order' })
  const floatConvert = page.getByRole('button', { name: 'IEEE 754 HEX → DEC' })
  const historyButton = page.getByRole('button', { name: 'History', exact: true })
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await expression.fill('9 + 5')
  await hex.fill('2a')
  await page.getByRole('button', { name: 'HEX → DEC', exact: true }).click()
  await expect(result).toHaveText('42')
  await hex.fill('ff')
  await decimal.fill('255')
  await page.getByRole('button', { name: 'Clear recent calculations' }).click()
  await expect(page.getByText('No calculation history')).toBeVisible()

  await historyButton.click()
  await history.getByRole('button', { name: /HEX → DEC.*42/ }).click()
  await expect(hex).toHaveValue('2a')
  await expect(decimal).toHaveValue('42')
  await expect(expression).toHaveValue('9 + 5')
  await historyButton.click()
  await history.getByRole('button', { name: /最大公約数/ }).click()
  const gcd = page.locator('.calculator-operation-panel').filter({ has: page.getByRole('heading', { name: 'GCD', exact: true }) })
  await expect(gcd.getByRole('textbox', { name: 'Value 1' })).toHaveValue('18')
  await expect(gcd.getByRole('textbox', { name: 'Value 2' })).toHaveValue('12')
  await expect(result).toHaveText('6')

  await format.selectOption('64')
  await byteOrder.selectOption('little')
  await floatHex.fill('000000000000F03F')
  await floatConvert.click()
  await expect(result).toHaveText('1.0')
  await historyButton.click()
  await history.getByRole('button', { name: /IEEE 754 32 \(big\)/ }).click()
  await expect(format).toHaveValue('32')
  await expect(byteOrder).toHaveValue('big')
  await expect(floatHex).toHaveValue('40000000')
  await expect(result).toHaveText('2.0')

  await page.goto('/')
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Operation history', exact: true }).click()
  const operations = page.getByRole('dialog', { name: 'Operation history' })
  await operations.locator('article').filter({ hasText: 'IEEE 754 64 (little) HEX → DEC' })
    .getByRole('button', { name: 'Restore in tool', exact: true }).click()
  await expect(format).toHaveValue('64')
  await expect(byteOrder).toHaveValue('little')
  await expect(floatHex).toHaveValue('000000000000F03F')
  await expect(page.locator('#calculator-float-decimal')).toHaveValue('1.0')
  await expect(result).toHaveText('1.0')
  await expect(expression).toHaveValue('9 + 5')
})

test('Calculator keeps both panes usable across the divider breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 640 })
  await page.goto('/?surface=calculator')
  const layout = page.locator('.calculator-layout')
  const controls = layout.locator('.calculator-controls')
  const results = layout.locator('.calculator-output-panel')
  const divider = layout.getByRole('separator')
  const expression = page.locator('#calculator-expression')
  await expression.fill('10 * 7')
  await expression.press('Enter')
  await expect(results.locator('output')).toHaveText('70')
  await expect(divider).toBeVisible()
  await divider.press('ArrowRight')
  await expect.poll(async () => (await controls.boundingBox())!.width).toBeCloseTo(396, 0)
  await page.setViewportSize({ width: 620, height: 640 })
  await expect(divider).toBeHidden()
  await expect(controls).toHaveCSS('width', '360px')
  await expect(results).toBeInViewport({ ratio: 1 })
  expect(await layout.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  const actions = controls.locator('.calculator-base-actions').first()
  const [down, up] = await actions.getByRole('button').evaluateAll(items => items.map(item => item.getBoundingClientRect().width))
  expect(down).toBeCloseTo(up, 0)
  expect(down + up + 10).toBeCloseTo((await actions.boundingBox())!.width, 0)
  await page.setViewportSize({ width: 420, height: 640 })
  await expect(results).toHaveCSS('grid-row-start', '1')
  await expect(expression).toHaveValue('10 * 7')
  await page.setViewportSize({ width: 760, height: 640 })
  await expect.poll(async () => (await controls.boundingBox())!.width).toBeCloseTo(396, 0)
  await expect(results.locator('output')).toHaveText('70')
})

test('Calculator keeps results and errors in view while using lower sections in a narrow workspace', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 420, height: 620 })
  await page.goto('/?surface=calculator')
  const result = page.getByRole('status', { name: 'Result' })
  await page.getByRole('button', { name: 'C(n,m)', exact: true }).click()
  await expect(result).toHaveText('10')
  await expect(result).toBeInViewport({ ratio: 1 })
  await page.locator('#calculator-float-hex').fill('1')
  await page.getByRole('button', { name: 'IEEE 754 HEX → DEC' }).click()
  const alert = page.getByRole('alert')
  const message = 'IEEE 754 32-bit input requires exactly 8 hexadecimal digits'
  await expect(alert.locator('.toast__message')).toHaveText(message)
  await expect(alert).toBeInViewport({ ratio: 1 })
  await alert.getByRole('button', { name: 'Copy error details' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(message)
  await expect(result).toHaveText('10')
  await page.locator('#calculator-float-hex').fill('3f800000')
  await page.getByRole('button', { name: 'IEEE 754 HEX → DEC' }).click()
  await expect(result).toHaveText('1.0')
  await expect(alert).toHaveCount(0)
})

for (const kind of ['calculator', 'regex'] as const) {
  test(`${kind} retains edits made before SQLite returns and serializes subsequent saves`, async ({ page }) => {
    await page.route('**/src/platform/api/localDataApi.ts', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        localDataApi.getToolDraft = async () => {
          await new Promise(resolve => window.addEventListener('read-draft', resolve, { once: true }));
          return JSON.stringify({ expression: 'stale', pattern: 'stale' });
        };
        let writing = false;
        localDataApi.saveToolDraft = async (kind, raw) => {
          if (writing) sessionStorage.setItem('parallel-write', 'yes');
          writing = true;
          if (!sessionStorage.getItem('write-started')) {
            sessionStorage.setItem('write-started', 'yes');
            await new Promise(resolve => window.addEventListener('finish-save', resolve, { once: true }));
          }
          sessionStorage.setItem('last-save', raw);
          writing = false;
        };
      ` })
    })
    await page.goto('/?surface=' + kind)
    const calculator = kind === 'calculator'
    const editor = page.locator(calculator ? '#calculator-expression' : '#regex-pattern')
    const field = calculator ? 'expression' : 'pattern'
    const key = `mootool.${kind}.draft`
    await editor.fill('first')
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('write-started'))).toBe('yes')
    await editor.fill('second')
    await editor.fill('latest')
    expect(await page.evaluate(([key, field]) => JSON.parse(localStorage.getItem(key)!)[field], [key, field])).toBe('latest')
    await page.evaluate(() => {
      window.dispatchEvent(new Event('read-draft'))
      window.dispatchEvent(new Event('finish-save'))
    })
    await expect.poll(() => page.evaluate(field => JSON.parse(sessionStorage.getItem('last-save') || '{}')[field], field)).toBe('latest')
    expect(await page.evaluate(() => sessionStorage.getItem('parallel-write'))).toBeNull()
    await expect(editor).toHaveValue('latest')
    await page.reload()
    await expect(editor).toHaveValue('latest')
  })
}

test('a failed draft read never stores calculator defaults over an existing workspace', async ({ page }) => {
  await page.route('**/src/platform/api/localDataApi.ts', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      localDataApi.getToolDraft = async () => { throw new Error('unavailable') };
      localDataApi.saveToolDraft = async (_, raw) => {
        if (!sessionStorage.getItem('first-save')) sessionStorage.setItem('first-save', raw);
        sessionStorage.setItem('last-save', raw);
      };
    ` })
  })
  await page.goto('/?surface=calculator')
  const editor = page.locator('#calculator-expression')
  await expect(editor).toHaveValue('2 * (3 + 4)')
  await editor.fill('123 + 4')
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('first-save') || '{}').expression)).toBe('123 + 4')
})

async function mockImportNotifications(page: Page) {
  await page.route('**/src/platform/api/useProductImportRevision.ts*', async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace('window.__TAURI_INTERNALS__', 'true')
      .replace(/\blisten\(/, 'listenForPreviewImport(')
    await route.fulfill({ response, body: `${body}
      async function listenForPreviewImport(event, handler) {
        const listener = () => handler({ payload: 'product-import' });
        window.addEventListener(event, listener);
        return () => window.removeEventListener(event, listener);
      }
    ` })
  })
}

for (const kind of ['regex', 'calculator'] as const) {
  test(`an open ${kind} picks up imported drafts without persisting examples or overwriting edits`, async ({ page }) => {
    await mockImportNotifications(page)
    await page.route('**/src/platform/api/localDataApi.ts*', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        localDataApi.getToolDraft = async () => {
          document.body.dataset.draftRead = 'true';
          return sessionStorage.getItem('imported');
        };
        localDataApi.saveToolDraft = async (_, raw) => { sessionStorage.setItem('saved', raw) };
      ` })
    })
    await page.goto('/?surface=' + kind)
    const editor = page.locator(kind === 'regex' ? '#regex-pattern' : '#calculator-expression')
    await expect(page.locator('body')).toHaveAttribute('data-draft-read', 'true')
    expect(await page.evaluate(kind => [
      localStorage.getItem('mootool.' + kind + '.draft'), sessionStorage.getItem('saved')
    ], kind)).toEqual([null, null])
    const notify = (value: string) => page.evaluate(value => {
      sessionStorage.setItem('imported', JSON.stringify({ expression: value, pattern: value }))
      window.dispatchEvent(new Event('mootool://local-data-changed'))
    }, value)
    await notify('42')
    await expect(editor).toHaveValue('42')
    await editor.fill('333')
    await notify('123')
    await expect(editor).toHaveValue('333')
    await page.reload()
    await expect(editor).toHaveValue('333')
  })
}

test('an import refreshes open Hosts, Word Book and translation history while keeping searches and edits', async ({ page }) => {
  await mockImportNotifications(page)
  await page.goto('/?surface=host')
  const editor = page.getByRole('textbox', { name: 'Host profile', exact: true })
  const search = page.getByRole('textbox', { name: 'Search profiles' })
  await editor.fill('# Keep my draft')
  await search.fill('Alpha')
  await expect(page.locator('.host-profile-list p')).toBeVisible()
  await page.evaluate(() => {
    localStorage.setItem('mootool-next-tauri:host-profiles:v2', JSON.stringify(['Alpha', 'Beta'].map((name, id) => ({
      id: id + 1, name, content: '# Saved ' + name, createTime: '2025-06-15 16:30:00', modifiedTime: '2025-06-15 16:30:00'
    }))))
    window.dispatchEvent(new Event('mootool://local-data-changed'))
  })
  await expect(page.locator('.host-profile-list button')).toHaveCount(1)
  await expect(search).toHaveValue('Alpha')
  await expect(editor).toHaveText('# Keep my draft')

  await page.goto('/?surface=translation')
  await page.getByRole('tab', { name: 'Word Book', exact: true }).click()
  const words = page.locator('.translation-record-layout')
  const update = (key: string, count: number) => page.evaluate(({ key, count }) => {
    const createTime = '2025-06-15 16:30:00'
    localStorage.setItem('mootool-next-tauri:translation-' + key + ':v2', JSON.stringify(
      Array.from({ length: count }, (_, i) => ({
        id: i + 1, sourceText: 'Phrase ' + i, targetText: 'Result ' + i, sourceLang: 'en', targetLang: 'de',
        translatorType: 'bing', createTime, modifiedTime: createTime, remark: ''
      }))))
    window.dispatchEvent(new Event('mootool://local-data-changed'))
  }, { key, count })
  await expect(words.locator('[aria-busy="false"]').first()).toBeVisible()
  await update('words', 1)
  const note = words.getByRole('textbox', { name: 'Note (optional)' })
  await note.fill('Unfinished note')
  await update('words', 2)
  await expect(words.locator('.translation-record')).toHaveCount(2)
  await expect(note).toHaveValue('Unfinished note')
  await page.getByRole('tab', { name: 'History', exact: true }).click()
  await expect(page.locator('.translation-history-list')).toHaveAttribute('aria-busy', 'false')
  await update('history', 2)
  await expect(page.locator('.translation-history article')).toHaveCount(2)
})

test('Imported tool drafts recover partial workspaces and respect existing local edits', async ({ page }) => {
  await page.route('**/src/platform/api/localDataApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      localDataApi.getToolDraft = async kind => JSON.stringify(kind === 'regex'
        ? { source: 'moo44 and moo88', engine: 'javascript' }
        : { expression: '6 * 7', log: ['Previous Java result'] })
    ` })
  })
  await page.goto('/?surface=regex')
  await expect(page.locator('#regex-pattern')).toHaveValue('(moo)(\\d+)')
  await expect(page.getByRole('textbox', { name: 'Regex test text' })).toHaveText('moo44 and moo88')
  await expect(page.locator('.regex-match-list button')).toHaveCount(2)
  await page.evaluate(() => localStorage.setItem('mootool.calculator.draft', '{broken'))
  await page.goto('/?surface=calculator')
  const expression = page.locator('#calculator-expression')
  await expect(expression).toHaveValue('6 * 7')
  await expect(page.locator('.calculator-log-entries')).toHaveText('Previous Java result')
  await expression.fill('8 + 9')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.calculator.draft')!).expression)).toBe('8 + 9')
  await page.reload()
  await expect(expression).toHaveValue('8 + 9')
  await expect(page.locator('.calculator-log-entries')).toHaveText('Previous Java result')
})

test('Tool history follows the interface style and keeps compact dialog controls visible', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 490 })
  await page.goto('/?surface=calculator')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await expect(history.locator('.tool-dialog__body')).toHaveCSS('padding', '9px 20px 20px')
  for (const [style, radius, blur] of [
    ['hero', '16px', '4px'], ['smartisan', '10px', '2px'], ['miui-v5', '5px', '2px'],
    ['claude', '14px', '3px'], ['quiet', '13px', '7px'], ['modern', '13px', '7px']
  ]) {
    await page.evaluate(value => { document.documentElement.dataset.interfaceStyle = value }, style)
    await expect(history).toHaveCSS('border-radius', radius)
    await expect.poll(() => history.evaluate(element => getComputedStyle(element, '::backdrop').backdropFilter)).toBe(`blur(${blur})`)
    await expect(history.getByRole('button', { name: 'Close', exact: true })).toBeInViewport({ ratio: 1 })
    await expect(history.getByRole('textbox')).toBeFocused()
  }
})

test('Tool history keeps the latest search and applies, copies, deletes and clears records', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => {
    const entries = [
      { id: 1, funcType: 'calculator', summary: 'Alpha calculation', inputText: '1 + 2', outputText: '3' },
      { id: 2, funcType: 'calculator', summary: 'Beta calculation', inputText: '8 * 7', outputText: '56' },
      { id: 3, funcType: 'calculator', summary: 'Gamma calculation', inputText: '5 + 6', outputText: '11' },
      { id: 4, funcType: 'encode', summary: 'Unrelated record', inputText: 'abc', outputText: 'YWJj' }
    ]
    localStorage.setItem('mootool.func-history.v1', JSON.stringify(entries.map((entry) => ({
      ...entry, createTime: '2025-06-15 16:30:00', extraData: null
    }))))
  })
  await page.route('**/src/platform/api/localDataApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const list = localDataApi.listFuncHistory;
      localDataApi.listFuncHistory = async (type, keyword) => {
        const rows = await list(type, keyword);
        if (keyword === 'Alpha') {
          document.documentElement.dataset.historySearchPending = 'true';
          await new Promise(resolve => window.addEventListener('resume-history-search', resolve, { once: true }));
        }
        return rows;
      };
    ` })
  })

  await page.goto('/?surface=calculator')
  const opener = page.getByRole('button', { name: 'History', exact: true })
  await opener.click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  const search = history.getByRole('textbox', { name: 'Search history…' })
  await expect(search).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(history.getByRole('button', { name: 'Close History', exact: true })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(history.getByRole('button', { name: 'Close', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(history.getByRole('button', { name: 'Close History', exact: true })).toBeFocused()
  await expect(history.locator('article')).toHaveCount(3)
  await search.fill('Alpha')
  await expect(page.locator('html')).toHaveAttribute('data-history-search-pending', 'true')
  await search.fill('Beta')
  await expect(history.locator('article')).toHaveCount(1)
  await expect(history.getByText('Beta calculation')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('resume-history-search')))
  await expect(history.getByText('Alpha calculation')).toHaveCount(0)
  await history.getByRole('button', { name: 'Copy input' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('8 * 7')
  await history.getByRole('button', { name: 'Copy output' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('56')
  await expect(history.getByRole('status')).toHaveText('Copied to clipboard')
  await history.getByRole('button', { name: /Beta calculation/ }).click()
  await expect(history).toHaveCount(0)
  await expect(page.locator('#calculator-expression')).toHaveValue('8 * 7')
  await expect(opener).toBeFocused()

  await opener.click()
  await expect(search).toHaveValue('Beta')
  await expect(history.locator('article')).toHaveCount(1)
  await expect(history.getByText('Beta calculation')).toBeVisible()
  await search.clear()
  await expect(history.locator('article')).toHaveCount(3)
  const gamma = history.locator('article').filter({ hasText: 'Gamma calculation' })
  await gamma.getByRole('button', { name: 'Delete record' }).click()
  await expect(history.locator('article')).toHaveCount(2)
  await expect(gamma).toHaveCount(0)

  await search.fill('Beta')
  await expect(history.locator('article')).toHaveCount(1)
  const clear = history.getByRole('button', { name: 'Clear all', exact: true })
  await clear.click()
  const confirm = page.getByRole('dialog', { name: 'Confirm action', exact: true })
  await expect(confirm.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  await expect(clear).toBeFocused()
  await expect(history.getByText('Beta calculation')).toBeVisible()
  await clear.click()
  await confirm.getByRole('button', { name: 'Clear all', exact: true }).click()
  await expect(history.getByText('No history yet')).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1')!).map((row: { funcType: string }) => row.funcType))).toEqual(['encode'])
  await page.keyboard.press('Escape')
  await expect(history).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('Expression favorites preserve batch order and scope edits to the current folder', async ({ page }) => {
  await page.addInitScript(() => {
    const createTime = '2025-06-15 16:30:00'
    const folders = [
      { id: 1, kind: 'regex', title: 'Expressions', createTime },
      { id: 2, kind: 'regex', title: 'Archive', createTime },
      { id: 3, kind: 'cron', title: 'Schedules', createTime }
    ]
    const favorites = [
      ...['Alpha', 'Beta', 'Gamma', 'Delta'].map((name, sortOrder) => ({
        id: sortOrder + 1, kind: 'regex', folderId: 1, name, value: name.toLowerCase(), sortOrder
      })),
      { id: 5, kind: 'cron', folderId: 3, name: 'Daily', value: '0 0 9 * * ?', sortOrder: 0 }
    ].map((entry) => ({ ...entry, description: 'Fixture note', createTime }))
    localStorage.setItem('mootool.named-favorites.v1', JSON.stringify({ folders, favorites }))
  })
  await page.goto('/?surface=regex')
  const pattern = page.locator('#regex-pattern')
  await pattern.fill('^current$')
  const opener = page.getByRole('button', { name: 'Favorites', exact: true })
  await opener.click()
  const favorites = page.getByRole('dialog', { name: 'Favorites', exact: true })
  const lookUp = (name: string) => favorites.getByRole('checkbox', { name, exact: true })
  const batch = (name: string) => favorites.getByRole('button', { name, exact: true }).first()
  const names = favorites.locator('article strong')
  const all = lookUp('Select all')
  await expect(names).toHaveText(['Alpha', 'Beta', 'Gamma', 'Delta'])
  const filter = favorites.getByRole('searchbox')
  await all.check()
  await filter.fill('BET')
  await expect(names).toHaveText(['Beta'])
  await expect(all).not.toBeChecked()
  await all.check()
  await expect(batch('Move up')).toBeDisabled()
  await expect(batch('Move down')).toBeDisabled()
  await batch('Delete').click()
  await expect(page.getByRole('dialog', { name: 'Confirm action' })).toContainText('Beta')
  await page.keyboard.press('Escape')
  await filter.fill('fixture NOTE')
  await expect(names).toHaveCount(4)
  await filter.fill('unknown')
  await expect(names).toHaveCount(0)
  await filter.clear()
  await all.check()
  await expect(favorites.getByText('4 / 4')).toBeVisible()
  await all.uncheck()
  await lookUp('Beta').check()
  await lookUp('Gamma').check()
  await expect(all).toHaveJSProperty('indeterminate', true)
  await batch('Move up').click()
  await expect(names).toHaveText(['Beta', 'Gamma', 'Alpha', 'Delta'])
  await expect(batch('Move up')).toBeDisabled()
  await expect(lookUp('Gamma')).toBeChecked()
  await batch('Move down').click()
  await expect(names).toHaveText(['Alpha', 'Beta', 'Gamma', 'Delta'])
  await expect(lookUp('Beta')).toBeChecked()

  const confirm = page.getByRole('dialog', { name: 'Confirm action', exact: true })
  await batch('Delete').click()
  await expect(confirm.getByText('Delete (2)', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  await expect(batch('Delete')).toBeFocused()
  await expect(lookUp('Beta')).toBeChecked()
  await batch('Delete').click()
  await confirm.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(names).toHaveText(['Alpha', 'Delta'])

  await favorites.locator('article').filter({ has: page.getByRole('checkbox', { name: 'Alpha', exact: true }) }).getByRole('button', { name: 'Edit', exact: true }).click()
  const name = favorites.getByRole('textbox', { name: 'Name', exact: true })
  await expect(name).toHaveValue('Alpha')
  const folder = favorites.getByRole('combobox', { name: 'Folder' })
  await folder.selectOption({ label: 'Archive' })
  await expect(name).toHaveValue('')
  const expression = favorites.getByRole('textbox', { name: 'Regular expression' })
  await expect(expression).toHaveValue('^current$')
  await expect(favorites.getByRole('textbox', { name: 'Notes' })).toHaveValue('')
  await name.fill('Archived')
  await expression.fill('^archived$')
  await name.press('Enter')
  await expect(names).toHaveText(['Archived'])
  await folder.selectOption({ label: 'Expressions' })
  await expect(names).toHaveText(['Alpha', 'Delta'])
  await folder.selectOption({ label: 'Archive' })
  await favorites.getByRole('button', { name: /^Archived/ }).click()
  await expect(favorites).toHaveCount(0)
  await expect(pattern).toHaveValue('^archived$')
  await expect(opener).toBeFocused()
  await opener.click()
  await expect(folder.locator('option:checked')).toHaveText('Archive')
  await expect(folder).toBeFocused()
  await expect(names).toHaveText(['Archived'])

  await page.goto('/?surface=cron')
  await opener.click()
  await expect(names).toHaveText(['Daily'])
  await favorites.getByRole('button', { name: 'New folder', exact: true }).click()
  const prompt = page.getByRole('dialog', { name: 'Enter a folder name', exact: true })
  const folderName = prompt.getByRole('textbox', { name: 'Folder name' })
  await expect(folderName).toBeFocused()
  await folderName.fill('Work')
  await folderName.press('Enter')
  await expect(folder.locator('option:checked')).toHaveText('Work')
  await favorites.getByRole('button', { name: 'Rename folder', exact: true }).click()
  await expect(folderName).toHaveValue('Work')
  await folderName.fill('Workdays')
  await folderName.press('Enter')
  await expect(folder.locator('option:checked')).toHaveText('Workdays')
  await favorites.getByRole('button', { name: 'Delete folder', exact: true }).click()
  await expect(confirm).toContainText('Delete “Workdays” and all favorites in it?')
  await confirm.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(folder.locator('option:checked')).toHaveText('Schedules')
  await favorites.getByRole('button', { name: /^Daily/ }).click()
  await expect(page.locator('#cron-expression')).toHaveValue('0 0 9 * * ?')
})

test('Color board uses Electron formats, palette selection and direct operations', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?surface=color')
  const current = page.locator('.color-preview strong')
  const comparison = page.locator('.color-compare-row code')
  const code = page.getByRole('textbox', { name: 'Color code' })
  const format = page.getByRole('combobox', { name: 'Format' })
  await expect(current).toHaveText('#DE8F7D')
  await expect(comparison).toHaveText('#4F83CC')
  await expect(format.locator('option')).toHaveText(['HTML', 'html', 'RGB'])
  await format.selectOption('HEX_LOWER')
  await expect(code).toHaveValue('#de8f7d')
  await format.selectOption('RGB')
  await expect(code).toHaveValue('222, 143, 125')
  await code.fill('rgb(51, 102, 153)')
  await expect(current).toHaveText('#DE8F7D')
  await code.press('Enter')
  await expect(current).toHaveText('#336699')
  await expect(code).toHaveValue('51, 102, 153')
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('51, 102, 153')

  const theme = page.getByRole('combobox', { name: 'Theme', exact: true })
  await theme.selectOption('theme1')
  await expect(page.locator('.theme-shade-grid > div')).toHaveCount(10)
  await expect(page.locator('.theme-shade-grid button')).toHaveCount(50)
  await page.locator('.standard-colors').getByRole('button', { name: '#FF0000', exact: true }).click({ modifiers: ['Shift'] })
  await expect(current).toHaveText('#336699')
  await expect(comparison).toHaveText('#FF0000')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(current).toHaveText('#FF6699')
  await page.getByRole('button', { name: 'Swap', exact: true }).click()
  await expect(current).toHaveText('#FF0000')
  await expect(comparison).toHaveText('#FF6699')
  await code.fill('invalid')
  await code.press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(current).toHaveText('#FF0000')

  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1') ?? '[]'))
  await expect.poll(stored).toMatchObject([
    { funcType: 'colorBoard', outputText: '#FF0000 / #FF6699', extraData: 'swap' },
    { funcType: 'colorBoard', outputText: '#FF6699', extraData: 'add' },
    { funcType: 'colorBoard', inputText: '#DE8F7D', outputText: '#336699' }
  ])
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await page.getByRole('dialog', { name: 'History', exact: true }).getByRole('button', { name: /^Enter color/ }).click()
  await expect(current).toHaveText('#336699')
  await expect(code).toHaveValue('51, 102, 153')
})

test('Screen picker copies the pixel under the pointer and supports right-click cancellation', async ({ page }) => {
  await page.route('**/src/platform/api/nativeDesktopApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      nativeDesktopApi.getScreenPickerFrame = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 2;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        context.fillStyle = '#123456';
        context.fillRect(0, 0, 1, 1);
        context.fillStyle = '#ABCDEF';
        context.fillRect(1, 0, 1, 1);
        return { width: 2, height: 1, dataUrl: canvas.toDataURL() };
      };
      nativeDesktopApi.screenPickerReady = async () => {};
      nativeDesktopApi.finishScreenPicker = async color => sessionStorage.setItem('screen-pick-fixture', JSON.stringify(color));
    ` })
  })
  await page.setViewportSize({ width: 800, height: 500 })
  const result = () => page.evaluate(() => sessionStorage.getItem('screen-pick-fixture'))
  await page.goto('/?surface=color-picker')
  await expect(page.locator('.screen-color-picker > img')).toBeVisible()
  await page.locator('.screen-color-picker').dispatchEvent('click', { button: 1, clientX: 10, clientY: 10 })
  expect(await result()).toBeNull()
  await page.mouse.move(600, 250)
  await expect(page.locator('.screen-color-picker__preview')).toContainText('#ABCDEF')
  await expect(page.locator('.screen-color-picker__preview')).toContainText('RGB 171, 205, 239')
  await page.mouse.click(600, 250)
  await expect.poll(result).toBe('"#ABCDEF"')
  await page.reload()
  await expect(page.locator('.screen-color-picker > img')).toBeVisible()
  await page.mouse.click(200, 250, { button: 'right' })
  await expect.poll(result).toBe('null')
})

test('Screen capture moves and resizes the selected area in source pixels', async ({ page }) => {
  await page.route('**/src/platform/api/nativeDesktopApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      nativeDesktopApi.getScreenPickerFrame = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 1600;
        canvas.height = 1000;
        return { width: canvas.width, height: canvas.height, dataUrl: canvas.toDataURL() };
      };
      nativeDesktopApi.screenPickerReady = async () => {};
      nativeDesktopApi.confirmScreenRegion = async rect => sessionStorage.setItem('screen-capture-fixture', JSON.stringify(rect));
      nativeDesktopApi.finishScreenPicker = async () => sessionStorage.setItem('screen-capture-fixture', 'cancelled');
    ` })
  })
  await page.setViewportSize({ width: 800, height: 500 })
  const drag = async (x: number, y: number, nextX: number, nextY: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(nextX, nextY)
    await page.mouse.up()
  }
  const outcome = () => page.evaluate(() => sessionStorage.getItem('screen-capture-fixture'))
  await page.goto('/?surface=screen-capture')
  await expect(page.locator('.screen-capture-overlay__image')).toBeVisible()
  await drag(100, 110, 290, 230)
  await expect(page.locator('.screen-capture-overlay__size')).toHaveText('380 × 240')
  await drag(160, 155, 190, 175)
  const corner = await page.locator('.screen-capture-overlay__handle--se').boundingBox()
  expect(corner).toBeTruthy()
  await drag(corner!.x + corner!.width / 2, corner!.y + corner!.height / 2,
    corner!.x + corner!.width / 2 + 20, corner!.y + corner!.height / 2 + 10)
  await page.keyboard.press('Enter')
  await expect.poll(outcome).toBe('{"x":260,"y":260,"width":420,"height":260}')
  await page.reload()
  await expect(page.locator('.screen-capture-overlay__image')).toBeVisible()
  await page.mouse.click(50, 50, { button: 'right' })
  await expect.poll(outcome).toBe('cancelled')
})

test('Color favorites keep card order, edit colors and remember the selected folder', async ({ page }) => {
  await page.addInitScript(() => {
    const createTime = '2025-06-15 16:30:00'
    const folders = [
      { id: 1, kind: 'color', title: 'Palette', createTime },
      { id: 2, kind: 'color', title: 'Archive', createTime }
    ]
    const favorites = [
      { name: 'Alpha', value: '#AABBCC' },
      { name: 'Beta', value: '#336699' },
      { name: 'Gamma', value: '#FF8833' },
      { name: 'Delta', value: '#667788' }
    ].map((record, sortOrder) => ({
      ...record, id: sortOrder + 1, kind: 'color', folderId: 1, description: 'Fixture note', createTime, sortOrder
    }))
    localStorage.setItem('mootool.named-favorites.v1', JSON.stringify({ folders, favorites }))
  })
  await page.goto('/?surface=color')
  const opener = page.getByRole('button', { name: 'Favorites', exact: true })
  await opener.click()
  const manager = page.getByRole('dialog', { name: 'Favorites', exact: true })
  const folder = manager.getByRole('combobox', { name: 'Folder', exact: true })
  const captions = manager.locator('article strong')
  const card = (name: string) => manager.getByRole('button', { name: new RegExp(`^${name} #`) })
  const menu = manager.getByRole('menu')
  await expect(folder).toBeFocused()
  const filter = manager.getByRole('searchbox')
  await filter.fill('3366')
  await expect(captions).toHaveText(['Beta'])
  await card('Beta').click({ button: 'right' })
  await expect(menu.getByRole('menuitem', { name: 'Move up' })).toBeDisabled()
  await expect(menu.getByRole('menuitem', { name: 'Move down' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await filter.clear()
  await expect(captions).toHaveText(['Alpha', 'Beta', 'Gamma', 'Delta'])

  await manager.getByRole('button', { name: 'Select', exact: true }).click()
  await card('Gamma').click()
  await card('Beta').click()
  await card('Beta').click({ button: 'right' })
  await expect(menu.getByRole('menuitem', { name: 'Edit color' })).toBeDisabled()
  await expect(menu.getByRole('menuitem', { name: 'Move up' })).toBeFocused()
  await menu.getByRole('menuitem', { name: 'Move up' }).click()
  await expect(captions).toHaveText(['Beta', 'Gamma', 'Alpha', 'Delta'])
  await expect(card('Beta')).toHaveAttribute('aria-pressed', 'true')
  await expect(manager.getByRole('button', { name: 'Move up', exact: true })).toBeDisabled()
  await manager.getByRole('button', { name: 'Move down', exact: true }).click()
  await expect(captions).toHaveText(['Alpha', 'Beta', 'Gamma', 'Delta'])
  await card('Delta').click({ modifiers: ['Shift'] })
  await expect(manager.getByText('3 / 4')).toBeVisible()
  await manager.getByRole('button', { name: 'Select all', exact: true }).click()
  await expect(manager.getByText('4 / 4')).toBeVisible()
  await expect(manager.getByRole('button', { name: 'Move down', exact: true })).toBeDisabled()
  const remove = manager.getByRole('button', { name: 'Delete', exact: true })
  await remove.click()
  const confirm = page.getByRole('dialog', { name: 'Confirm action', exact: true })
  await expect(confirm).toContainText('Delete (4)')
  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  await expect(remove).toBeFocused()
  await expect(captions).toHaveCount(4)
  await manager.getByRole('button', { name: 'Done', exact: true }).click()

  const more = manager.getByRole('button', { name: 'Edit color · Beta', exact: true })
  await more.focus()
  await more.click()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await more.click()
  await menu.getByRole('menuitem', { name: 'Edit color' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit color', exact: true })
  const rgb = editor.getByRole('textbox', { name: 'HEX / RGB', exact: true })
  await rgb.fill('invalid')
  await rgb.press('Enter')
  await expect(editor.getByRole('alert')).toBeVisible()
  await rgb.fill('rgb(1, 2, 3)')
  await editor.getByRole('textbox', { name: 'Notes' }).fill('Updated note')
  await rgb.press('Enter')
  await expect(card('Beta')).toHaveAccessibleName('Beta #010203')
  await expect(manager.locator('article').nth(1).locator('.color-collection-swatch')).toHaveCSS('background-color', 'rgb(1, 2, 3)')

  const multiSelectKey = process.platform === 'darwin' ? 'Meta' : 'Control'
  await card('Gamma').click({ modifiers: [multiSelectKey] })
  await card('Delta').click({ modifiers: [multiSelectKey] })
  await remove.click()
  await expect(confirm).toContainText('Delete (2)')
  await confirm.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(captions).toHaveText(['Alpha', 'Beta'])
  await expect(manager.getByText('0 / 2')).toBeVisible()
  await manager.getByRole('button', { name: 'Done', exact: true }).click()
  await card('Beta').click()
  await expect(manager).toHaveCount(0)
  await expect(opener).toBeFocused()
  await expect(page.getByRole('textbox', { name: 'Color code', exact: true })).toHaveValue('#010203')

  await page.getByRole('button', { name: 'Favorite', exact: true }).click()
  const save = page.getByRole('dialog', { name: 'Save Color', exact: true })
  await expect(save.getByRole('textbox', { name: 'HEX / RGB', exact: true })).toHaveCount(0)
  const name = save.getByRole('textbox', { name: 'Name', exact: true })
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('Color-#010203')
  await save.getByRole('button', { name: 'New folder', exact: true }).click()
  const prompt = page.getByRole('dialog', { name: 'New folder', exact: true })
  await prompt.getByRole('textbox', { name: 'Folder name' }).fill('Work')
  await prompt.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(save.locator('option:checked')).toHaveText('Work')
  await name.fill('Ink')
  await name.press('Enter')
  await expect(save).toHaveCount(0)
  await expect(page.getByText('Favorite saved', { exact: true })).toBeVisible()
  await opener.click()
  await folder.selectOption({ label: 'Work' })
  await expect(captions).toHaveText(['Ink'])
  await page.keyboard.press('Escape')
  await opener.click()
  await expect(folder.locator('option:checked')).toHaveText('Work')
  await manager.getByRole('button', { name: 'Folder actions', exact: true }).click()
  await menu.getByRole('menuitem', { name: 'Rename folder' }).click()
  const folderName = page.getByRole('textbox', { name: 'Folder name' })
  await expect(folderName).toHaveValue('Work')
  await folderName.fill('Workdays')
  await folderName.press('Enter')
  await expect(folder.locator('option:checked')).toHaveText('Workdays')
  await manager.getByRole('button', { name: 'Folder actions', exact: true }).click()
  await menu.getByRole('menuitem', { name: 'Delete folder' }).click()
  await expect(confirm).toContainText('Delete “Workdays” and all colors in it?')
  await confirm.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(folder.locator('option:checked')).toHaveText('Palette')

  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('mootool.named-favorites.v1')!))
  expect(stored.favorites).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 2, kind: 'color', folderId: 1, name: 'Beta', value: '#010203', description: 'Updated note' })
  ]))
  expect(stored.favorites.some((record: { name: string }) => record.name === 'Ink')).toBe(false)

  await page.keyboard.press('Escape')
  const hex = page.getByRole('textbox', { name: 'Color code', exact: true })
  await hex.fill('#11223380')
  await hex.press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await hex.fill('#123')
  await hex.press('Enter')
  await page.getByRole('button', { name: 'Favorite', exact: true }).click()
  await expect(name).toHaveValue('Color-#112233')
})

test('Translation keeps the Electron toolbar and editor bounds at desktop and compact widths', async ({ page }) => {
  await page.setViewportSize({ width: 1192, height: 920 })
  await page.goto('/?surface=translation')
  const tabs = page.getByRole('tablist')
  await expect(tabs.getByRole('tab')).toHaveText(['Translate', 'Word Book', 'History'])
  expect(await tabs.boundingBox()).toMatchObject({ x: 0, y: 0, width: 1192, height: 45 })
  expect(await tabs.getByRole('tab').first().boundingBox()).toMatchObject({ x: 10 })
  const source = page.locator('.translation-source-editor')
  const result = page.locator('.translation-result')
  await expect(source.locator('.cm-gutters')).toHaveCSS('width', '43px')
  await expect(source.locator('.cm-placeholder')).toHaveText('Enter text to translate')
  expect(await source.boundingBox()).toMatchObject({ x: 0, y: 143, width: 596, height: 777 })
  expect(await result.locator('footer').boundingBox()).toMatchObject({ x: 596, y: 886, height: 34 })

  await page.setViewportSize({ width: 760, height: 560 })
  await expect(page.getByRole('combobox', { name: 'Provider' })).toBeInViewport({ ratio: 1 })
  for (const name of ['Copy translation', 'Save to word book', 'Clear']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 })
  }
  expect(await result.boundingBox()).toMatchObject({ x: 380, y: 143, width: 380 })
  await tabs.getByRole('tab', { name: 'Word Book' }).click()
  await expect(page.locator('.translation-record-layout > aside')).toBeInViewport()
  await expect(page.locator('.translation-word-detail')).toBeInViewport()
  await tabs.getByRole('tab', { name: 'Translate' }).click()
  await page.setViewportSize({ width: 520, height: 620 })
  await expect(source).toBeInViewport({ ratio: 1 })
  await expect(result).toBeInViewport({ ratio: 1 })
  expect(await result.boundingBox()).toMatchObject({ x: 0, width: 520 })
})

test('Translation normalizes legacy settings and restored languages without sending saved text', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: 'en-US' },
      network: { translationTimeoutMs: 120000 },
      tools: { translationProvider: 'bing', translationSourceLang: 'English', translationTargetLang: '英语' }
    }))
  })
  await page.route('**/src/platform/api/translationApi.ts', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      translationApi.translate = async request => {
        document.documentElement.dataset.request = [request.sourceLang, request.targetLang, request.timeoutMs].join('/');
        return { text: 'Translated', provider: request.preferredProvider, fallbackUsed: false };
      };
    ` })
  })
  await page.goto('/?surface=translation')
  const source = page.getByRole('combobox', { name: 'Source language' })
  const target = page.getByRole('combobox', { name: 'Target language' })
  await expect(source).toHaveValue('auto')
  await expect(target).toHaveValue('en')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mootool-operation-restore', {
    detail: {
      toolId: 'translation', inputText: '復元', outputText: '還原',
      metadataJson: JSON.stringify({ sourceLang: '日本語', targetLang: 'zh-TW', provider: 'bing' })
    }
  })))
  await expect(source).toHaveValue('jp')
  await expect(target).toHaveValue('cht')
  await page.clock.runFor(650)
  await expect(page.locator('html')).not.toHaveAttribute('data-request')
  await expect(page.locator('.translation-result .cm-content')).toHaveText('還原')
  await page.locator('.translation-source-editor .cm-content').fill('入力')
  await page.clock.runFor(650)
  await expect(page.locator('html')).toHaveAttribute('data-request', 'jp/cht/120000')
})

test('Translation cancels pending DeepL key checks and follows language preferences from another window', async ({ page }) => {
  await page.clock.install()
  await page.route('**/src/platform/api/credentialApi.ts', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      credentialApi.getDeepLStatus = () => new Promise(resolve => {
        window.addEventListener('test-key-ready', () => resolve({ stored: true }), { once: true });
      });
    ` })
  })
  await page.route('**/src/platform/api/translationApi.ts', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      translationApi.translate = async request => {
        document.documentElement.dataset.request = [request.preferredProvider, request.text, request.targetLang].join('/');
        return { text: 'HTTP response', provider: request.preferredProvider, fallbackUsed: false };
      };
    ` })
  })
  await page.goto('/?surface=translation')
  const provider = page.getByRole('combobox', { name: 'Provider' })
  const source = page.locator('.translation-source-editor .cm-content')
  const result = page.locator('.translation-result .cm-content')
  await provider.selectOption('deepl')
  await source.fill('getHTTPResponse')
  await page.getByRole('button', { name: 'Split identifier' }).click()
  await expect(source).toHaveText('get HTTP Response')
  await page.clock.runFor(650)
  await expect(result).toBeEmpty()
  await page.getByRole('button', { name: 'Translate', exact: true }).click()
  await expect(result).toHaveText('Translating…')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await page.evaluate(() => window.dispatchEvent(new Event('test-key-ready')))
  await expect(page.locator('html')).not.toHaveAttribute('data-request')
  await expect(result).toHaveText('')

  await source.fill('test')
  await page.evaluate(() => {
    const key = 'mootool-next-tauri:settings'
    const settings = JSON.parse(localStorage.getItem(key)!)
    settings.revision++
    Object.assign(settings.tools, { translationProvider: 'bing', translationSourceLang: 'auto', translationTargetLang: 'jp' })
    const newValue = JSON.stringify(settings)
    localStorage.setItem(key, newValue)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }))
  })
  await expect(provider).toHaveValue('bing')
  await expect(page.getByRole('combobox', { name: 'Target language' })).toHaveValue('jp')
  await page.getByRole('button', { name: 'Swap languages and text' }).click()
  await expect(page.getByRole('combobox', { name: 'Source language' })).toHaveValue('jp')
  await expect(page.getByRole('combobox', { name: 'Target language' })).toHaveValue('en')
  await source.fill('応答')
  await page.clock.runFor(650)
  await expect(page.locator('html')).toHaveAttribute('data-request', 'bing/応答/en')
  await expect(result).toHaveText('HTTP response')
  await expect(page.locator('.translation-name-preview')).toHaveText('httpResponse')

  await source.fill('同期')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mootool-operation-restore', {
    detail: {
      toolId: 'translation', inputText: '同期', outputText: 'Saved translation',
      metadataJson: JSON.stringify({ sourceLang: 'jp', targetLang: 'en', provider: 'bing' })
    }
  })))
  await page.clock.runFor(650)
  await expect(page.locator('html')).toHaveAttribute('data-request', 'bing/応答/en')
  await expect(result).toHaveText('Saved translation')
})

test('Translation records keep the latest search, preserve edits and restore the saved language pair', async ({ page }) => {
  await page.clock.install({ time: new Date('2025-06-15T08:30:00Z') })
  await page.addInitScript(() => {
    if (sessionStorage.getItem('translation-record-fixture')) return
    sessionStorage.setItem('translation-record-fixture', 'true')
    const createTime = '2025-06-15 16:30:00'
    const rows = [
      { id: 1, sourceText: 'Alpha phrase', targetText: 'Alpha result', sourceLang: 'en', targetLang: 'de' },
      { id: 2, sourceText: 'Beta phrase', targetText: 'Beta result', sourceLang: 'en', targetLang: 'fra' },
      { id: 3, sourceText: 'Gamma phrase', targetText: 'Gamma result', sourceLang: 'ja', targetLang: '英语' }
    ]
    localStorage.setItem('mootool-next-tauri:translation-words:v2', JSON.stringify(rows.map((row) => ({
      ...row, createTime, modifiedTime: createTime, remark: 'Original note'
    }))))
    localStorage.setItem('mootool-next-tauri:translation-history:v2', JSON.stringify(rows.map((row) => ({
      ...row, createTime, translatorType: 'bing'
    }))))
  })
  await page.route('**/src/platform/api/localDataApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      for (const [kind, key] of [['words', 'listTranslationWords'], ['history', 'listTranslationHistory']]) {
        const read = localDataApi[key];
        localDataApi[key] = async query => {
          const rows = await read(query);
          if (query === 'Alpha') {
            document.documentElement.setAttribute('data-search-' + kind, 'pending');
            await new Promise(resolve => window.addEventListener('resume-search-' + kind, resolve, { once: true }));
            document.documentElement.setAttribute('data-search-' + kind, 'finished');
          }
          return rows;
        };
      }
    ` })
  })
  await page.route('**/src/platform/api/translationApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      translationApi.translate = async request => {
        document.documentElement.setAttribute('data-translation-request', request.text);
        return { text: 'New translation', provider: 'bing', fallbackUsed: false };
      };
    ` })
  })
  await page.goto('/?surface=translation')
  await page.getByRole('tab', { name: 'Word Book', exact: true }).click()
  const wordTab = page.locator('.translation-record-layout')
  const wordSearch = wordTab.getByRole('textbox', { name: 'Search words, translations, or notes' })
  await expect(wordTab.locator('.translation-record')).toHaveCount(3)
  await wordSearch.fill('Alpha')
  await expect(page.locator('html')).toHaveAttribute('data-search-words', 'pending')
  await wordSearch.fill('Beta')
  await expect(wordTab.locator('.translation-record')).toHaveText(['Beta phraseBeta result'])
  await page.evaluate(() => window.dispatchEvent(new Event('resume-search-words')))
  await expect(page.locator('html')).toHaveAttribute('data-search-words', 'finished')
  await expect(wordTab.locator('.translation-record')).toHaveText(['Beta phraseBeta result'])

  const note = wordTab.getByRole('textbox', { name: 'Note (optional)' })
  await note.fill('Draft note')
  await wordSearch.fill('Gamma')
  await expect(wordTab.locator('.translation-record')).toHaveText(['Gamma phraseGamma result'])
  await expect(note).toHaveValue('Draft note')
  const target = wordTab.getByRole('textbox', { name: 'Translation', exact: true })
  await wordTab.getByRole('button', { name: 'Translate again', exact: true }).click()
  await expect(target).toHaveText('New translation')
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:translation-words:v2')!))
  expect(saved).toContainEqual(expect.objectContaining({
    id: 2, sourceText: 'Beta phrase', targetText: 'New translation', targetLang: 'fra', remark: 'Draft note'
  }))
  await wordTab.getByRole('button', { name: 'Apply to translation', exact: true }).click()
  await page.clock.runFor(650)
  await expect(page.getByRole('combobox', { name: 'Target language', exact: true })).toHaveValue('fra')
  await expect(page.locator('.translation-result .cm-content')).toHaveText('New translation')

  await page.getByRole('tab', { name: 'History', exact: true }).click()
  const history = page.locator('.translation-history')
  const historySearch = history.getByRole('textbox', { name: 'Search source, translation, or language' })
  await expect(history.locator('article')).toHaveCount(3)
  const clear = history.locator(':scope > footer').getByRole('button', { name: 'Clear all', exact: true })
  await historySearch.fill('Alpha')
  await expect(page.locator('html')).toHaveAttribute('data-search-history', 'pending')
  await historySearch.fill('Gamma')
  await expect(history.locator('article')).toHaveCount(1)
  await expect(history.getByText('Gamma result', { exact: true })).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('resume-search-history')))
  await expect(page.locator('html')).toHaveAttribute('data-search-history', 'finished')
  await expect(history.getByText('Gamma result', { exact: true })).toBeVisible()
  await history.getByRole('button', { name: /Gamma phrase/ }).click()
  await page.clock.runFor(650)
  await expect(page.locator('.translation-result .cm-content')).toHaveText('Gamma result')
  await expect(page.getByRole('combobox', { name: 'Source language' })).toHaveValue('jp')
  await expect(page.getByRole('combobox', { name: 'Target language' })).toHaveValue('en')
  await expect(page.locator('html')).toHaveAttribute('data-translation-request', 'Beta phrase')

  await page.getByRole('tab', { name: 'History', exact: true }).click()
  await expect(history.locator('article')).toHaveCount(3)
  await history.locator('article').filter({ hasText: 'Gamma phrase' }).getByRole('button', { name: 'Delete record', exact: true }).click()
  await expect(history.locator('article')).toHaveCount(2)
  await historySearch.fill('Beta')
  await expect(history.locator('article')).toHaveCount(1)
  await clear.click()
  const confirmation = page.getByRole('dialog', { name: 'Confirm action', exact: true })
  await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirmation).toHaveCount(0)
  await expect(clear).toBeFocused()
  await clear.click()
  await confirmation.getByRole('button', { name: 'Clear all', exact: true }).click()
  await expect(history.getByText('No history yet', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('mootool-next-tauri:translation-history:v2'))).toBeNull()
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Source language', exact: true })).toHaveValue('jp')
  await expect(page.getByRole('combobox', { name: 'Target language', exact: true })).toHaveValue('en')
  await page.getByRole('tab', { name: 'History', exact: true }).click()
  await expect(history.getByText('No history yet', { exact: true })).toBeVisible()
})

test('QR compact panels retain generation settings and do not save failed scans', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 800 })
  await page.goto('/?surface=qrcode')
  const content = page.getByRole('textbox', { name: 'QR content' })
  const size = page.getByRole('spinbutton', { name: 'Size' })
  const generate = page.getByRole('tab', { name: 'Generate', exact: true })
  const recognize = page.getByRole('tab', { name: 'Recognize', exact: true })
  await content.fill('Keep this draft')
  await size.fill('660')
  const options = page.locator('.qrcode-options')
  expect(await options.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  const preview = await page.locator('.qrcode-preview-panel').boundingBox()
  expect(preview!.y).toBeGreaterThan((await options.boundingBox())!.y)
  await generate.press('ArrowRight')
  await expect(recognize).toBeFocused()
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL())
  await page.locator('input[type="file"]').nth(1).setInputFiles({
    name: 'blank.png', mimeType: 'image/png', buffer: Buffer.from(png.split(',')[1], 'base64')
  })
  const failed = page.getByRole('alert')
  const retry = page.getByRole('button', { name: 'Recognize QR code', exact: true })
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await retry.click()
    await expect(failed).toContainText('No QR Code was found in the image')
    await expect(page.getByRole('textbox', { name: 'Recognition result' })).toHaveText('')
    await expect(retry).toBeEnabled()
    await failed.locator('.toast__dismiss').click()
    await expect(failed).toHaveCount(0)
  }
  await recognize.press('End')
  await expect(page.locator('.qrcode-history-empty')).toHaveText('No history yet')
  await page.getByRole('tab', { name: 'History' }).press('Home')
  await expect(content).toHaveText('Keep this draft')
  await expect(size).toHaveValue('660')
  await page.getByRole('button', { name: 'Generate QR code' }).click()
  const generated = page.locator('.qrcode-preview-panel > img')
  await expect(generated).toBeVisible()
  const validPng = await generated.getAttribute('src')
  await recognize.click()
  await page.locator('input[type="file"]').nth(1).setInputFiles({
    name: 'valid.png', mimeType: 'image/png', buffer: Buffer.from(validPng!.split(',')[1], 'base64')
  })
  await expect(page.getByRole('textbox', { name: 'Recognition result' })).toHaveText('Keep this draft')
  await page.getByRole('tab', { name: 'History' }).click()
  await expect(page.locator('.qrcode-history article')).toHaveCount(2)
})

test('QR uses decoded snapshots for logos and scans and preserves them after an invalid selection', async ({ page }) => {
  await page.goto('/?surface=qrcode')
  const inputs = page.locator('input[type=file]')
  const invalid = { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') }
  const jpeg = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg'))
  const image = { name: 'logo.JPEG', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg.split(',')[1], 'base64') }
  await expect(inputs.first()).toHaveAttribute('accept', '.png,.jpg,.jpeg,.gif,.bmp,.webp')
  await inputs.first().setInputFiles(image)
  const logo = page.locator('.qrcode-logo-option button').first()
  await expect(logo).toHaveText(image.name)
  await inputs.first().setInputFiles(invalid)
  await expect(page.getByRole('alert')).toContainText('Choose a readable')
  await expect(logo).toHaveText(image.name)
  await page.locator('.toast--error .toast__dismiss').click()
  await page.getByRole('tab', { name: 'Recognize' }).click()
  await inputs.nth(1).setInputFiles(image)
  const preview = page.getByRole('img', { name: image.name })
  await expect(preview).toHaveAttribute('src', /^data:image\/png;base64,/)
  await expect(page.getByRole('alert')).toContainText('No QR Code')
  await page.locator('.toast--error .toast__dismiss').click()
  await inputs.nth(1).setInputFiles(invalid)
  await expect(page.getByRole('alert')).toContainText('Choose a readable')
  await expect(preview).toBeVisible()
  await expect(page.getByRole('button', { name: 'Recognize QR code', exact: true })).toBeEnabled()
  await page.getByRole('tab', { name: 'History' }).click()
  await expect(page.locator('.qrcode-history-empty')).toHaveText('No history yet')
})

test('QR history restores the generated settings and detaches the previous scan image', async ({ page }) => {
  await page.addInitScript(() => {
    const createTime = '2025-06-15 16:30:00'
    localStorage.setItem('mootool.func-history.v1', JSON.stringify([
      { id: 1, funcType: 'qrCode', summary: 'Legacy scan', inputText: 'legacy.png', outputText: 'previous result', extraData: '{', createTime },
      { id: 2, funcType: 'calculator', summary: 'Other tool record', inputText: '1 + 1', outputText: '2', createTime }
    ]))
  })
  await page.goto('/?surface=qrcode')
  const generateTab = page.getByRole('tab', { name: 'Generate' })
  const recognizeTab = page.getByRole('tab', { name: 'Recognize' })
  const historyTab = page.getByRole('tab', { name: 'History' })
  const content = page.getByRole('textbox', { name: 'QR content' })
  const size = page.getByRole('spinbutton', { name: 'Size' })
  const correction = page.getByRole('combobox', { name: 'Error correction' })
  const generate = page.getByRole('button', { name: 'Generate QR code', exact: true })
  await content.fill('MooTool QR round trip')
  await size.fill('256')
  await correction.selectOption('H')
  await generate.click()
  const image = page.getByRole('img', { name: 'Generated QR Code' })
  await expect(image).toBeVisible()
  await expect(page.getByText('QR Code generated', { exact: true })).toBeVisible()
  expect(await image.evaluate(async (element: HTMLImageElement) => { await element.decode(); return element.naturalWidth })).toBe(256)
  const png = (await image.getAttribute('src'))!

  const save = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  expect((await save).suggestedFilename()).toBe('mootool-qrcode.png')
  await recognizeTab.click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose QR image', exact: true }).click()
  await (await chooser).setFiles({ name: 'current.png', mimeType: 'image/png', buffer: Buffer.from(png.split(',')[1], 'base64') })
  const result = page.getByRole('textbox', { name: 'Recognition result' })
  const scan = page.getByRole('button', { name: 'Recognize QR code', exact: true })
  await expect(result).toHaveText('MooTool QR round trip')
  await expect(page.getByText('QR recognition complete', { exact: true })).toBeVisible()
  const selectedImage = page.getByRole('img', { name: 'current.png', exact: true })
  const oldUrl = await selectedImage.getAttribute('src')
  await page.locator('input[type="file"]').nth(1).dispatchEvent('change')
  await expect(selectedImage).toHaveAttribute('src', oldUrl!)

  await historyTab.click()
  const history = page.locator('.qrcode-history')
  await expect(history.locator('article')).toHaveCount(3)
  await history.getByRole('button', { name: /Legacy scan/ }).click()
  await expect(recognizeTab).toHaveAttribute('aria-selected', 'true')
  await expect(result).toHaveText('previous result')
  await expect(page.getByText('legacy.png', { exact: true })).toBeVisible()
  await expect(selectedImage).toHaveCount(0)
  await expect(scan).toBeDisabled()

  await generateTab.click()
  await content.fill('Unsaved text')
  await size.fill('620')
  await correction.selectOption('L')
  await historyTab.click()
  await history.getByRole('button', { name: /Generate QR code/ }).click()
  await expect(generateTab).toHaveAttribute('aria-selected', 'true')
  await expect(content).toHaveText('MooTool QR round trip')
  await expect(size).toHaveValue('256')
  await expect(correction).toHaveValue('H')
  await expect(image).toHaveAttribute('src', png)

  await historyTab.click()
  const legacy = history.locator('article').filter({ hasText: 'Legacy scan' })
  await legacy.getByRole('button', { name: 'Delete record', exact: true }).click()
  await expect(legacy).toHaveCount(0)
  await expect(history.locator('article')).toHaveCount(2)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1')!))
  expect(stored).toContainEqual(expect.objectContaining({ funcType: 'calculator', summary: 'Other tool record' }))
  expect(stored).toContainEqual(expect.objectContaining({
    funcType: 'qrCode', inputText: 'MooTool QR round trip', extraData: '{"operation":"generate","size":256,"correction":"H"}'
  }))
})

test('Time Converter restores the effective unit, zone and both fields from conversion history', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => {
    localStorage.setItem('mootool.func-history.v1', JSON.stringify([{
      id: 2, funcType: 'timeConvert', summary: 'Missing unit', inputText: '946684800123', outputText: '2000-01-01 08:00:00',
      extraData: '{"zone":"Asia/Shanghai"}', createTime: '2000-01-01 08:00:00'
    }, {
      id: 1, funcType: 'timeConvert', summary: 'Older conversion', inputText: '', outputText: '2000-01-01 00:00:00',
      extraData: '{"zone":"Invalid/TimeZone","unit":"minutes"}', createTime: '2000-01-01 00:00:00'
    }]))
  })
  await page.goto('/?surface=timestamp')
  const zone = page.getByRole('combobox', { name: 'Time zone', exact: true })
  const unit = page.getByRole('combobox', { name: 'Unix timestamp', exact: true })
  const timestamp = page.locator('#timestamp-input')
  const local = page.locator('#local-time-input')
  const historyButton = page.getByRole('button', { name: 'History', exact: true })
  const history = page.getByRole('dialog', { name: 'History', exact: true })

  await page.getByRole('button', { name: 'UTC', exact: true }).click()
  await timestamp.fill('1704067200123')
  await timestamp.press('Enter')
  await expect(local).toHaveValue('2024-01-01 00:00:00')
  await expect(unit).toHaveValue('millisecond')
  await expect(page.getByRole('status')).toHaveText('Converted to UTC time')
  const metadata = await page.evaluate(() => {
    const rows = JSON.parse(localStorage.getItem('mootool.func-history.v1')!)
    return JSON.parse(rows.find((row: { inputText: string }) => row.inputText === '1704067200123').extraData)
  })
  expect(metadata).toEqual({ direction: 'toLocal', zone: 'UTC', unit: 'millisecond' })

  await page.getByRole('button', { name: '-5', exact: true }).click()
  await unit.selectOption('second')
  await timestamp.fill('0')
  await historyButton.click()
  await history.getByRole('button', { name: /Converted to UTC time/ }).click()
  await expect(zone).toHaveValue('UTC')
  await expect(unit).toHaveValue('millisecond')
  await expect(timestamp).toHaveValue('1704067200123')
  await expect(local).toHaveValue('2024-01-01 00:00:00')

  await local.fill('1969-12-31 23:59:59')
  await local.press('Enter')
  await expect(timestamp).toHaveValue('-1000')
  await expect(page.getByRole('status')).toHaveText('Converted to Unix timestamp')
  await local.fill('2024-02-30 01:00:00')
  await local.press('Enter')
  const error = page.getByRole('alert')
  await expect(error.locator('.toast__message')).toHaveText('Enter a valid time in yyyy-MM-dd HH:mm:ss format')
  await error.getByRole('button', { name: 'Copy error details' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Enter a valid time in yyyy-MM-dd HH:mm:ss format')
  await historyButton.click()
  await history.getByRole('button', { name: /Converted to Unix timestamp/ }).click()
  await expect(local).toHaveValue('1969-12-31 23:59:59')
  await expect(timestamp).toHaveValue('-1000')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await historyButton.click()
  await history.getByRole('button', { name: /Older conversion/ }).click()
  await expect(zone).toHaveValue('UTC')
  await expect(local).toHaveValue('2000-01-01 00:00:00')
  await expect(timestamp).toHaveValue('-1000')
  await page.locator('.time-field-group').last().getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('2000-01-01 00:00:00')
  await unit.selectOption('second')
  await historyButton.click()
  await history.getByRole('button', { name: /Missing unit/ }).click()
  await expect(zone).toHaveValue('Asia/Shanghai')
  await expect(unit).toHaveValue('millisecond')
  await expect(timestamp).toHaveValue('946684800123')
  await timestamp.press('Enter')
  await expect(local).toHaveValue('2000-01-01 08:00:00')
})

test('Time Converter keeps clock and history clickable in short and narrow windows', async ({ page }) => {
  await page.goto('/?surface=timestamp')
  const workspace = page.locator('.time-workspace')
  const current = workspace.locator('.time-current-band')
  const clock = current.getByRole('button', { name: 'Full-screen clock' })
  for (const width of [620, 420]) {
    await page.setViewportSize({ width, height: 460 })
    await clock.click()
    await expect(page.getByRole('dialog', { name: 'Full-screen clock' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(clock).toBeFocused()
    await current.getByRole('button', { name: 'History' }).click()
    await expect(page.getByRole('dialog', { name: 'History' })).toBeVisible()
    await page.keyboard.press('Escape')
    const bounds = (await current.boundingBox())!
    expect((await workspace.locator('.time-zone-band').boundingBox())!.y).toBeGreaterThanOrEqual(bounds.y + bounds.height)
    expect(await workspace.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await workspace.getByRole('button', { name: 'UTC', exact: true }).click()
    await page.locator('#timestamp-input').fill('0')
    await workspace.locator('.time-convert-button').first().click()
    await expect(page.locator('#local-time-input')).toHaveValue('1970-01-01 00:00:00')
    await page.locator('.toast__dismiss').click()
  }
})

test('Full-screen clock handles Escape before the desktop window and restores focus', async ({ page }) => {
  await page.clock.install({ time: new Date('2025-06-15T08:30:00Z') })
  await page.goto('/?surface=timestamp')
  await page.getByRole('button', { name: 'UTC', exact: true }).click()
  const openClock = page.getByRole('button', { name: 'Full-screen clock', exact: true })
  await page.evaluate(() => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      configurable: true,
      value: {
        invoke: async (command: string) => {
          if (command === 'dismiss_escape_window') document.documentElement.dataset.windowDismissed = 'true'
        }
      }
    })
  })
  await openClock.click()
  const clock = page.getByRole('dialog', { name: 'Full-screen clock', exact: true })
  const close = clock.getByRole('button', { name: 'Exit full-screen clock', exact: true })
  await expect(close).toBeFocused()
  await expect(clock.locator('time')).toHaveAttribute('datetime', '2025-06-15')
  const initial = await clock.locator('strong').textContent()
  await page.clock.runFor(1200)
  await expect(clock.locator('strong')).not.toHaveText(initial!)
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(clock).toHaveCount(0)
  await expect(openClock).toBeFocused()
  await page.clock.runFor(1)
  await expect(page.locator('html')).not.toHaveAttribute('data-window-dismissed')
  await openClock.click()
  await close.click()
  await expect(openClock).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('html')).toHaveAttribute('data-window-dismissed', 'true')
})

test('UA Parser keeps presets and pasted text separate from the parsed result', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.route('**/src/platform/api/clipboardApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const readText = clipboardApi.readText;
      clipboardApi.readText = async () => {
        const text = await readText();
        if (document.documentElement.dataset.delayUaPaste) {
          document.documentElement.dataset.uaPastePending = 'true';
          await new Promise(resolve => window.addEventListener('resume-ua-paste', resolve, { once: true }));
          document.documentElement.dataset.uaPasteFinished = 'true';
        }
        return text;
      };
    ` })
  })
  await page.goto('/?surface=ua')
  const editor = page.getByRole('textbox', { name: 'User-Agent input', exact: true })
  const preset = page.getByRole('combobox', { name: 'Choose a preset UA…' })
  const result = page.getByRole('region', { name: 'Result', exact: true })
  const value = (label: string) => result.locator('.ua-result-row').filter({ has: page.getByText(label, { exact: true }) }).locator('strong')
  const parse = page.getByRole('button', { name: 'Parse', exact: true })
  const paste = page.getByRole('button', { name: 'Paste', exact: true })
  await expect(result.locator('.ua-result-row')).toHaveCount(11)
  await expect(value('Browser')).toHaveText('Chrome')
  await expect(value('Device type')).toHaveText('desktop')
  await expect(preset).toHaveValue('')

  await preset.selectOption({ label: 'Safari (iPhone)' })
  await expect(editor).toContainText('iPhone')
  await expect(preset.locator('option:checked')).toHaveText('Safari (iPhone)')
  await expect(value('Browser')).toHaveText('Chrome')
  await parse.click()
  await expect(value('Browser')).toHaveText('Mobile Safari')
  await expect(value('Mobile')).toHaveText('Yes')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1')!)[0])
  expect(saved).toEqual(expect.objectContaining({ funcType: 'uaParse', extraData: 'UaParse', inputText: expect.stringContaining('iPhone') }))
  expect(JSON.parse(saved.outputText)).toEqual(expect.objectContaining({ browser: 'Mobile Safari', mobile: true }))
  expect(JSON.parse(saved.outputText)).not.toHaveProperty('cpu')

  await page.evaluate(() => navigator.clipboard.writeText('Mozilla/5.0 Googlebot/2.1'))
  await paste.click()
  await expect(editor).toHaveText('Mozilla/5.0 Googlebot/2.1')
  await expect(preset).toHaveValue('')
  await expect(value('Browser')).toHaveText('Mobile Safari')
  await parse.click()
  await expect(value('Crawler / Bot')).toHaveText('Yes')

  await page.evaluate(() => { document.documentElement.dataset.delayUaPaste = 'true' })
  await paste.click()
  await expect(page.locator('html')).toHaveAttribute('data-ua-paste-pending', 'true')
  await editor.fill('New manual value')
  await page.evaluate(() => window.dispatchEvent(new Event('resume-ua-paste')))
  await expect(page.locator('html')).toHaveAttribute('data-ua-paste-finished', 'true')
  await expect(editor).toHaveText('New manual value')
  await page.evaluate(() => {
    delete document.documentElement.dataset.uaPastePending
    delete document.documentElement.dataset.uaPasteFinished
  })
  await paste.click()
  await expect(page.locator('html')).toHaveAttribute('data-ua-paste-pending', 'true')
  await parse.click()
  await page.evaluate(() => window.dispatchEvent(new Event('resume-ua-paste')))
  await expect(page.locator('html')).toHaveAttribute('data-ua-paste-finished', 'true')
  await expect(editor).toHaveText('New manual value')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(editor).toBeEmpty()
  await expect(result.locator('.ua-result-row')).toHaveCount(0)
  await parse.click()
  const alert = page.getByRole('alert')
  await expect(alert.locator('.toast__message')).toHaveText('Enter a User-Agent')
  await parse.click()
  await expect(alert).toHaveCount(1)
  await alert.getByRole('button', { name: 'Copy error details' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Enter a User-Agent')
  await preset.selectOption({ label: 'Safari (iPhone)' })
  await expect(editor).toContainText('iPhone')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('UA Parser adapts to both divider and window width without obscuring controls or results', async ({ page }) => {
  await page.goto('/?surface=ua')
  const workspace = page.locator('.ua-workspace')
  const divider = workspace.getByRole('separator')
  const actions = page.locator('.ua-actions')
  const columns = () => actions.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)
  await expect.poll(columns).toBe(4)
  await movePaneDivider(page, divider, -330)
  await expect.poll(columns).toBe(2)
  await expect(actions.getByRole('combobox')).toHaveCSS('grid-column-end', '-1')
  await expect.poll(() => actions.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await divider.dblclick()
  await expect.poll(columns).toBe(4)

  await page.setViewportSize({ width: 720, height: 560 })
  await expect(divider).toBeHidden()
  await expect.poll(columns).toBe(2)
  const parse = page.getByRole('button', { name: 'Parse', exact: true })
  const result = page.getByRole('region', { name: 'Result', exact: true })
  const button = (await parse.boundingBox())!
  expect((await result.boundingBox())!.y).toBeGreaterThanOrEqual(button.y + button.height)
  await actions.getByRole('combobox').selectOption({ label: 'Safari (iPhone)' })
  await parse.click()
  await expect(result.getByText('Mobile Safari')).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(divider).toBeVisible()
  await expect(result.getByText('Mobile Safari')).toBeVisible()
})

test('UA Parser restores saved fields and recovers malformed legacy records from their input', async ({ page }) => {
  const record = {
    browser: 'Archived browser', browserVersion: '1', engine: 'Archived engine', engineVersion: '1', os: 'Archived OS',
    osVersion: '1', deviceType: 'desktop', deviceBrand: 'Unknown', deviceModel: 'Unknown', mobile: false, bot: false
  }
  await page.addInitScript((saved) => {
    localStorage.setItem('mootool.func-history.v1', JSON.stringify([
      { id: 1, funcType: 'uaParse', summary: 'Saved UA', inputText: 'legacy/1', outputText: JSON.stringify(saved), createTime: '2025-06-15 16:30:00' },
      { id: 2, funcType: 'uaParse', summary: 'Malformed UA', inputText: 'curl/8.7.1', outputText: '{"browser":{"name":"unusable"}}', createTime: '2025-06-15 16:30:01' }
    ]))
  }, record)
  await page.goto('/?surface=ua')
  const opener = page.getByRole('button', { name: 'History', exact: true })
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  const editor = page.getByRole('textbox', { name: 'User-Agent input', exact: true })
  const result = page.getByRole('region', { name: 'Result', exact: true })
  await opener.click()
  await history.getByRole('button', { name: /Saved UA/ }).click()
  await expect(editor).toHaveText('legacy/1')
  await expect(result.getByText('Archived browser', { exact: true })).toBeVisible()
  await expect(opener).toBeFocused()
  await opener.click()
  await history.getByRole('button', { name: /Malformed UA/ }).click()
  await expect(editor).toHaveText('curl/8.7.1')
  await expect(result.locator('.ua-result-row').first().locator('strong')).toHaveText('Unknown')

  await page.evaluate((saved) => window.dispatchEvent(new CustomEvent('mootool-operation-restore', { detail: {
    id: 'ua-fixture', toolId: 'ua', inputText: 'From general history', outputText: JSON.stringify(saved), metadataJson: '{}'
  } })), record)
  await expect(editor).toHaveText('From general history')
  await expect(result.getByText('Archived browser', { exact: true })).toBeVisible()
})

test('Formatter highlights source, honors the shortcut and preserves newer edits', async ({ page }) => {
  await page.route('**/src/features/reformat/reformatTools.ts*', async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const signature = 'export async function formatCode(input, type, indent = 4) {'
    await route.fulfill({ response, body: source.replace(signature, `${signature}
      if (input.includes('delayed sample')) {
        document.documentElement.dataset.formatterPending = 'true';
        await new Promise(resolve => window.addEventListener('release-formatter', resolve, { once: true }));
      }
    `) })
  })
  await page.goto('/?surface=reformat')
  const type = page.getByRole('combobox', { name: 'Type', exact: true })
  const indent = page.getByRole('combobox', { name: 'Indent', exact: true })
  const editor = page.getByRole('textbox', { name: 'Content to format' })
  const format = page.getByRole('button', { name: 'Format', exact: true })
  await expect(type).toHaveValue('nginx')
  await indent.selectOption('2')
  await editor.fill('server { return 200; }')
  await editor.press('ControlOrMeta+Shift+F')
  await expect(editor.locator('.cm-line')).toHaveText(['server {', '  return 200;', '}'])
  const records = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1') ?? '[]'))
  await expect.poll(records).toEqual([expect.objectContaining({
    funcType: 'reformat', inputText: 'server { return 200; }', outputText: 'server {\n  return 200;\n}', extraData: 'nginx|text|2'
  })])

  await page.locator('.reformat-text .cm-editor').evaluate((element) => element.setAttribute('data-existing-editor', ''))
  await type.selectOption('java')
  await editor.fill('class Demo{int number=42;}')
  await expect(editor.locator('.cm-line span').filter({ hasText: /^class$/ })).toBeVisible()
  await expect(page.locator('.reformat-text .cm-editor')).toHaveAttribute('data-existing-editor', '')
  await type.selectOption('nginx')
  await expect(editor.locator('.cm-line span').filter({ hasText: /^class$/ })).toHaveCount(0)

  await editor.fill('# delayed sample\nserver { return 201; }')
  await format.click()
  await expect(page.locator('html')).toHaveAttribute('data-formatter-pending', 'true')
  await editor.fill('server { return 202; }')
  await page.evaluate(() => window.dispatchEvent(new Event('release-formatter')))
  await expect(format).toBeEnabled()
  await expect(editor).toHaveText('server { return 202; }')
  expect(await records()).toHaveLength(1)
  await format.click()
  await expect(editor.locator('.cm-line')).toHaveText(['server {', '  return 202;', '}'])
  await expect.poll(records).toHaveLength(2)
})

test('Formatter runs the Java plugin and keeps syntax errors copyable without replacing the source', async ({ page }) => {
  await page.goto('/?surface=reformat')
  const type = page.getByRole('combobox', { name: 'Type', exact: true })
  const format = page.getByRole('button', { name: 'Format', exact: true })
  const editor = page.getByRole('textbox', { name: 'Content to format' })
  await type.selectOption('java')
  await expect(editor).toContainText('System.out.println("MooTool")')
  await format.click()
  await expect(page.getByRole('status')).toHaveText('Formatting complete')
  await expect(editor.locator('.cm-line').filter({ hasText: 'System.out' })).toHaveText('        System.out.println("MooTool");')
  const bounds = await page.locator('.reformat-text .cm-editor').boundingBox()
  await editor.press('ControlOrMeta+a')
  await page.keyboard.insertText('class Demo { void invalid( }')
  await format.click()
  const alert = page.getByRole('alert')
  await expect(alert.getByRole('button', { name: 'Copy error details' })).toBeVisible()
  await expect(editor).toHaveText('class Demo { void invalid( }')
  expect(await page.locator('.reformat-text .cm-editor').boundingBox()).toEqual(bounds)
  await alert.getByRole('button', { name: 'Dismiss notification' }).click()
  await expect(alert).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1')!))).toHaveLength(1)
})

test('Formatter sends the active tab output from the tab bar and returns focus on cancel', async ({ page }) => {
  await page.goto('/?surface=reformat')
  const toolbar = page.locator('.conversion-toolbar__actions')
  const send = toolbar.getByRole('button', { name: 'Send to another tool', exact: true })
  const preview = page.locator('.tool-text-preview')
  const editor = page.getByRole('textbox', { name: 'Content to format' })
  await editor.fill('server { listen 80; }')
  await send.click()
  await expect(preview).toHaveText('server { listen 80; }')
  await page.keyboard.press('Escape')
  await expect(send).toBeFocused()
  await page.getByRole('tab', { name: 'File', exact: true }).click()
  await expect(toolbar.locator('button').first()).toHaveClass(/send-tool-text/)
  await expect(send).toBeDisabled()
  const choose = page.waitForEvent('filechooser')
  await page.locator('.reformat-file-picker button').click()
  await (await choose).setFiles({ name: 'site.conf', mimeType: 'text/plain', buffer: Buffer.from('server { listen 90; }') })
  await expect(send).toBeDisabled()
  await page.getByRole('button', { name: 'Format', exact: true }).click()
  await send.click()
  await expect(preview).toHaveJSProperty('textContent', 'server {\n    listen 90;\n}')
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: 'Text', exact: true }).click()
  await expect(editor).toHaveText('server { listen 80; }')
})

test('Formatter centers its divider and preserves the file panels as the workspace narrows', async ({ page }) => {
  await page.goto('/?surface=reformat')
  const text = page.getByRole('tab', { name: 'Text', exact: true })
  const file = page.getByRole('tab', { name: 'File', exact: true })
  await text.press('Shift+ArrowRight')
  await expect(text).toHaveAttribute('aria-selected', 'true')
  await text.press('End')
  await expect(file).toBeFocused()
  const panel = page.getByRole('tabpanel', { name: 'File', exact: true })
  const divider = panel.getByRole('separator')
  const panes = panel.locator('.conversion-pane')
  await expect(panes).toHaveCount(2)
  const left = (await panes.first().boundingBox())!
  const right = (await panes.last().boundingBox())!
  const handle = (await divider.boundingBox())!
  expect(right.x - left.x - left.width).toBe(12)
  expect(handle.x + handle.width / 2).toBe(right.x - 6)
  const source = panel.getByRole('textbox', { name: 'Original', exact: true })
  await source.fill('server { return 204; }')
  await page.getByRole('button', { name: 'Format', exact: true }).click()
  const result = panel.getByRole('textbox', { name: 'Formatted result' })
  await expect(result.locator('.cm-line')).toHaveCount(3)
  const layout = page.getByRole('button', { name: 'Switch to stacked layout' })
  await page.setViewportSize({ width: 720, height: 560 })
  await expect(divider).toBeHidden()
  await expect(layout).toBeHidden()
  const top = (await panes.first().boundingBox())!
  const bottom = (await panes.last().boundingBox())!
  expect(bottom.y - top.y - top.height).toBeCloseTo(12, 0)
  expect(top.height).toBeGreaterThanOrEqual(150)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(layout).toBeVisible()
  await expect(source).toHaveText('server { return 204; }')
  await expect(result.locator('.cm-line')).toHaveCount(3)
  await file.press('Home')
  await expect(text).toBeFocused()
})

test('Formatter keeps file source and result separate through export, clear, and history', async ({ page }) => {
  await page.goto('/?surface=reformat')
  await page.getByRole('tab', { name: 'Text', exact: true }).press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'File', exact: true })).toHaveAttribute('aria-selected', 'true')
  const choose = page.getByRole('button', { name: 'Choose file', exact: true })
  const pick = page.waitForEvent('filechooser')
  await choose.click()
  const cancelled = await pick
  await cancelled.element().evaluate((input) => input.dispatchEvent(new Event('cancel')))
  await expect(choose).toBeEnabled()

  const selected = page.waitForEvent('filechooser')
  await choose.click()
  const content = '<root><tool id="mootool"><name>MooTool</name></tool></root>'
  await (await selected).setFiles({ name: 'schema|raw.xml', mimeType: 'application/xml', buffer: Buffer.from(content) })
  const original = page.getByRole('textbox', { name: 'Original', exact: true })
  const result = page.getByRole('textbox', { name: 'Formatted result' })
  const type = page.getByRole('combobox', { name: 'Type', exact: true })
  const indent = page.getByRole('combobox', { name: 'Indent', exact: true })
  const exportButton = page.getByRole('button', { name: 'Export', exact: true })
  await expect(original).toHaveText(content)
  await expect(result).not.toBeEditable()
  await expect(exportButton).toBeDisabled()
  await expect(type).toHaveValue('nginx')
  await type.selectOption('xml')
  await indent.selectOption('2')
  await page.getByRole('button', { name: 'Format', exact: true }).click()
  await expect(result.locator('.cm-line').nth(2)).toHaveText('    <name>MooTool</name>')
  await expect(original).toHaveText(content)
  const exported = page.waitForEvent('download')
  await exportButton.click()
  const download = await exported
  expect(download.suggestedFilename()).toBe('schema_raw.xml')
  expect(await readFile(await download.path(), 'utf8')).toContain('\n    <name>MooTool</name>')

  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(original).toBeEmpty()
  await expect(result).toBeEmpty()
  await expect(page.getByText('No file selected')).toBeVisible()
  await type.selectOption('html')
  await indent.selectOption('6')
  const history = page.getByRole('button', { name: 'History', exact: true })
  await history.click()
  await page.getByRole('dialog', { name: 'History' }).getByRole('button', { name: /XML formatting/ }).click()
  await expect(history).toBeFocused()
  await expect(type).toHaveValue('xml')
  await expect(indent).toHaveValue('2')
  await expect(original).toHaveText(content)
  await expect(page.getByText('schema|raw.xml', { exact: true })).toBeVisible()
  await expect(result.locator('.cm-line').nth(2)).toHaveText('    <name>MooTool</name>')
  await original.press('ControlOrMeta+z')
  await expect(original).toHaveText(content)

  const otherFile = page.waitForEvent('filechooser')
  await choose.click()
  await (await otherFile).setFiles({ name: 'schema|raw.xml', mimeType: 'application/xml', buffer: Buffer.from('<other/>') })
  await expect(original).toHaveText('<other/>')
  await original.press('ControlOrMeta+z')
  await expect(original).toHaveText('<other/>')
})

async function pasteIntoEditor(editor: Locator, text: string) {
  await editor.evaluate((element, value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  }, text)
}

test('Text Diff sorts each pane, applies paste preferences and remembers them', async ({ page }) => {
  await page.goto('/?surface=text-diff')
  const left = page.getByRole('textbox', { name: 'Original text', exact: true })
  const right = page.getByRole('textbox', { name: 'New text', exact: true })
  const format = page.getByRole('checkbox', { name: 'Format JSON on paste', exact: true })
  const sort = page.getByRole('combobox', { name: 'Sort on paste', exact: true })
  await expect(format).toBeChecked()
  await expect(sort).toHaveValue('off')

  await left.fill('c\na\nb')
  await right.fill('{"a":1,"z":2}')
  await page.getByRole('group', { name: 'Original text', exact: true }).getByRole('button', { name: /^Sort ascending/ }).click()
  await page.getByRole('group', { name: 'New text', exact: true }).getByRole('button', { name: /^Sort descending/ }).click()
  await expect(left.locator('.cm-line')).toHaveText(['a', 'b', 'c'])
  await expect(right).toHaveText('{"z":2,"a":1}')

  await sort.selectOption('ascending')
  for (const [editor, value] of [[left, '{"z":2,"a":1}'], [right, '{"a":1,"z":2}']] as const) {
    await editor.press('ControlOrMeta+A')
    await pasteIntoEditor(editor, value)
    await expect(editor.locator('.cm-line')).toHaveText(['{', '"a": 1,', '"z": 2', '}'])
  }
  await expect(page.locator('.diff-status')).toHaveText('Compare complete, 0 difference(s) found')
  await right.press('ControlOrMeta+z')
  await expect(right).toHaveText('{"z":2,"a":1}')

  await format.uncheck()
  await sort.selectOption('descending')
  await right.press('ControlOrMeta+A')
  await pasteIntoEditor(right, 'a\nc\nb')
  await expect(right.locator('.cm-line')).toHaveText(['c', 'b', 'a'])
  await expect(left.locator('.cm-line')).toHaveText(['{', '"a": 1,', '"z": 2', '}'])

  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool:text-diff:draft') ?? '{}')))
    .toMatchObject({ formatJsonOnPaste: false, pasteSort: 'descending', right: 'c\nb\na' })
  await page.reload()
  await expect(format).not.toBeChecked()
  await expect(sort).toHaveValue('descending')
  await expect(right.locator('.cm-line')).toHaveText(['c', 'b', 'a'])
})

test('Text Diff keeps the same two editors across narrow, stacked and unified layouts', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 })
  await page.goto('/?surface=text-diff')
  const grid = page.locator('.diff-editor-grid')
  const left = page.getByRole('textbox', { name: 'Original text', exact: true })
  const right = page.getByRole('textbox', { name: 'New text', exact: true })
  const display = page.getByRole('combobox', { name: 'Display mode' })
  const status = page.locator('.diff-status')
  await expect(status).toHaveText('Compare complete, 2 difference(s) found')
  await expect(page.locator('.diff-toolbar')).toHaveCSS('height', '132px')
  await left.evaluate(element => { element.dataset.original = 'yes' })
  await display.selectOption('unified')
  const patch = page.getByRole('textbox', { name: 'Unified diff', exact: true })
  await expect(patch).toHaveAttribute('contenteditable', 'false')
  await expect(patch).toHaveCSS('font-size', '12px')
  await expect(left).toHaveCSS('font-size', '13px')
  await expect(patch.locator('.cm-diff-line-removed')).toHaveText(['-quiet desktop tools', '-old line'])
  await expect(patch.locator('.cm-diff-line-added')).toHaveText(['+quiet desktop toolkit', '+new line'])
  await expect(page.locator('.diff-toolbar')).toHaveCSS('height', '92px')
  await page.setViewportSize({ width: 720, height: 760 })
  await expect(grid.getByRole('separator')).toBeVisible()
  await expect.poll(async () => (await right.boundingBox())!.x - (await left.boundingBox())!.x).toBe(360)
  await page.getByRole('button', { name: 'Switch to stacked layout' }).click()
  await expect(grid).toHaveAttribute('data-pane-layout', 'stacked')
  await expect(grid.getByRole('separator')).toHaveCount(0)
  await expect.poll(async () => (await right.boundingBox())!.y - (await left.boundingBox())!.y).toBeGreaterThan(140)
  await page.getByRole('combobox', { name: 'Highlight mode' }).selectOption('lines')
  await expect(patch.locator('.cm-diff-character-changed')).toHaveCount(0)
  await expect(patch.locator('.cm-diff-line-removed')).toHaveCount(2)
  await page.getByRole('button', { name: 'Switch to side-by-side layout' }).click()
  await display.selectOption('side')
  await expect(patch).toHaveCount(0)
  await expect(left).toHaveAttribute('data-original', 'yes')
  await expect(left.locator('.cm-diff-line-changed')).toHaveCount(2)
})

test('Text Diff responds to workspace width independently of the window', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 920 })
  await page.goto('/?surface=text-diff')
  const tool = page.locator('.text-diff-workbench')
  const setWidth = (width: number) => tool.evaluate((element, value) => { element.style.width = value + 'px' }, width)
  const commands = tool.locator('.diff-toolbar__commands')
  const navigation = tool.locator('.diff-toolbar__navigation')
  const options = tool.locator('.diff-toolbar__options')
  const separator = tool.getByRole('separator')
  const top = async (locator: Locator) => (await locator.boundingBox())!.y
  await setWidth(1080)
  await expect.poll(async () => await top(options) - await top(commands)).toBeGreaterThan(25)
  await expect(separator).toBeVisible()
  await setWidth(640)
  await expect.poll(async () => await top(navigation) - await top(commands)).toBeGreaterThan(25)
  await expect(separator).toBeHidden()
  await expect(tool.getByRole('button', { name: 'History', exact: true })).toBeInViewport()
  await setWidth(1440)
  await expect(separator).toBeVisible()
  await expect.poll(async () => Math.abs(await top(navigation) - await top(commands))).toBeLessThan(5)
  await expect(tool.locator('.diff-toolbar')).toHaveCSS('grid-template-areas', 'none')
})

test('Text Diff navigates restored CRLF text and copies the unified patch with feedback', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const draft = { left: 'same\r\nold text\r\nlast 1', right: 'same\r\nnew text\r\nlast 2' }
  await page.addInitScript(value => localStorage.setItem('mootool:text-diff:draft', JSON.stringify(value)), draft)
  await page.goto('/?surface=text-diff')
  const left = page.getByRole('textbox', { name: 'Original text', exact: true })
  const right = page.getByRole('textbox', { name: 'New text', exact: true })
  await expect(left.locator('.cm-diff-character-changed')).toHaveText(['old', '1'])
  await expect(right.locator('.cm-diff-character-changed')).toHaveText(['new', '2'])
  const status = page.locator('.diff-status')
  await page.getByRole('button', { name: 'Previous difference' }).click()
  await expect(status).toHaveText('Jump to difference 2/2')
  await expect(right.locator('.cm-activeLine')).toHaveText('last 2')
  await page.getByRole('button', { name: 'Next difference' }).click()
  await expect(status).toHaveText('Jump to difference 1/2')
  await expect(right.locator('.cm-activeLine')).toHaveText('new text')
  const copy = page.getByRole('button', { name: 'Copy diff' })
  await copy.click()
  await expect(page.locator('.toast--success')).toContainText('Copied to clipboard')
  await expect(status).toHaveText('Diff copied to clipboard')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    '--- old\n+++ new\n@@ -1,3 +1,3 @@\n same\n-old text\n-last 1\n+new text\n+last 2'
  )
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied') } })
  await copy.click()
  await expect(page.locator('.toast--error')).toContainText('Copy failed')
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1') ?? '[]')))
    .toEqual([expect.objectContaining({ inputText: draft.left, outputText: draft.right })])
})

test('Text Diff cancels an active comparison and ignores a superseded result', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool:text-diff:draft', JSON.stringify({ left: '', right: '' }))
    const terminated = document.createElement('meta')
    terminated.name = 'terminated-diff-workers'
    terminated.content = '0'
    document.addEventListener('DOMContentLoaded', () => document.head.append(terminated))
    const terminate = Worker.prototype.terminate
    Worker.prototype.terminate = function () {
      terminated.content = String(Number(terminated.content) + 1)
      terminate.call(this)
    }
  })
  // Intercept only the synthetic delay and failure cases. Retries still run the real comparison.
  await page.route(/\/textDiff\.worker\.ts\?worker_file/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const compare = self.onmessage;
      self.onmessage = event => {
        if (event.data.left.startsWith('delayed')) setTimeout(() => compare(event), 1500);
        else if (event.data.left === 'worker error') self.postMessage({ error: 'Comparison unavailable' });
        else compare(event);
      };
    ` })
  })
  await page.goto('/?surface=text-diff')
  const left = page.getByRole('textbox', { name: 'Original text', exact: true })
  const right = page.getByRole('textbox', { name: 'New text', exact: true })
  const compare = page.getByRole('button', { name: 'Compare', exact: true })
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true })
  const status = page.locator('.diff-status')
  const history = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1') ?? '[]'))
  await page.getByRole('combobox', { name: 'Display mode' }).selectOption('unified')
  const unified = page.getByRole('textbox', { name: 'Unified diff', exact: true })
  await right.fill('target line')
  await left.fill('delayed cancel')
  await compare.click()
  await expect(cancel).toBeVisible()
  await expect(status).toHaveText('Processing…')
  const counter = page.locator('meta[name="terminated-diff-workers"]')
  const previousTerminations = Number(await counter.getAttribute('content'))
  await cancel.click()
  await expect(status).toHaveText('Comparison cancelled')
  await expect(counter).toHaveAttribute('content', String(previousTerminations + 1))
  await expect(unified).toHaveText('')
  expect(await history()).toEqual([])

  await left.fill('worker error')
  await compare.click()
  await expect(page.locator('.toast--error')).toContainText('Processing failed: Comparison unavailable')
  await expect(unified).toHaveText('')
  await expect(cancel).toHaveCount(0)
  expect(await history()).toEqual([])

  await left.fill('delayed obsolete')
  await compare.click()
  await expect(cancel).toBeVisible()
  await left.fill('latest input')
  await expect(status).toContainText('Compare complete')
  await expect(unified).toContainText('latest input')
  await expect(unified).not.toContainText('delayed obsolete')
  expect(await history()).toEqual([])

  await compare.click()
  await expect.poll(history).toEqual([expect.objectContaining({
    funcType: 'textDiff', inputText: 'latest input', outputText: 'target line',
    extraData: '{"ignoreWhitespace":false,"highlightMode":"both"}'
  })])
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(status).toHaveText('Cleared')
  await expect(unified).toHaveText('')
  await expect(status).toHaveText('Enter text to compare')
  await left.fill('   ')
  await compare.click()
  await expect(status).toContainText('Compare complete')
  await expect(unified).toContainText('--- old')
  expect(await history()).toHaveLength(1)
})

test('Text Diff restores comparison options from both history entry points and accepts legacy records', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool.func-history.v1', JSON.stringify([
      { id: 1, funcType: 'textDiff', summary: 'Saved comparison', inputText: 'old content', outputText: 'new content', extraData: '{"ignoreWhitespace":true,"highlightMode":"lines"}', createTime: '2025-06-15 16:30:00' },
      { id: 2, funcType: 'textDiff', summary: 'Legacy comparison', inputText: 'legacy source', outputText: 'legacy target', extraData: '{', createTime: '2025-06-15 16:30:01' }
    ]))
    localStorage.setItem('mootool-next-tauri:operation-history:v1', JSON.stringify([{
      id: 'diff-operation', toolId: 'text-diff', action: 'Compare', summary: 'Operation fixture',
      status: 'success', createdAt: 1, inputText: 'operation left', outputText: 'operation right',
      metadataJson: '{"ignoreWhitespace":false,"highlightMode":"characters"}'
    }]))
  })
  await page.goto('/?surface=text-diff')
  const history = page.getByRole('button', { name: 'History', exact: true })
  const dialog = page.getByRole('dialog', { name: 'History', exact: true })
  const left = page.getByRole('textbox', { name: 'Original text', exact: true })
  const right = page.getByRole('textbox', { name: 'New text', exact: true })
  const whitespace = page.getByRole('checkbox', { name: 'Ignore whitespace', exact: true })
  const highlight = page.getByRole('combobox', { name: 'Highlight mode', exact: true })
  await history.click()
  await dialog.getByRole('button', { name: /Saved comparison/ }).click()
  await expect(history).toBeFocused()
  await expect(left).toHaveText('old content')
  await expect(right).toHaveText('new content')
  await expect(whitespace).toBeChecked()
  await expect(highlight).toHaveValue('lines')
  await expect(left.locator('.cm-diff-line-changed')).toBeVisible()
  await expect(left.locator('.cm-diff-character-changed')).toHaveCount(0)

  await history.click()
  await dialog.getByRole('button', { name: /Legacy comparison/ }).click()
  await expect(left).toHaveText('legacy source')
  await expect(right).toHaveText('legacy target')
  await expect(whitespace).toBeChecked()
  await expect(highlight).toHaveValue('lines')

  await page.goto('/')
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Operation history', exact: true }).click()
  await page.getByRole('dialog', { name: 'Operation history' }).getByRole('button', { name: 'Restore in tool', exact: true }).click()
  await expect(left).toHaveText('operation left')
  await expect(right).toHaveText('operation right')
  await expect(whitespace).not.toBeChecked()
  await expect(highlight).toHaveValue('characters')
  await expect(left.locator('.cm-diff-character-changed').first()).toBeVisible()
  await expect(left.locator('.cm-diff-line-changed')).toHaveCount(0)
})

test('Environment Variables keeps saved values in the process view after refreshing', async ({ page }) => {
  const userKey = 'mootool-next-tauri:environment-user'
  await page.addInitScript(() => {
    if (localStorage.getItem('mootool-next-tauri:environment-user') !== null) return
    localStorage.setItem('mootool-next-tauri:environment-user', "# Keep this comment\nexport DEMO='user before'\n")
    localStorage.setItem('mootool-next-tauri:environment-system', 'DEMO="system fallback"\n')
  })
  await page.goto('/?surface=variables')
  const scope = page.getByRole('combobox', { name: 'Scope', exact: true })
  const table = page.getByRole('table')
  const variable = table.getByRole('row').filter({ hasText: 'DEMO' })
  const refresh = page.getByRole('button', { name: 'Refresh', exact: true })
  await expect(scope).toHaveValue('process')
  await scope.selectOption('user')
  await variable.getByRole('button', { name: 'Reveal DEMO' }).click()
  await expect(variable).toContainText('user before')
  const edit = variable.getByRole('button', { name: 'Edit', exact: true })
  await variable.getByText('user before').dblclick()
  const editor = page.getByRole('dialog', { name: 'Edit Environment Variable' })
  const field = editor.getByRole('textbox', { name: 'Value', exact: true })
  await expect(editor.getByRole('textbox', { name: 'Key', exact: true })).not.toBeEditable()
  await expect(field).toBeFocused()
  await expect(editor.getByRole('combobox', { name: 'Save to' })).toHaveCount(0)
  await field.fill('line one\nline two')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(editor.getByRole('alert')).toHaveText('Invalid environment variable value')
  await page.keyboard.press('Escape')
  await expect(edit).toBeFocused()

  await variable.getByRole('button', { name: 'Reveal DEMO' }).click()
  await edit.click()
  await field.fill("user's new value")
  await page.evaluate((key) => localStorage.setItem(key, `${localStorage.getItem(key)}export EXTERNAL='added while editing'\n`), userKey)
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await variable.getByRole('button', { name: 'Reveal DEMO' }).click()
  await expect(variable).toContainText("user's new value")
  await expect(table.getByText('EXTERNAL', { exact: true })).toBeVisible()
  const saved = await page.evaluate((key) => localStorage.getItem(key), userKey)
  expect(saved).toContain("# Keep this comment\nexport DEMO='user'\\''s new value'\n")

  await scope.selectOption('process')
  await variable.getByRole('button', { name: 'Reveal DEMO' }).click()
  await expect(variable).toContainText("user's new value")
  await expect(variable.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
  await refresh.click()
  await expect(refresh).toBeEnabled()
  await variable.getByRole('button', { name: 'Reveal DEMO' }).click()
  await expect(variable).toContainText("user's new value")

  await scope.selectOption('user')
  const remove = variable.getByRole('button', { name: 'Delete', exact: true })
  await remove.click()
  const confirmation = page.getByRole('dialog', { name: 'Delete', exact: true })
  await expect(confirmation).toContainText('DEMO')
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(remove).toBeFocused()
  await remove.click()
  await page.evaluate(() => localStorage.setItem('mootool-next-tauri:environment-system', 'DEMO="updated fallback"'))
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(variable).toHaveCount(0)
  await expect(page.locator('.toast--success').filter({ hasText: 'Environment variable deleted' })).toBeVisible()
  await scope.selectOption('process')
  await variable.getByRole('button', { name: 'Reveal DEMO' }).click()
  await expect(variable).toContainText('updated fallback')
  await page.reload()
  await variable.getByRole('button', { name: 'Reveal DEMO' }).click()
  await expect(variable).toContainText('updated fallback')
  await scope.selectOption('system')
  await variable.getByRole('button', { name: 'Delete' }).click()
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(variable).toHaveCount(0)
  await scope.selectOption('process')
  await expect(variable).toHaveCount(0)
})

test('Environment Variables masks values, reveals one row, exports only selected scope, and labels the runtime honestly', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:environment-user', 'CUSTOM_TEST="my synthetic value"\nCUSTOM_OTHER="other synthetic value"')
    localStorage.setItem('mootool-next-tauri:environment-system', 'SYSTEM_TEST="different scope"')
  })
  await page.goto('/?surface=variables')
  const scope = page.getByRole('combobox', { name: 'Scope', exact: true })
  await scope.selectOption('user')
  const search = page.getByRole('textbox', { name: 'Search names', exact: true })
  const dataRows = page.getByRole('table').locator('tbody tr')
  const first = dataRows.filter({ hasText: 'CUSTOM_TEST' })
  const second = dataRows.filter({ hasText: 'CUSTOM_OTHER' })
  await expect(first).not.toContainText('my synthetic value')
  await first.getByRole('button', { name: 'Reveal CUSTOM_TEST' }).click()
  await expect(first).toContainText('my synthetic value')
  await second.getByRole('button', { name: 'Reveal CUSTOM_OTHER' }).click()
  await expect(first).not.toContainText('my synthetic value')
  await expect(second).toContainText('other synthetic value')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(second).not.toContainText('other synthetic value')
  await search.fill('my synthetic value')
  await expect(dataRows.filter({ hasText: 'CUSTOM_TEST' })).toHaveCount(0)
  await search.fill('CUSTOM_TEST')
  await expect(dataRows).toHaveCount(1)
  await first.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Copy the raw value')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  const exported = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export redacted', exact: true }).click()
  const download = await exported
  expect(download.suggestedFilename()).toBe('mootool-environment-user-redacted.txt')
  expect(await readFile(await download.path(), 'utf8')).toBe('CUSTOM_TEST=[REDACTED]')
  await page.getByRole('button', { name: 'Export raw values…' }).click()
  await expect(page.getByRole('dialog')).toContainText('1 unmasked values')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  const environment = page.getByRole('tab', { name: 'System Environment' })
  await environment.focus()
  await environment.press('ArrowRight')
  const runtime = page.getByRole('tab', { name: 'Tauri Runtime Properties' })
  await expect(runtime).toBeFocused()
  await search.clear()
  await expect(page.getByRole('tabpanel', { name: 'Tauri Runtime Properties' }).getByText('os.platform', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
})

test('Environment Variables saves a process entry to the selected scope and reloads both sources', async ({ page }) => {
  await page.goto('/?surface=variables')
  const scope = page.getByRole('combobox', { name: 'Scope', exact: true })
  const search = page.getByRole('textbox', { name: 'Search names' })
  await search.fill('TAURI_PREVIEW')
  const row = page.getByRole('row').filter({ hasText: 'TAURI_PREVIEW' })
  await row.getByRole('button', { name: 'Reveal TAURI_PREVIEW' }).click()
  await row.getByRole('button', { name: 'Edit' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit Environment Variable' })
  const destination = editor.getByRole('combobox', { name: 'Save to' })
  await expect(destination).toHaveValue('user')
  await destination.selectOption('system')
  await editor.getByRole('textbox', { name: 'Value' }).fill('system change')
  await page.evaluate(() => localStorage.setItem('mootool-next-tauri:environment-user', 'TAURI_PREVIEW="user wins"'))
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast--success')).toContainText('Environment variable updated')
  await row.getByRole('button', { name: 'Reveal TAURI_PREVIEW' }).click()
  await expect(row).toContainText('user wins')
  await scope.selectOption('system')
  await row.getByRole('button', { name: 'Reveal TAURI_PREVIEW' }).click()
  await expect(row).toContainText('system change')
  await scope.selectOption('user')
  await row.getByRole('button', { name: 'Reveal TAURI_PREVIEW' }).click()
  await expect(row).toContainText('user wins')
  await expect(search).toHaveValue('TAURI_PREVIEW')
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied') } })
  await row.getByRole('button', { name: 'Copy' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Copy', exact: true }).click()
  await expect(page.locator('.toast--error')).toContainText('Copy failed')
})

test('Message Board initializes the unsaved default in the configured language', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'ja-JP' } }))
  })
  await page.route('**/src/platform/api/settingsApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const getSettings = settingsApi.get;
      const hydrated = new Promise(resolve => window.addEventListener('hydrate-board-settings', resolve, { once: true }));
      settingsApi.get = async () => { await hydrated; return getSettings(); };
    ` })
  })
  await page.goto('/?surface=message-board')
  await expect(page.getByText('正在加载留言板…')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('hydrate-board-settings')))
  await expect(page.getByRole('textbox', { name: 'メッセージ', exact: true })).toHaveValue('少し離れます、すぐ戻ります')
})

test('Message Board shares the preview with presentation and restores the editor on exit', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri.message-board.v1', JSON.stringify({
      message: 'Old saved message', theme: 'forest', size: 100, alignment: 'center'
    }))
  })
  await page.goto('/')
  const openBoard = () => page.getByRole('button', { name: 'Message Board', exact: true }).click()
  await openBoard()
  const board = page.locator('.message-board-tool')
  const stage = board.locator('.message-board-stage')
  const message = board.locator('.message-board-stage__message')
  const editor = board.getByRole('textbox', { name: 'Message', exact: true })
  const present = board.getByRole('button', { name: 'Present', exact: true })
  await expect(editor).toHaveValue('Old saved message')
  await expect(stage).toHaveClass(/message-board-stage--forest/)

  await board.getByRole('button', { name: 'Temporarily closed', exact: true }).click()
  await expect(editor).toHaveValue('Temporarily closed')
  await expect(stage).toHaveClass(/message-board-stage--coral/)
  await board.getByRole('button', { name: 'Align left' }).click()
  await board.getByRole('slider', { name: /Type size/ }).press('ArrowRight')
  const text = 'Maintenance in progress\nBack in 30 minutes'
  await editor.fill(text)
  await expect(board.locator('output')).toHaveText('105%')
  await expect(message).toHaveCSS('text-align', 'left')
  await expect.poll(() => message.evaluate((label) => {
    const frame = label.parentElement!
    return label.scrollHeight <= frame.clientHeight && label.scrollWidth <= frame.clientWidth
  })).toBe(true)

  await stage.evaluate((element) => { element.setAttribute('data-original-stage', '') })
  await present.click()
  await expect(editor).toBeHidden()
  await expect(stage).toHaveAttribute('data-original-stage', '')
  await expect.poll(() => stage.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    return [bounds.top, bounds.left, bounds.width, bounds.height, Boolean(document.fullscreenElement)]
  })).toEqual([0, 0, 1440, 900, false])
  await page.keyboard.press('Escape')
  await expect(editor).toHaveValue(text)

  await present.click()
  await stage.hover({ position: { x: 1200, y: 180 } })
  await page.getByRole('button', { name: 'Exit presentation', exact: true }).click()
  await expect(editor).toBeVisible()

  await present.click()
  await page.keyboard.press('ControlOrMeta+K')
  const palette = page.getByRole('dialog')
  await palette.getByRole('combobox').fill('Calculator')
  await palette.getByRole('combobox').press('Enter')
  await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toHaveAttribute('aria-current', 'page')
  await openBoard()
  await expect(editor).toBeVisible()
  await expect(editor).toHaveValue(text)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.message-board.preferences.v1')!)))
    .toEqual({ message: text, theme: 'coral', alignment: 'left', size: 105 })
})

test('Environment Variables and System Information adapt to a narrow tool inside a wide window', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 820 })
  await page.goto('/?surface=variables')
  await page.locator('.variables-workbench').evaluate(element => { element.style.width = '380px' })
  const header = page.locator('.variables-header')
  const search = header.locator('input')
  await expect.poll(() => search.evaluate(input => input.clientWidth)).toBeGreaterThan(80)
  await expect.poll(() => header.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await search.fill('TAURI_PREVIEW')
  await expect(page.locator('tbody tr')).toContainText('TAURI_PREVIEW')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.goto('/?surface=system')
  await page.locator('.system-workbench').evaluate(element => { element.style.width = '380px' })
  const details = page.locator('.hardware-group dl')
  await expect.poll(() => details.evaluate(list => getComputedStyle(list).gridTemplateColumns.split(' ').length)).toBe(1)
  const tabs = page.getByRole('tablist')
  const buttons = page.locator('.system-header-actions')
  const tabBounds = await tabs.boundingBox()
  expect((await buttons.boundingBox())!.y).toBeGreaterThanOrEqual(tabBounds!.y + tabBounds!.height)
  await page.getByRole('tab', { name: 'System', exact: true }).press('End')
  await expect(page.getByRole('tab', { name: 'Network' })).toBeFocused()
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeInViewport()
})

test('System Information refreshes its collection time and copies the active tab', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.route('**/src/platform/api/diagnosticsApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const system = diagnosticsApi.system;
      let reads = 0;
      diagnosticsApi.system = async () => {
        reads += 1;
        if (reads === 3) throw new Error('Snapshot unavailable');
        return {
          ...await system(), platform: 'darwin', distribution: 'macOS 26.1', timeZone: 'UTC+08:00',
          collectedAt: reads === 1 ? '2026-12-02T06:23:45Z' : '2026-12-02T06:24:00Z',
          cpuBrand: 'Intel(R) Core(TM) i7 CPU @ 2.40GHz', cpuVendor: 'GenuineIntel',
          totalMemoryBytes: 16 * 2 ** 30, usedMemoryBytes: 12 * 2 ** 30,
          availableMemoryBytes: 6 * 2 ** 30, activeMemoryBytes: 10 * 2 ** 30,
          totalSwapBytes: 2 ** 30, usedSwapBytes: 512 * 2 ** 20,
          hardware: { cpuFamily: '6', cpuModel: '142', baseFrequencyMhz: 2400, maxFrequencyMhz: 4200,
            physicalDisks: [{ device: '/dev/disk0', kind: 'SSD', interface: 'NVMe', vendor: 'Demo',
              model: 'Demo SSD', serial: 'AB****CD', capacityBytes: 2 ** 40 }] },
          disks: [{ name: 'Demo', device: '/dev/disk3s1', mountPoint: '/', fileSystem: 'apfs',
            totalBytes: 2 ** 40, usedBytes: 128 * 2 ** 30, availableBytes: 384 * 2 ** 30 }],
          networkInterfaces: [{ name: 'en0', displayName: 'Wireless AX', kind: 'wireless', status: 'up',
            speedMbps: reads === 1 ? 867 : 1200, mtu: 1500, addresses: ['192.0.2.5', '2001:db8::1'],
            macAddress: '02:00:00:00:00:01', receivedBytes: 1536, transmittedBytes: 512 }]
        };
      };
    ` })
  })

  await page.goto('/?surface=system')
  const timestamp = page.locator('.system-toolbar time')
  const panel = page.getByRole('tabpanel')
  await expect(timestamp).toHaveAttribute('datetime', '2026-12-02T06:23:45Z')
  await expect(panel).toContainText('macOS 26.1')
  await expect(panel).toContainText('Asia/Shanghai')
  const grid = panel.locator('dl')
  await expect.poll(() => grid.evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(' ').length)).toBe(2)
  await page.setViewportSize({ width: 1080, height: 900 })
  await expect.poll(() => grid.evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(' ').length)).toBe(1)

  await page.getByRole('tab', { name: 'Processor' }).click()
  await expect(panel).toContainText('Core™ i7')
  await expect(panel).toContainText('4.2 GHz')
  await page.getByRole('tab', { name: 'Memory' }).click()
  await expect(panel).toContainText('75.0%')
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe([
    '========== Physical Memory ==========', 'Total: 16.00 GB', 'Used: 12.00 GB', 'Available: 6.00 GB',
    'Active: 10.00 GB', 'Usage: 75.0%', 'Swap total: 1.00 GB', 'Swap used: 512.00 MB', ''
  ].join('\n'))
  const storage = page.getByRole('tab', { name: 'Storage' })
  await storage.click()
  await expect(panel.getByRole('heading')).toHaveText(['Demo SSD', '/'])
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe([
    '========== Demo SSD ==========', 'Device: /dev/disk0', 'Type: SSD', 'Interface: NVMe', 'Vendor: Demo',
    'Model: Demo SSD', 'Serial: AB****CD', 'Capacity: 1.00 TB', '',
    '========== / ==========', 'Filesystem: /dev/disk3s1', 'Type: apfs', 'Total: 1.00 TB',
    'Used: 128.00 GB', 'Available: 384.00 GB', 'Usage: 25.0%', ''
  ].join('\n'))

  await storage.press('End')
  const network = page.getByRole('tab', { name: 'Network' })
  await expect(network).toBeFocused()
  await expect(panel).toContainText('867 Mbps')
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe([
    '========== Wireless AX ==========', 'Interface: en0', 'Type: wireless', 'IPv4: 192.0.2.5', 'IPv6: 2001:db8::1',
    'MAC: 02:00:00:00:00:01', 'MTU: 1500', 'Speed: 867 Mbps', 'Status: up', 'Received: 1.50 KB', 'Sent: 512.00 B', ''
  ].join('\n'))

  const refresh = page.getByRole('button', { name: 'Refresh', exact: true })
  await refresh.click()
  await expect(network).toHaveAttribute('aria-selected', 'true')
  await expect(panel).toContainText('1200 Mbps')
  await expect(timestamp).toHaveAttribute('datetime', '2026-12-02T06:24:00Z')
  const bounds = await panel.boundingBox()
  await refresh.click()
  await expect(page.getByRole('alert')).toContainText('Snapshot unavailable')
  expect(await panel.boundingBox()).toEqual(bounds)
  await expect(panel).toContainText('1200 Mbps')
  await expect(timestamp).toHaveAttribute('datetime', '2026-12-02T06:24:00Z')
  await refresh.click()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('Network settings save proxy details on blur and clamp timeouts immediately', async ({ page }) => {
  await page.goto('/')
  const settings = page.locator('.settings-page')
  const openNetwork = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'Network', exact: true }).click()
  }
  await openNetwork()
  const proxy = settings.getByRole('switch', { name: 'Use HTTP proxy' })
  const host = settings.getByRole('textbox', { name: 'Host', exact: true })
  const port = settings.getByRole('textbox', { name: 'Port', exact: true })
  const username = settings.getByRole('textbox', { name: 'Username', exact: true })
  await expect(host).toBeDisabled()
  await proxy.click()
  await expect(host).toBeEnabled()
  await host.fill('  proxy.example.test  ')
  const storedHost = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings') || '{}').network?.proxyHost)
  expect(await storedHost()).toBe('')
  await host.press('Enter')
  await expect(host).toHaveValue('proxy.example.test')
  await expect.poll(storedHost).toBe('proxy.example.test')
  await port.fill('8080')
  await username.fill('proxy-user')

  const request = settings.getByRole('spinbutton', { name: 'HTTP request timeout (ms)' })
  const translation = settings.getByRole('spinbutton', { name: 'Translation timeout (ms)' })
  await request.fill('200000')
  await expect(request).toHaveValue('120000')
  await translation.fill('200')
  await expect(translation).toHaveValue('1000')
  await expect(settings.getByRole('button', { name: 'Save settings' })).toHaveCount(0)

  await page.reload()
  await openNetwork()
  await expect(proxy).toBeChecked()
  await expect(host).toHaveValue('proxy.example.test')
  await expect(port).toHaveValue('8080')
  await expect(username).toHaveValue('proxy-user')
  await expect(request).toHaveValue('120000')
  await expect(translation).toHaveValue('1000')
})

test('Proxy passwords use the dedicated save and clear actions', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.locator('.settings-page')
  await settings.getByRole('button', { name: 'Network', exact: true }).click()
  const proxy = settings.getByRole('switch', { name: 'Use HTTP proxy' })
  const password = settings.locator('input[aria-label="Password"]')
  const save = settings.getByRole('button', { name: 'Save', exact: true })
  const clear = settings.getByRole('button', { name: 'Clear', exact: true })
  await expect(password).toBeDisabled()
  await proxy.click()
  await expect(save).toBeDisabled()
  await password.fill('preview-only-password')
  await expect(settings.getByRole('button', { name: 'Save settings' })).toHaveCount(0)
  await save.click()
  await expect(settings.getByRole('status')).toHaveText('Proxy password saved')
  await expect(password).toHaveValue('')
  await expect(password).toHaveAttribute('placeholder', 'Stored securely')
  const storedSettings = await page.evaluate(() => localStorage.getItem('mootool-next-tauri:settings'))
  expect(storedSettings).not.toContain('preview-only-password')
  expect(JSON.parse(storedSettings || '{}').network).not.toHaveProperty('proxyPassword')

  await proxy.click()
  await expect(password).toBeDisabled()
  await clear.click()
  await expect(settings.getByRole('status')).toHaveText('Proxy password cleared')
  await expect(password).toHaveAttribute('placeholder', '')
  await expect(clear).toHaveCount(0)
})

test('Vault settings preserve legacy paths and save paths, Git configuration and schedules directly', async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'mootool-next-tauri:settings'
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    if (!saved.vault) localStorage.setItem(key, JSON.stringify({ general: { language: 'en-US' }, vault: { rootDirectory: '/legacy-json' } }))
  })
  await page.goto('/')
  const settings = page.locator('.settings-page')
  const openVault = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'Vault', exact: true }).click()
  }
  await openVault()
  const notesPath = settings.getByRole('textbox', { name: 'Quick Note Vault', exact: true })
  const jsonPath = settings.getByRole('textbox', { name: 'JSON Vault', exact: true })
  const remote = settings.getByRole('textbox', { name: 'Remote repository', exact: true })
  const username = settings.getByRole('textbox', { name: 'Git username', exact: true })
  const idle = settings.getByRole('spinbutton', { name: 'Checkpoint after editing idle (seconds)' })
  const pull = settings.getByRole('spinbutton', { name: 'Auto-pull interval (minutes)' })
  const autoCommit = settings.getByRole('switch', { name: 'Create Git checkpoints automatically' })
  const storedVault = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings') || '{}').vault)

  await expect(jsonPath).toHaveValue('/legacy-json')
  await notesPath.fill('  /notes-vault  ')
  await notesPath.press('Enter')
  await expect.poll(storedVault).toMatchObject({ quickNotePath: '/notes-vault', rootDirectory: '/legacy-json' })
  await jsonPath.fill('')
  await jsonPath.press('Enter')
  await expect.poll(storedVault).toMatchObject({ jsonPath: '', rootDirectory: null })
  await jsonPath.fill('/custom-json')
  await remote.fill('  https://example.test/vault.git  ')
  await username.fill('test-user')
  await idle.fill('2')
  await pull.fill('1500')
  await autoCommit.click()
  await expect(idle).toHaveValue('5')
  await expect(pull).toHaveValue('1440')
  await expect(autoCommit).not.toBeChecked()
  await expect(settings.getByRole('button', { name: 'Save settings' })).toHaveCount(0)

  await page.reload()
  await openVault()
  await expect(jsonPath).toHaveValue('/custom-json')
  await expect(notesPath).toHaveValue('/notes-vault')
  await expect(remote).toHaveValue('https://example.test/vault.git')
  await expect(username).toHaveValue('test-user')
  await expect(idle).toHaveValue('5')
  await expect(pull).toHaveValue('1440')
  await expect(autoCommit).not.toBeChecked()

  const token = settings.locator('input[aria-label="Git personal token"]')
  await token.fill('preview-vault-token')
  await token.press('Enter')
  await expect(settings.getByRole('status')).toHaveText('Git token saved')
  await expect(token).toHaveAttribute('placeholder', 'Stored securely')
  const settingsJson = await page.evaluate(() => localStorage.getItem('mootool-next-tauri:settings'))
  expect(settingsJson).not.toContain('preview-vault-token')
  await settings.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(settings.getByRole('status')).toHaveText('Git token cleared')
})

test.describe('JSON background processing and dialogs', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/src/platform/api/vaultApi.ts', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        vaultApi.snapshot = async () => ({
          ...browserSnapshot, rootPath: '/json-worker-fixture',
          files: [{ relativePath: 'sample.json', sizeBytes: 19, modifiedAt: 1 }]
        });
        let sample = sessionStorage.getItem('sample.json') ?? '{"item":{"count":3}}';
        vaultApi.read = async () => ({
          relativePath: 'sample.json', content: sample, fingerprint: sample, modifiedAt: 1
        });
        vaultApi.save = async ({ content, expectedFingerprint }) => {
          if (expectedFingerprint !== sample) throw new Error('File conflict');
          sample = content;
          sessionStorage.setItem('sample.json', content);
          return vaultApi.read();
        };
      ` })
    })
  })

  test('JSON applies the selected font to the live editor and keeps it after reload', async ({ page }) => {
    await page.goto('/?surface=json')
    const scroller = page.locator('.json-editor .cm-scroller')
    const font = page.locator('.json-toolbar .editor-font-select')
    await expect(scroller).toHaveCSS('font-family', /^ui-monospace,/)
    await font.selectOption('Georgia')
    await expect(scroller).toHaveCSS('font-family', /^Georgia,/)
    await expect(scroller.locator('.cm-line')).toHaveText('{"item":{"count":3}}')
    await page.reload()
    await expect(font).toHaveValue('Georgia')
    await expect(scroller).toHaveCSS('font-family', /^Georgia,/)
  })

  test('workspace routes find, replace and save to the active editor only', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'Keep.md', relativePath: 'Keep.md', title: 'Keep', content: 'keep me', syntax: 'text/markdown', createdAt: 1, updatedAt: 1
    }])))
    await page.goto('/')
    const nav = page.locator('.tool-nav')
    const note = page.locator('.quick-note-content .cm-content')
    const json = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    const findNote = page.locator('.quick-note-find')
    const findJson = page.locator('.json-find')
    const open = (name: string) => nav.getByRole('button', { name, exact: true }).click()
    await open('Quick Note')
    await expect(note).toHaveText('keep me')
    await open('JSON')
    await expect(json).toHaveText('{"item":{"count":3}}')
    await json.press('ControlOrMeta+f')
    await expect(findJson.getByRole('textbox', { name: 'Find', exact: true })).toBeFocused()
    await expect(findNote).toHaveCount(0)
    await json.press('Escape')
    await expect(findJson).toHaveCount(0)
    const intercepted = (key: string) => page.evaluate(key => !window.dispatchEvent(
      new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true })
    ), key)
    expect(await intercepted('s')).toBe(false)
    await open('Quick Note')
    await note.press('ControlOrMeta+r')
    await expect(findNote.getByRole('textbox', { name: 'Find', exact: true })).toBeFocused()
    await expect(findJson).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(note).toBeFocused()
    await page.getByRole('button', { name: 'New note', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(await intercepted('f')).toBe(false)
    expect(await intercepted('s')).toBe(false)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.locator('.settings-page')).toBeVisible()
    expect(await intercepted('r')).toBe(false)
    expect(await intercepted('s')).toBe(false)
    await expect(findNote).toHaveCount(0)
    await expect(findJson).toHaveCount(0)
  })

  test('JSON saves a replacement without rewriting mixed line endings in the Vault', async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('sample.json', '{\r\n  "n": 12,\n  "id": 1\r}'))
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor.locator('.cm-line')).toHaveText(['{', '  "n": 12,', '  "id": 1', '}'])
    await editor.press('ControlOrMeta+f')
    const bar = page.locator('.json-find')
    await bar.getByRole('textbox', { name: 'Find', exact: true }).fill('12')
    await bar.getByRole('textbox', { name: 'Replace with' }).fill('34')
    await bar.getByRole('button', { name: 'Replace all', exact: true }).click()
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('sample.json')))
      .toBe('{\r\n  "n": 34,\n  "id": 1\r}')
  })

  test('JSON regex highlights agree with document matches and replacements', async ({ page }) => {
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor).toHaveText('{"item":{"count":3}}')
    await editor.fill('id:12;\nid:34;')
    await editor.press('ControlOrMeta+f')
    const bar = page.locator('.json-find')
    const find = bar.getByRole('textbox', { name: 'Find', exact: true })
    const marks = editor.locator('.cm-searchMatch')
    await bar.getByRole('checkbox', { name: 'Use regex' }).check()
    await find.fill('(?=id)')
    await expect(bar).toContainText('Found: 0')
    await expect(marks).toHaveCount(0)
    await find.fill('^id')
    await expect(bar).toContainText('Found: 1')
    await expect(marks).toHaveText(['id'])
    await find.fill('12;\\nid:34')
    await expect(bar).toContainText('Found: 1')
    await expect(marks).toHaveText(['12;', 'id:34'])
    await find.fill('(?<=id:)(?<number>\\d+)(?=;)')
    await expect(bar).toContainText('Found: 2')
    await expect(marks).toHaveText(['12', '34'])
    await bar.getByRole('textbox', { name: 'Replace with' }).fill('[$<number>]')
    await bar.getByRole('button', { name: 'Replace all', exact: true }).click()
    await expect(editor.locator('.cm-line')).toHaveText(['id:[12];', 'id:[34];'])
    await expect(marks).toHaveCount(0)
  })

  test('JSON regex replacement uses the rendered newline length when selecting the next match', async ({ page }) => {
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor).toHaveText('{"item":{"count":3}}')
    await editor.fill('a,a,a')
    await editor.press('Home')
    await editor.press('ControlOrMeta+f')
    const bar = page.locator('.json-find')
    await bar.getByRole('checkbox', { name: 'Use regex' }).check()
    await bar.getByRole('textbox', { name: 'Find', exact: true }).fill(',')
    const replacement = bar.getByRole('textbox', { name: 'Replace with' })
    await replacement.fill('\\r\\n')
    await replacement.press('Enter')
    await expect(editor.locator('.cm-line')).toHaveText(['a', 'a,a'])
    await replacement.press('Escape')
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(',')
    await editor.press('ControlOrMeta+z')
    await expect(editor).toHaveText('a,a,a')
  })

  test('JSON formatting shortcuts use the toolbar format and preserve undo', async ({ page }) => {
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    const original = '{"item":{"count":3}}'
    await expect(editor).toHaveText(original)
    for (const shortcut of ['Control+Shift+f', 'Meta+Shift+f', 'Meta+Alt+l']) {
      await editor.press(shortcut)
      await expect(editor.locator('.cm-line')).toHaveText(['{', '"item": {', '"count": 3', '}', '}'])
      await editor.press('ControlOrMeta+z')
      await expect(editor).toHaveText(original)
    }
    await editor.press('ControlOrMeta+f')
    await expect(page.locator('.json-find input').first()).toBeFocused()
  })

  test('JSON overlay limits the default sidebar but keeps a manual resize', async ({ page }) => {
    await page.setViewportSize({ width: 1080, height: 760 })
    await page.goto('/?surface=json')
    const toggle = page.locator('.json-toolbar').getByRole('button', { name: 'More tools' })
    const vault = page.locator('.json-vault')
    await toggle.click()
    await expect(vault).toHaveCSS('width', '190px')
    const divider = page.locator('.json-workbench__content').getByRole('separator')
    await divider.press('ArrowRight')
    await expect.poll(async () => (await vault.boundingBox())!.width).toBeCloseTo(206, 0)
    await page.locator('.json-inspector input').first().press('Escape')
    await expect(page.locator('.json-inspector')).toHaveCount(0)
    await toggle.click()
    await expect.poll(async () => (await vault.boundingBox())!.width).toBeCloseTo(206, 0)
  })

  test('JSON resizes the docked inspector and keeps undo when opening it in a compact window', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 920 })
    await page.goto('/')
    await page.getByRole('button', { name: 'Collapse sidebar' }).click()
    await page.locator('.tool-nav').getByRole('button', { name: 'JSON', exact: true }).click()
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor).toHaveText('{"item":{"count":3}}')
    await editor.fill('{"draft":true}')
    await editor.evaluate((element) => { element.dataset.originalEditor = 'true' })

    const layout = page.locator('.json-workbench__content')
    const vault = layout.locator('.json-vault')
    const inspector = layout.locator('.json-inspector')
    const toggle = page.getByRole('button', { name: 'More tools', exact: true })
    const divider = layout.getByRole('separator', { name: 'Resize panels' })
    await toggle.click()
    await expect(divider).toHaveCount(2)
    const toolbar = layout.locator('.json-editor-card > .json-toolbar')
    const bounds = (await toolbar.boundingBox())!
    expect(bounds.y).toBe((await vault.boundingBox())!.y)
    expect(bounds.y).toBe((await inspector.boundingBox())!.y)
    expect(bounds.height).toBeLessThanOrEqual(52)
    expect(await toolbar.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
    const leftWidth = (await vault.boundingBox())!.width
    const initialWidth = (await inspector.boundingBox())!.width
    await movePaneDivider(page, divider.last(), -60)
    await expect.poll(async () => (await inspector.boundingBox())!.width).toBeGreaterThan(initialWidth + 50)
    expect((await vault.boundingBox())!.width).toBeCloseTo(leftWidth, 0)

    await toggle.click()
    await page.setViewportSize({ width: 760, height: 560 })
    const center = layout.locator('.json-editor-card')
    const widthWithoutInspector = (await center.boundingBox())!.width
    await toggle.click()
    await expect(inspector).toHaveCSS('position', 'absolute')
    await expect(divider).toHaveCount(1)
    expect((await center.boundingBox())!.width).toBeCloseTo(widthWithoutInspector, 0)
    await inspector.getByLabel('Sort object keys', { exact: true }).check()
    await expect(inspector.getByLabel('Check duplicate keys before formatting', { exact: true })).toBeChecked()
    await expect(editor).toHaveText('{"draft":true}')
    await inspector.getByRole('textbox', { name: 'JSONPath' }).press('Escape')
    await expect(inspector).toHaveCount(0)
    await expect(toggle).toBeFocused()
    await expect(editor).toHaveAttribute('data-original-editor', 'true')
    await editor.press('ControlOrMeta+z')
    await expect(editor).toHaveText('{"item":{"count":3}}')
  })

  test('JSON keeps search focus while navigating and replaces the selected occurrence', async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 620 })
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor).toHaveText('{"item":{"count":3}}')
    await editor.fill('["item","item","other"]')
    await editor.press('Home')
    const toolbar = page.locator('.json-toolbar')
    expect(await toolbar.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
    await toolbar.getByRole('button', { name: 'Find', exact: true }).click()
    const bar = page.locator('.json-find')
    const find = bar.getByRole('textbox', { name: 'Find', exact: true })
    await expect(find).toBeFocused()
    await find.fill('item')
    await expect(bar.getByText('Found: 2')).toBeVisible()
    await find.press('Enter')
    await find.press('ArrowDown')
    await find.press('ArrowUp')
    await expect(find).toBeFocused()
    const replace = bar.getByRole('textbox', { name: 'Replace with' })
    await replace.fill('changed')
    await replace.press('Enter')
    await expect(editor).toHaveText('["changed","item","other"]')
    await expect(bar.getByText('Replaced: 1')).toBeVisible()
    await replace.press('Escape')
    await expect(bar).toHaveCount(0)
    await expect(editor).toBeFocused()
    await editor.press('ControlOrMeta+z')
    await expect(editor).toHaveText('["item","item","other"]')
  })

  test('JSON paste uses the current format options and undoes as one edit', async ({ page }) => {
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor).toHaveText('{"item":{"count":3}}')
    await page.getByRole('button', { name: 'More tools', exact: true }).click()
    await page.getByRole('combobox', { name: 'Indent spaces', exact: true }).selectOption('4')
    await page.getByLabel('Sort object keys', { exact: true }).check()
    await page.getByLabel('Ignore case when sorting and checking duplicates', { exact: true }).check()

    await editor.fill('{"z":9,"a":0}')
    await editor.press('End')
    await editor.press('ArrowLeft')
    await editor.press('Shift+ArrowLeft')
    await pasteIntoEditor(editor, '1')
    await expect.poll(() => editor.innerText()).toBe('{\n    "a": 1,\n    "z": 9\n}')
    await editor.press('ControlOrMeta+z')
    await expect(editor).toHaveText('{"z":9,"a":0}')

    const duplicateKeys = '{"name":1,"Name":2}'
    await editor.press('ControlOrMeta+A')
    await pasteIntoEditor(editor, duplicateKeys)
    await expect(editor).toHaveText(duplicateKeys)
    await page.getByLabel('Check duplicate keys before formatting', { exact: true }).uncheck()
    await editor.press('ControlOrMeta+A')
    await pasteIntoEditor(editor, duplicateKeys)
    await expect.poll(() => editor.innerText()).toBe('{\n    "name": 1,\n    "Name": 2\n}')
    await editor.press('ControlOrMeta+A')
    await pasteIntoEditor(editor, '{"unfinished":')
    await expect(editor).toHaveText('{"unfinished":')
    await expect(page.locator('.json-statusbar--error')).toBeVisible()
  })

  test('background validation uses a worker and formatting stops on cancellation or editing', async ({ page }) => {
    await page.addInitScript(() => {
      const RealWorker = window.Worker
      let cancelled = 0
      window.Worker = class extends RealWorker {
        private delayed = false

        postMessage(task: { kind?: string; input?: string }): void {
          if (task.kind === 'inspect' && (task.input?.length ?? 0) > 50_000) {
            document.documentElement.dataset.jsonLargeWorker = 'true'
          }
          if (task.kind === 'format' && task.input?.includes('"hold"')) {
            this.delayed = true
            return
          }
          super.postMessage(task)
        }

        terminate(): void {
          if (this.delayed) document.documentElement.dataset.jsonTasksCancelled = String(++cancelled)
          super.terminate()
        }
      }
    })
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    const format = page.getByRole('button', { name: 'Format', exact: true })
    const cancel = page.getByRole('button', { name: 'Cancel processing' })
    const status = page.locator('.json-statusbar__validation')
    await expect(editor).toHaveText('{"item":{"count":3}}')
    await editor.fill(JSON.stringify({ payload: 'x'.repeat(51_000) }))
    await expect(page.locator('html')).toHaveAttribute('data-json-large-worker', 'true')
    await expect(status).toContainText('Valid JSON · Object')

    const heldInput = '{"hold":[1,2]}'
    await editor.fill(heldInput)
    await format.click()
    await cancel.click()
    await expect(page.locator('html')).toHaveAttribute('data-json-tasks-cancelled', '1')
    await expect(editor).toHaveText(heldInput)
    await format.click()
    await expect(cancel).toBeVisible()
    await editor.fill('{"fresh":4}')
    await expect(cancel).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('data-json-tasks-cancelled', '2')
    await expect(editor).toHaveText('{"fresh":4}')
    const history = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool.func-history.v1') || '[]'))
    expect(await history()).toEqual([])
    await format.click()
    await expect(editor.locator('.cm-line')).toHaveText(['{', '"fresh": 4', '}'])
    await expect.poll(history).toEqual([expect.objectContaining({ funcType: 'json', inputText: '{"fresh":4}', outputText: '{\n  "fresh": 4\n}' })])
  })

  test('JSON Path reaches the last row of a large document and keeps the full selected value', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 820 })
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor).toHaveText('{"item":{"count":3}}')
    const value = 'x'.repeat(2300) + ' complete'
    const input = { items: Array.from({ length: 5100 }, (_, i) => i), 'tags[0]': value }
    const path = '$["tags[0]"]'
    await editor.fill(JSON.stringify(input))
    await page.locator('.json-toolbar').getByRole('button', { name: 'More tools' }).click()
    const field = page.getByRole('textbox', { name: 'JSONPath' })
    const open = page.getByRole('button', { name: 'Visual picker' })
    await open.click()
    const dialog = page.getByRole('dialog', { name: 'Select JSON Path' })
    const list = dialog.locator('.json-path-picker-list')
    const preview = dialog.locator('.json-path-picker-preview')
    const selected = list.locator('[aria-pressed=true]')
    await expect(selected).toBeFocused()
    expect((await dialog.boundingBox())!.width).toBe(760)
    expect((await list.boundingBox())!.y).toBe((await preview.boundingBox())!.y)
    expect((await list.boundingBox())!.x).toBeLessThan((await preview.boundingBox())!.x)
    expect(await list.getByRole('button').count()).toBeLessThan(50)
    expect(await preview.locator('pre').textContent()).toBe(JSON.stringify(input, null, 2))
    await page.keyboard.press('End')
    await expect(preview.locator('code')).toHaveText(path)
    await expect(preview.locator('pre')).toHaveText(value)
    await expect(selected).toBeInViewport()
    await page.keyboard.press('ArrowUp')
    await expect(preview.locator('code')).toHaveText('$.items[5099]')
    await expect(preview.locator('pre')).toHaveText('5099')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(field).toHaveValue(path)
    await expect(open).toBeFocused()
    await field.press('Enter')
    const result = page.getByRole('dialog', { name: 'JSON Path' })
    await expect(result.getByRole('textbox', { name: 'Output' })).toHaveValue(JSON.stringify(value))
    await page.keyboard.press('Escape')

    await open.click()
    await expect(selected).toBeFocused()
    await expect(selected).toBeInViewport()
    await expect(preview.locator('code')).toHaveText(path)
    await page.setViewportSize({ width: 480, height: 550 })
    expect((await list.boundingBox())!.y).toBeLessThan((await preview.boundingBox())!.y)
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    await page.keyboard.press('Home')
    await expect(preview.locator('code')).toHaveText('$')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(field).toHaveValue(path)
    await expect(open).toBeFocused()
    await page.keyboard.press('Escape')
    // CodeMirror only mounts the visible portion of long lines.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async (value: string) => sessionStorage.setItem('copied-json', value)
      } })
    })
    await page.locator('.json-toolbar').getByRole('button', { name: 'Copy', exact: true }).click()
    expect(await page.evaluate(() => sessionStorage.getItem('copied-json'))).toBe(JSON.stringify(input))
  })

  test('input and result dialogs keep the draft until applied and the path picker restores focus', async ({ page }) => {
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor).toHaveText('{"item":{"count":3}}')
    await page.locator('.json-toolbar').getByRole('button', { name: 'More tools' }).click()
    const inspector = page.locator('.json-inspector')
    await expect(inspector.getByRole('heading')).toHaveText(['Format options', 'Convert', 'JSON Path', 'Result'])
    const conversions = inspector.locator('.inspector-action-grid button')
    await expect(conversions).toHaveText([
      'JSON to XML', 'XML to JSON', 'JavaBean to JSON', 'JSON to JavaBean', 'Swap Key / Value',
      'Escape JSON string', 'Unescape JSON string', 'Escape text', 'Unescape text'
    ])
    const columns = await conversions.evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().left))
    expect(new Set(columns).size).toBe(2)
    expect(columns[0]).toBeLessThan(columns[1])
    await page.getByRole('button', { name: 'JSON to XML', exact: true }).click()
    const xml = page.getByRole('dialog', { name: 'JSON to XML' })
    await expect(xml.getByRole('button', { name: 'Copy', exact: true })).toBeFocused()
    expect((await xml.boundingBox())!.width).toBe(640)
    expect((await xml.locator('textarea').boundingBox())!.height).toBeGreaterThanOrEqual(330)
    await expect(xml.getByRole('textbox', { name: 'Output' })).toHaveValue(/<count>3<\/count>/u)
    await page.keyboard.press('Escape')
    await expect(xml).toHaveCount(0)
    await expect(editor).toHaveText('{"item":{"count":3}}')

    await page.getByRole('button', { name: 'JavaBean to JSON', exact: true }).click()
    const bean = page.getByRole('dialog', { name: 'JavaBean to JSON' })
    const conversionInput = bean.getByRole('textbox', { name: 'Input' })
    await expect(conversionInput).toBeFocused()
    expect((await bean.boundingBox())!.width).toBe(640)
    await conversionInput.fill('class Bad {}')
    await bean.getByRole('button', { name: 'Convert', exact: true }).click()
    await expect(bean.getByRole('alert')).toHaveText('No convertible Java fields were found')
    await expect(conversionInput).toHaveValue('class Bad {}')
    await conversionInput.fill('class Sample { private int count; }')
    await bean.getByRole('button', { name: 'Convert', exact: true }).click()
    await expect(bean).toHaveCount(0)
    await expect(editor.locator('.cm-line')).toHaveText(['{', '"count": 0', '}'])

    const selectPath = page.getByRole('button', { name: 'Visual picker' })
    await selectPath.click()
    const picker = page.getByRole('dialog', { name: 'Select JSON Path' })
    await picker.getByRole('button', { name: /count.*\$\.count/ }).click()
    await expect(picker.locator('pre')).toHaveText('0')
    await picker.getByRole('button', { name: 'Use this path' }).click()
    await expect(selectPath).toBeFocused()
    await expect(page.getByRole('textbox', { name: 'JSONPath' })).toHaveValue('$.count')
    await page.getByRole('button', { name: 'Query', exact: true }).click()
    const result = page.getByRole('dialog', { name: 'JSON Path' })
    await expect(result.getByRole('textbox', { name: 'Output' })).toHaveValue('0')
    await result.getByRole('button', { name: 'Use output' }).click()
    await expect(editor).toHaveText('0')
  })
})

for (const fixture of [
  { action: 'New snippet', name: 'snippet.json', content: '{\n\n}' },
  { action: 'Create from example', name: 'example.json', content: JSON.stringify({ name: 'MooTool', tools: ['JSON', 'PDF'], local: true }, null, 2) },
  { action: 'Import file', name: 'from-disk.json', content: '\uFEFF{\r\n  "large": 9007199254740993,\r\n  "large":\r\n' }
]) {
  test(`JSON empty workspace supports ${fixture.action}`, async ({ page }) => {
    if (fixture.action === 'New snippet') await page.setViewportSize({ width: 760, height: 560 })
    await page.route(/\/src\/platform\/api\/vaultApi\.ts(?:\?|$)/, async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        const files = new Map();
        vaultApi.snapshot = async () => ({ ...browserSnapshot, rootPath: '/fixtures/json-empty',
          files: [...files.entries()].map(([relativePath, content]) => ({ relativePath, sizeBytes: content.length, modifiedAt: 1 })) });
        vaultApi.read = async relativePath => ({ relativePath, content: files.get(relativePath), fingerprint: relativePath, modifiedAt: 1 });
        vaultApi.save = async request => {
          const expectedFingerprint = files.has(request.relativePath) ? request.relativePath : null;
          if (request.rootDirectory !== '/fixtures/json-empty' || request.expectedFingerprint !== expectedFingerprint) {
            throw new Error('Unexpected Vault write');
          }
          files.set(request.relativePath, request.content);
          sessionStorage.setItem('test-json-vault-write', JSON.stringify(request));
          return vaultApi.read(request.relativePath);
        };
      ` })
    })
    await page.goto('/?surface=json')
    const empty = page.locator('.json-empty-state')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(empty.getByRole('heading')).toHaveText('Start with a JSON snippet')
    await expect(editor).toHaveCount(0)
    await expect(empty.getByRole('button', { name: 'Create from example', exact: true })).toBeInViewport({ ratio: 1 })
    const open = empty.getByRole('button', { name: fixture.action, exact: true })
    if (fixture.action === 'Import file') {
      const chooser = page.waitForEvent('filechooser')
      await open.click()
      await (await chooser).setFiles({ name: fixture.name, mimeType: 'application/json', buffer: Buffer.from(fixture.content) })
    } else {
      await open.click()
    }
    const prompt = page.getByRole('dialog', { name: 'New snippet' })
    const filename = prompt.getByRole('textbox')
    await expect(filename).toHaveValue(fixture.name)
    expect(await page.evaluate(() => sessionStorage.getItem('test-json-vault-write'))).toBeNull()
    await filename.press('Enter')
    await expect(empty).toHaveCount(0)
    await expect(page.locator('.json-vault__file--active')).toHaveAttribute('data-path', fixture.name)
    await expect(editor).toBeFocused()
    const save = page.locator('.json-vault__actions').getByRole('button', { name: 'Save snippet', exact: true })
    await expect(save).toBeDisabled()
    const write = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-json-vault-write')!))
    expect(write.content).toBe(fixture.content)

    if (fixture.action === 'Import file') {
      await editor.fill('{\n  "unfinished":')
      await expect(page.locator('.json-statusbar--error')).toBeVisible()
      await save.click()
      await expect(save).toBeDisabled()
      const updated = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-json-vault-write')!))
      expect(updated.content).toBe('{\r\n  "unfinished":')
      await expect(page.locator('.json-statusbar--error')).toBeVisible()
    }
  })
}

test('JSON keeps an imported draft when connecting the first Vault and cancelling Save to Vault', async ({ page }) => {
  await page.route('**/src/platform/api/vaultApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      let rootPath = null;
      const files = new Map([['existing.json', '{"saved":true}']]);
      vaultApi.chooseRootDirectory = async () => '/fixtures/new-vault';
      vaultApi.configure = async root => { rootPath = root; return vaultApi.snapshot(); };
      vaultApi.snapshot = async () => ({ ...browserSnapshot, rootPath, files: rootPath
        ? [...files.keys()].map(relativePath => ({ relativePath, sizeBytes: 14, modifiedAt: 1 })) : [] });
      vaultApi.read = async relativePath => ({ relativePath, content: files.get(relativePath), fingerprint: relativePath, modifiedAt: 1 });
      vaultApi.save = async ({ relativePath, content, rootDirectory }) => {
        if (rootDirectory !== rootPath || files.has(relativePath)) throw new Error('Unexpected write');
        files.set(relativePath, content);
        return vaultApi.read(relativePath);
      };
    ` })
  })
  await page.goto('/?surface=json')
  const toolbar = page.locator('.json-toolbar')
  const editor = page.locator('.json-editor .cm-content')
  const chooser = page.waitForEvent('filechooser')
  await toolbar.getByRole('button', { name: 'Import', exact: true }).click()
  const draft = '{"draft":9007199254740993}'
  const picker = await chooser
  expect(await picker.element().getAttribute('accept')).toBe('.json')
  await picker.setFiles({ name: 'draft.json', mimeType: 'application/json', buffer: Buffer.from(draft) })
  await expect(editor).toHaveText(draft)
  await toolbar.getByRole('button', { name: 'More tools' }).click()
  await expect(page.getByRole('button', { name: 'JSON to XML' })).toBeVisible()
  const save = toolbar.getByRole('button', { name: 'Save to Vault' })
  await save.click()
  const prompt = page.getByRole('dialog', { name: 'New snippet' })
  await expect(prompt).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(prompt).toHaveCount(0)
  await expect(editor).toHaveText(draft)
  await expect(page.locator('.json-vault__file--active')).toHaveCount(0)
  await save.click()
  await prompt.getByRole('textbox').fill('draft.json')
  await prompt.getByRole('button', { name: 'Create' }).click()
  await expect(page.locator('.json-vault__file--active')).toHaveAttribute('data-path', 'draft.json')
  await expect(save).toHaveCount(0)
  await page.locator('[data-path="existing.json"]').click()
  await expect(editor).toHaveText('{"saved":true}')
  await page.locator('[data-path="draft.json"]').click()
  await expect(editor).toHaveText(draft)
  const download = page.waitForEvent('download')
  await toolbar.getByRole('button', { name: 'Export', exact: true }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('mootool.json')
  expect(await readFile(await file.path(), 'utf8')).toBe(draft)
  const nextImport = page.waitForEvent('filechooser')
  await toolbar.getByRole('button', { name: 'Import', exact: true }).click()
  const nextPicker = await nextImport
  expect(await nextPicker.element().getAttribute('accept')).toBe('.json')
  await page.locator('[data-path="existing.json"]').click()
  await expect(editor).toHaveText('{"saved":true}')
  await nextPicker.setFiles({ name: 'late.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await expect(page.getByText(/The document changed while choosing a file/)).toBeVisible()
  await expect(editor).toHaveText('{"saved":true}')
})

test('JSON autosave serializes edits, blocks a failed switch and retries with the latest fingerprint', async ({ page }) => {
  await page.route('**/src/platform/api/vaultApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const rootPath = '/fixtures/idle';
      const files = new Map([['first.json', '{}'], ['second.json', '{"other":1}']]);
      const writes = [];
      vaultApi.snapshot = async () => {
        if (sessionStorage.getItem('delay-snapshot')) {
          sessionStorage.removeItem('delay-snapshot');
          await new Promise(resolve => window.addEventListener('release-snapshot', resolve, { once: true }));
        }
        return { ...browserSnapshot, rootPath,
          files: [...files.keys()].map(relativePath => ({ relativePath, sizeBytes: 12, modifiedAt: 1 })) };
      };
      vaultApi.read = async relativePath => ({ relativePath, content: files.get(relativePath), fingerprint: files.get(relativePath), modifiedAt: 1 });
      vaultApi.save = async ({ relativePath, content, expectedFingerprint, rootDirectory }) => {
        writes.push([relativePath, content, expectedFingerprint]);
        sessionStorage.setItem('json-writes', JSON.stringify(writes));
        if (writes.length === 1) await new Promise(resolve => window.addEventListener('release-save', resolve, { once: true }));
        if (sessionStorage.getItem('reject-save')) throw new Error('Cannot write snippet');
        if (rootDirectory !== rootPath || files.get(relativePath) !== expectedFingerprint) throw new Error('Stale write');
        files.set(relativePath, content);
        return vaultApi.read(relativePath);
      };
    ` })
  })
  await page.goto('/?surface=json')
  const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
  const writes = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('json-writes') ?? '[]'))
  const active = page.locator('.json-vault__file--active')
  const other = page.locator('[data-path="second.json"]')
  const save = page.getByRole('button', { name: 'Save snippet' })
  await expect(editor).toHaveText('{}')
  await editor.fill('{"version":1}')
  await expect.poll(writes).toEqual([['first.json', '{"version":1}', '{}']])
  await editor.fill('{"version":2}')
  await editor.fill('{"version":3}')
  await page.evaluate(() => window.dispatchEvent(new Event('release-save')))
  await expect.poll(writes).toEqual([
    ['first.json', '{"version":1}', '{}'],
    ['first.json', '{"version":3}', '{"version":1}']
  ])
  await expect(page.locator('.json-vault__dirty')).toHaveCount(0)
  await expect(editor).toHaveText('{"version":3}')

  await page.evaluate(() => sessionStorage.setItem('reject-save', 'true'))
  await editor.fill('{"unfinished":')
  await expect.poll(writes).toHaveLength(3)
  await expect(save).toBeEnabled()
  await other.click()
  await expect.poll(writes).toHaveLength(4)
  await expect(active).toHaveAttribute('data-path', 'first.json')
  await expect(active).toHaveAttribute('aria-selected', 'true')
  await expect(editor).toHaveText('{"unfinished":')
  await expect(save).toBeEnabled()
  await page.evaluate(() => sessionStorage.removeItem('reject-save'))
  await editor.press('ControlOrMeta+s')
  await expect(save).toBeDisabled()
  await expect.poll(writes).toHaveLength(5)
  await editor.fill('{"version":4}')
  await other.click()
  await expect(editor).toHaveText('{"other":1}')
  await editor.press('ControlOrMeta+z')
  await expect(editor).toHaveText('{"other":1}')
  expect((await writes()).at(-1)).toEqual(['first.json', '{"version":4}', '{"unfinished":'])
  await page.locator('[data-path="first.json"]').click()
  await expect(editor).toHaveText('{"version":4}')

  await page.evaluate(async path => {
    const { queuePreviewFileImport } = await import(path)
    sessionStorage.setItem('delay-snapshot', 'true')
    queuePreviewFileImport('json', { rootDirectory: '/fixtures/idle', relativePath: 'second.json' })
  }, '/src/platform/api/externalFilesApi.ts')
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('delay-snapshot'))).toBeNull()
  await editor.fill('{"version":5}')
  await page.evaluate(() => window.dispatchEvent(new Event('release-snapshot')))
  await expect(editor).toHaveText('{"other":1}')
  expect((await writes()).at(-1)).toEqual(['first.json', '{"version":5}', '{"version":4}'])
})

test('JSON workspace initializes an empty Vault and restores the current document across switches and deletion', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'en-US' } }))
    localStorage.setItem('mootool-next-tauri:vault-selection:' + JSON.stringify(['json', '/populated-vault']), 'z-selected.json')
  })
  await page.route('**/src/platform/api/vaultApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      let active = '/empty-vault';
      let starterRuns = 0;
      const roots = {
        '/empty-vault': new Map(),
        '/populated-vault': new Map([
          ['a-root.json', '{"root":true}'],
          ...Array.from({ length: 60 }, (_, index) => ['middle-' + index + '.json', '{}']),
          ['folder/first.json', '{"folder":true}'],
          ['z-selected.json', '{"previous":true}']
        ])
      };
      const read = (relativePath) => ({
        relativePath, content: roots[active].get(relativePath), fingerprint: relativePath, modifiedAt: 1
      });
      vaultApi.snapshot = async () => ({
        ...browserSnapshot, rootPath: active, directories: active === '/populated-vault' ? ['folder'] : [],
        files: [...roots[active].keys()].map(relativePath => ({ relativePath, sizeBytes: 12, modifiedAt: 1 }))
      });
      vaultApi.chooseRootDirectory = async () => active === '/empty-vault' ? '/populated-vault' : '/empty-vault';
      vaultApi.configure = async (root) => { active = root; return vaultApi.snapshot(); };
      vaultApi.read = async (relativePath, root) => {
        if ((root && root !== active) || !roots[active].has(relativePath)) throw new Error('Wrong Vault document');
        return read(relativePath);
      };
      vaultApi.ensureWorkspaceDocument = async (root) => {
        if (root !== active || roots[active].size) throw new Error('Unexpected request for a starter document');
        roots[active].set('snippet.json', '{}');
        document.documentElement.dataset.starterRuns = String(++starterRuns);
        return read('snippet.json');
      };
      vaultApi.deleteEntry = async (relativePath) => {
        roots[active].delete(relativePath);
        return { relativePath, recoveryPath: '' };
      };
    ` })
  })
  await page.goto('/?surface=json')
  const editor = page.locator('.json-editor .cm-content')
  const switchVault = page.getByRole('button', { name: 'Switch Vault', exact: true })
  const activeRow = page.locator('.json-vault__file--active')
  await expect(activeRow).toHaveAttribute('data-path', 'snippet.json')
  await expect(editor).toHaveText('{}')
  await expect(editor).toHaveAttribute('contenteditable', 'true')
  await page.locator('.json-vault-more summary').click()
  await switchVault.click()
  await expect(activeRow).toHaveAttribute('data-path', 'z-selected.json')
  await expect(activeRow).toBeInViewport()
  await expect(activeRow).not.toBeFocused()
  await expect(editor).toHaveText('{"previous":true}')
  await page.evaluate(async path => {
    const { queuePreviewFileImport } = await import(path)
    queuePreviewFileImport('json', { rootDirectory: '/other', relativePath: 'a-root.json' })
    queuePreviewFileImport('json', { rootDirectory: '/populated-vault', relativePath: 'z-selected.json' })
  }, '/src/platform/api/externalFilesApi.ts')
  await expect.poll(() => page.evaluate(() => localStorage.getItem(
    'mootool-next-tauri:vault-selection:' + JSON.stringify(['json', '/other'])
  ))).toBe('a-root.json')
  await expect(activeRow).toHaveAttribute('data-path', 'z-selected.json')
  await activeRow.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete snippet', exact: true }).click()
  const confirmation = page.getByRole('dialog', { name: 'Confirm action' })
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(activeRow).toHaveAttribute('data-path', 'folder/first.json')
  await expect(editor).toHaveText('{"folder":true}')
  await page.locator('.json-vault-more summary').click()
  await switchVault.click()
  await expect(activeRow).toHaveAttribute('data-path', 'snippet.json')
  await expect(editor).toHaveText('{}')
  await expect(page.locator('html')).toHaveAttribute('data-starter-runs', '1')
})

test.describe('JSON Vault Git modal', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(/\/src\/platform\/api\/vaultApi\.ts(?:\?|$)/, async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        const root = '/fixtures/json-git';
        const path = 'snippet.json';
        let content = '{"version":"working tree"}';
        let changed = true;
        let conflict = false;
        let pendingFetch;
        const operations = [];
        const remember = (operation) => {
          operations.push(operation);
          sessionStorage.setItem('json-git-fixture-operations', JSON.stringify(operations));
        };
        vaultApi.snapshot = async () => ({
          ...browserSnapshot, rootPath: root, files: [{ relativePath: path, sizeBytes: content.length, modifiedAt: 1 }],
          git: { ...browserSnapshot.git, available: true, repository: true, branch: 'main', remote: 'https://example.invalid/vault',
            dirty: changed, changedFiles: Number(changed), merging: conflict, conflicts: Number(conflict),
            changes: changed ? [{ path, status: conflict ? 'UU' : ' M', conflict }] : [] }
        });
        vaultApi.read = async relativePath => ({ relativePath, content, fingerprint: content, modifiedAt: 1 });
        vaultApi.save = async request => {
          if (sessionStorage.getItem('test-json-git-save-fails')) throw new Error('fixture save failed');
          if (request.rootDirectory !== root || request.expectedFingerprint !== content) throw new Error('Unexpected save target');
          content = request.content;
          remember('save');
          return vaultApi.read(request.relativePath);
        };
        vaultApi.gitDetails = async () => ({ commits: [] });
        vaultApi.gitDiff = async () => ({ files: [{ path, originalPath: null, status: ' M', before: '{"version":"committed"}', after: content, preview: 'text' }] });
        vaultApi.runGit = async ({ operation, rootDirectory, path: selected, requestId }) => {
          if (rootDirectory !== root) throw new Error('Unexpected Git workspace');
          remember(operation);
          if (operation === 'fetch') return new Promise(resolve => { pendingFetch = { requestId, resolve }; });
          if (operation === 'discard' && selected === path) {
            changed = false;
            content = '{"version":"committed"}';
            return { operation, success: true, exitCode: 0, stdout: 'Working copy restored', stderr: '' };
          }
          conflict = true;
          content = '<<<<<<< HEAD\\n{"version":"local"}\\n=======\\n{"version":"remote"}\\n>>>>>>> origin/main';
          return { operation, success: false, exitCode: 1, stdout: '', stderr: 'Merge conflict in snippet.json' };
        };
        vaultApi.cancelGit = async (requestId) => {
          if (pendingFetch?.requestId !== requestId) throw new Error('Unexpected Git cancellation');
          pendingFetch.resolve({ operation: 'fetch', success: false, exitCode: null, stdout: '', stderr: 'Git operation cancelled' });
          return true;
        };
      ` })
    })
  })

  test('protects the editor until discard is confirmed and shows the restored file', async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 })
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor).toHaveText('{"version":"working tree"}')
    await editor.fill('{"version":"unsaved draft"}')
    const opener = page.getByRole('button', { name: 'Open Git panel' })
    await opener.click()
    const git = page.getByRole('dialog', { name: 'JSON Vault Git' })
    await git.getByRole('button', { name: /snippet\.json/ }).click()
    await expect(git.getByRole('button', { name: 'Commit all changes', exact: true })).toBeInViewport({ ratio: 1 })
    const discard = git.getByRole('button', { name: 'Discard change', exact: true })
    await discard.click()
    const confirmation = page.getByRole('dialog', { name: 'Confirm action', exact: true })
    await expect(confirmation).toContainText('unsaved text in the editor')
    await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(discard).toBeFocused()
    expect(await page.evaluate(() => sessionStorage.getItem('json-git-fixture-operations'))).toBeNull()

    await discard.click()
    await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(git.getByRole('status')).toHaveText('Working copy restored')
    await expect(git.getByText('Working tree is clean')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(git).toHaveCount(0)
    await expect(opener).toBeFocused()
    await expect(editor).toHaveText('{"version":"committed"}')
    await expect(page.locator('.json-vault__actions').getByRole('button', { name: 'Save snippet', exact: true })).toBeDisabled()
  })

  test('shows failed saves and pull conflicts inside the modal', async ({ page }) => {
    await page.goto('/?surface=json')
    const editor = page.getByRole('textbox', { name: 'JSON editor', exact: true })
    await expect(editor).toHaveText('{"version":"working tree"}')
    await editor.fill('{"version":"save before pull"}')
    await page.evaluate(() => sessionStorage.setItem('test-json-git-save-fails', 'true'))
    await page.getByRole('button', { name: 'Open Git panel' }).click()
    const git = page.getByRole('dialog', { name: 'JSON Vault Git' })
    const pull = git.getByRole('button', { name: 'Pull', exact: true })
    await pull.click()
    await expect(git.getByRole('alert')).toContainText('The current snippet could not be saved')
    expect(await page.evaluate(() => sessionStorage.getItem('json-git-fixture-operations'))).toBeNull()

    await page.evaluate(() => sessionStorage.removeItem('test-json-git-save-fails'))
    await pull.click()
    await expect(git.getByRole('alert')).toHaveText('Merge conflict in snippet.json')
    await expect(git.getByRole('button', { name: /snippet\.json.*Conflict/ })).toBeVisible()
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('json-git-fixture-operations')!))).toEqual(['save', 'pull'])
    await git.getByRole('button', { name: 'Fetch', exact: true }).click()
    const cancel = git.getByRole('button', { name: 'Cancel', exact: true })
    await expect(cancel).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(cancel).toBeVisible()
    await cancel.click()
    await expect(git.getByRole('alert')).toHaveText('Git operation cancelled')
    await page.keyboard.press('Escape')
    await expect(editor).toContainText('<<<<<<< HEAD')
  })
})

test('JSON filters by the current Vault, skips oversized content and recovers only clean documents', async ({ page }) => {
  await page.route('**/src/platform/api/vaultApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const rootPath = '/search-vault';
      let holdRead = false;
      window.addEventListener('fixture-hold', () => { holdRead = true });
      const files = new Map([['a-large.json', ''], ['b.json', '{"needle":true}'], ['c.json', '{"next":true}']]);
      vaultApi.snapshot = async () => ({ ...browserSnapshot, rootPath,
        files: [...files.keys()].map(relativePath => ({
          relativePath, sizeBytes: relativePath === 'a-large.json' ? 20971521 : 15, modifiedAt: 1
        }))
      });
      vaultApi.read = async (relativePath, root) => {
        if (root !== rootPath || relativePath === 'a-large.json') {
          sessionStorage.setItem('invalid-read', relativePath);
          throw new Error('Invalid read');
        }
        if (holdRead) {
          holdRead = false;
          sessionStorage.setItem('pending-search', relativePath);
          await new Promise(resolve => window.addEventListener('fixture-release', resolve, { once: true }));
          sessionStorage.removeItem('pending-search');
        }
        if (!files.has(relativePath)) throw new Error('Missing file');
        return { relativePath, content: files.get(relativePath), fingerprint: relativePath, modifiedAt: 1 };
      };
      vaultApi.subscribe = async callback => {
        const remove = event => { files.delete(event.detail); callback({ reason: 'filesystem' }); };
        window.addEventListener('fixture-remove', remove);
        return () => window.removeEventListener('fixture-remove', remove);
      };
      vaultApi.save = async () => { throw new Error('Removed externally') };
    ` })
  })
  await page.goto('/?surface=json')
  const editor = page.locator('.json-editor .cm-content')
  const search = page.locator('.json-vault__search input')
  const active = page.locator('.json-vault__file--active')
  const remove = (path: string) => page.evaluate(detail => window.dispatchEvent(new CustomEvent('fixture-remove', { detail })), path)
  await expect(editor).toHaveText('{"needle":true}')
  await search.fill('large')
  await page.locator('[data-path="a-large.json"]').click()
  await expect(page.getByText(/a-large.json exceeds 20 MiB/)).toBeVisible()
  await expect(editor).toHaveText('{"needle":true}')
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-hold')))
  await search.fill('NEEDLE')
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('pending-search'))).toBe('b.json')
  await search.fill('next')
  await expect(page.locator('[data-path="c.json"]')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-release')))
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('pending-search'))).toBeNull()
  await expect(page.locator('[data-path="c.json"]')).toBeVisible()
  await search.fill('NEEDLE')
  await expect(page.locator('[data-path="b.json"]')).toBeVisible()
  await search.fill('next')
  await expect(page.locator('[data-path="b.json"]')).toHaveCount(0)
  await expect(page.locator('[data-path="c.json"]')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('invalid-read'))).toBeNull()
  await search.clear()
  await remove('b.json')
  await expect(active).toHaveAttribute('data-path', 'c.json')
  await expect(editor).toHaveText('{"next":true}')
  await editor.fill('{"draft":1}')
  await remove('c.json')
  await expect(page.locator('[data-path="c.json"]')).toHaveCount(0)
  await expect(editor).toHaveText('{"draft":1}')
})

test('JSON workspace refreshes a changed Vault path without overwriting unsaved text', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'en-US' }, vault: { jsonPath: '/old-vault' } }))
  })
  await page.route('**/src/platform/api/vaultApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      vaultApi.snapshot = async () => {
        const rootPath = JSON.parse(localStorage.getItem('mootool-next-tauri:settings')).vault.jsonPath;
        const relativePath = rootPath === '/old-vault' ? 'old.json' : 'new.json';
        return { ...browserSnapshot, rootPath, files: [{ relativePath, sizeBytes: 12, modifiedAt: 1 }] };
      };
      vaultApi.read = async (relativePath) => ({ relativePath, content: '{"file":"' + relativePath + '"}', fingerprint: relativePath, modifiedAt: 1 });
    ` })
  })
  await page.goto('/?surface=json')
  const editor = page.locator('.cm-content')
  await expect(editor).toHaveText('{"file":"old.json"}')
  await editor.fill('{"unsaved":true}')
  await page.locator('.json-vault-more summary').click()
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  const rename = page.getByRole('dialog', { name: 'Rename', exact: true })
  await rename.getByRole('textbox').fill('older')
  await page.evaluate(async () => {
    const { settingsApi } = await import('/src/platform/api/settingsApi.ts')
    const settings = await settingsApi.get()
    await settingsApi.update({ ...settings, vault: { ...settings.vault, jsonPath: '/new-vault', rootDirectory: '/new-vault' } })
  })
  await expect(page.locator('.json-vault__root')).toHaveText('/new-vault')
  await expect(page.locator('.json-vault [data-path="new.json"]')).toHaveText('new')
  await rename.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(rename.getByRole('alert')).toContainText('The Vault directory changed')
  await page.keyboard.press('Escape')
  await expect(editor).toHaveText('{"unsaved":true}')
  await expect(page.getByText(/The Vault directory changed/)).toBeVisible()
})

test('Layout settings update the sidebar immediately and visibility applies only to built-in groups', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    const key = 'mootool-next-tauri:settings'
    const stored = JSON.parse(localStorage.getItem(key) || '{}')
    localStorage.setItem(key, JSON.stringify({
      ...stored,
      layout: { customGroups: [{ id: 'work', name: 'Work', toolIds: ['json'] }] },
      tools: { favorites: ['json'] }
    }))
  })
  await page.reload()
  const shell = page.locator('.app-shell')
  const settings = page.locator('.settings-page')
  const builtIn = page.locator('.tool-nav .nav-group:not(.nav-group--custom, .nav-group--favorites)')
  const recent = page.locator('.recent-section')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const layout = settings.getByRole('button', { name: 'Layout & Habits' })
  await layout.click()
  await settings.getByRole('button', { name: 'Grouped', exact: true }).click()
  await expect(shell).toHaveClass(/app-shell--nav-grouped/)
  await settings.getByRole('switch', { name: 'Show recent tools' }).click()
  await expect(recent.getByText('No recent tools')).toBeVisible()
  const toggleRecent = recent.getByRole('button', { name: 'Recent', exact: true })
  await toggleRecent.click()
  await expect(toggleRecent).toHaveAttribute('aria-expanded', 'false')
  await toggleRecent.click()

  const json = settings.getByRole('checkbox', { name: 'JSON', exact: true })
  await json.uncheck()
  await expect(builtIn.getByRole('button', { name: 'JSON', exact: true })).toHaveCount(0)
  await expect(page.locator('.nav-group--custom').getByRole('button', { name: 'JSON', exact: true })).toBeVisible()
  await expect(page.locator('.nav-group--favorites').getByRole('button', { name: 'JSON', exact: true })).toBeVisible()

  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog').getByRole('combobox')
  await search.fill('JSON')
  await page.getByRole('option', { name: /^JSON\s+Development & Format/i }).click()
  await expect(recent.getByRole('button', { name: 'JSON', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await layout.click()
  const hideAll = settings.getByRole('button', { name: 'Hide all', exact: true })
  const showAll = settings.getByRole('button', { name: 'Show all', exact: true })
  await hideAll.click()
  await expect(hideAll).toBeDisabled()
  await expect(builtIn.getByRole('button', { name: 'Quick Note', exact: true })).toHaveCount(0)
  await showAll.click()
  await expect(showAll).toBeDisabled()
  await expect(builtIn.getByRole('button', { name: 'JSON', exact: true })).toBeVisible()
  await expect(settings.getByRole('button', { name: 'Save settings' })).toHaveCount(0)
})

test('Editor settings persist font size, dialect and wrap without saving the whole form', async ({ page }) => {
  await page.goto('/')
  const settings = page.locator('.settings-page')
  const openEditor = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'Editor', exact: true }).click()
  }
  await openEditor()
  const jsonFont = settings.getByRole('slider', { name: 'JSON font size' })
  await jsonFont.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  const sql = settings.getByRole('combobox', { name: 'SQL dialect' })
  await sql.selectOption('PostgreSQL')
  const wrap = settings.getByRole('switch', { name: 'Wrap editor lines' })
  await wrap.click()
  await expect(wrap).not.toBeChecked()
  await expect.poll(() => page.locator('html').evaluate((root) => root.style.getPropertyValue('--json-editor-font-size'))).toBe('17px')
  await expect(settings.getByRole('button', { name: 'Save settings' })).toHaveCount(0)

  await page.reload()
  await openEditor()
  await expect(sql).toHaveValue('PostgreSQL')
  await expect(jsonFont).toHaveValue('17')
  await expect(wrap).not.toBeChecked()
})

test('AI integration previews the selected client, confirms the preview and controls each vault independently', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  await page.locator('.sidebar-settings-button').click()
  await page.evaluate(() => {
    const access: Record<string, string | null> = { notes: null, json: null }
    let installed = false
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {
      invoke: async (command: string, args: { request: { action: string; client: string; mode: string; id: string }; change?: { kind: string; enabled: boolean } }) => {
        if (command === 'ai_data_access') {
          if (args.change) {
            const { kind, enabled } = args.change
            access[kind] = enabled ? '/vault/' + kind : null
          }
          return { ...access }
        }
        if (command !== 'ai_integration') return
        const { action, client, mode, id } = args.request
        if (action === 'test') return { tools: ['mootool_json_format', 'mootool_encode'] }
        const selection = client + '-' + mode
        if (action === 'inspect') {
          if (document.body.dataset.missingNode) throw { message: 'AI_NODE_UNAVAILABLE' }
          const state = installed ? 'installed' : 'not-installed'
          return {
            status: { mcp: state, skill: state, version: '1' },
            preview: { id: selection, configuration: selection, files: [{ action: 'create', path: '/preview/' + selection, content: 'Managed content' }] }
          }
        }
        if (action === 'install' && id !== selection) throw new Error('Unexpected preview')
        installed = action === 'install'
        return { paths: [], backups: ['/backup/' + selection] }
      }
    } })
  })
  await page.locator('.settings-nav').getByRole('button', { name: 'AI integration' }).click()
  const ai = page.locator('.ai-integration')
  const client = ai.getByLabel('AI client')
  const mode = ai.getByLabel('Integration', { exact: true })
  const notes = ai.getByLabel('Allow reading Quick Notes')
  const json = ai.getByLabel('Allow reading JSON documents')
  await expect(ai.locator('summary')).toContainText('/preview/codex-both')
  await expect(notes).not.toBeChecked()
  await notes.check()
  await expect(ai.getByText('/vault/notes')).toBeVisible()
  await expect(json).not.toBeChecked()
  await client.selectOption('claude-code')
  await mode.selectOption('skill')
  await expect(ai.locator('summary')).toContainText('/preview/claude-code-skill')
  await expect(ai.getByRole('button', { name: /Copy MCP/ })).toHaveCount(0)
  await client.selectOption('cursor')
  await expect(mode.locator('option')).toHaveText(['MCP'])
  await expect(ai.locator('summary')).toContainText('/preview/cursor-mcp')
  await ai.locator('summary').click()
  await expect(ai.locator('pre')).toHaveText('Managed content')
  await ai.getByRole('button', { name: /Copy MCP/ }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('cursor-mcp')
  await ai.getByRole('button', { name: 'Test connection' }).click()
  await expect(ai.getByText(/2 tools available/)).toBeVisible()
  await ai.getByRole('button', { name: 'Install in one click' }).click()
  await expect(ai.getByText('/backup/cursor-mcp')).toBeVisible()
  await ai.getByRole('button', { name: /Uninstall selected/ }).click()
  await expect(ai.getByText(/Selected integration removed/)).toBeVisible()
  await page.evaluate(() => { document.body.dataset.missingNode = 'true' })
  await ai.getByRole('button', { name: 'Refresh preview' }).click()
  await expect(ai.getByRole('alert')).toContainText('Node.js')
  await expect(ai.locator('summary')).toHaveCount(0)
  await expect(ai.getByRole('button', { name: 'Install in one click' })).toBeDisabled()
  await notes.uncheck()
  await expect(ai.getByText('/vault/notes')).toHaveCount(0)
})

async function searchWorkspace(page: Page, query: string) {
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  const input = page.locator('.command-palette').getByRole('combobox')
  await input.fill(query)
  return input
}

test('command preferences migrate once and never store arguments or results', async ({ page }) => {
  await page.goto('/')
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:settings') || '{}').commandPalette)
  await page.evaluate(() => localStorage.setItem('mootool-next-tauri:command-palette', JSON.stringify({
    pinnedActionIds: ['uuid', 'unknown', 'uuid'], recentActionIds: ['json-format', 'invalid'], content: 'old-secret'
  })))
  await page.reload()
  await expect.poll(stored).toEqual({ pinnedActionIds: ['uuid'], recentActionIds: ['json-format'] })
  expect(await page.evaluate(() => localStorage.getItem('mootool-next-tauri:command-palette'))).toBeNull()
  const input = await searchWorkspace(page, 'base64 encode private-command-input')
  await input.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Result preview' })).toHaveText('cHJpdmF0ZS1jb21tYW5kLWlucHV0')
  await page.keyboard.press('ControlOrMeta+d')
  const pinnedActionIds = ['uuid', 'base64-encode']
  await expect.poll(stored).toEqual({ pinnedActionIds, recentActionIds: ['base64-encode', 'json-format'] })
  expect(await page.evaluate(() => localStorage.getItem('mootool-next-tauri:settings'))).not.toMatch(/private-command-input|cHJpdmF0ZS1jb21tYW5kLWlucHV0|old-secret/)
  await page.reload()
  await searchWorkspace(page, '')
  const entries = page.locator('.command-palette [data-command-kind="action"]')
  await expect(entries).toHaveCount(13)
  await expect(entries.first()).toHaveAttribute('data-command-id', 'uuid')
  await expect(entries.nth(1)).toHaveAttribute('data-command-id', 'base64-encode')
  await page.getByRole('button', { name: 'Clear recent actions' }).click()
  await expect(input).toBeFocused()
  for (const [query, message] of [
    ['base64 decode !!!', 'Enter valid UTF-8 Base64 text.'],
    ['base64 decode /w==', 'Enter valid UTF-8 Base64 text.'],
    ['url decode %xy', 'The URL contains an invalid percent escape.']
  ]) {
    await input.fill(query)
    await input.press('Enter')
    await expect(page.locator('.command-palette [role="alert"]')).toHaveText(message)
  }
  await input.fill('file')
  await expect(entries).toHaveCount(2)
  expect(await stored()).toEqual({ pinnedActionIds, recentActionIds: [] })
})

test('sidebar reveals favorite before detach and fits both controls beside long titles', async ({ page }) => {
  await mockToolWindows(page)
  await page.goto('/')
  const row = page.locator('.nav-button-row').filter({ has: page.locator('[data-tool-window-action="file-preview"]') })
  const button = row.locator('.nav-button')
  const star = row.locator('.nav-favorite')
  await button.focus()
  await expect(star).toHaveCSS('opacity', '1')
  await page.keyboard.press('Tab')
  await expect(star).toBeFocused()
  await expect(star).toHaveAttribute('aria-label', 'Add Quick File Preview to favorites')
  await page.keyboard.press('Tab')
  await expect(row.locator('.nav-window-action')).toBeFocused()
  expect(await row.evaluate(el => {
    const rect = (selector: string) => el.querySelector(selector)!.getBoundingClientRect()
    return rect('.nav-button span').right <= rect('.nav-favorite').left && rect('.nav-favorite').right <= rect('.nav-window-action').left
  })).toBe(true)
  await star.click()
  const pinned = page.locator('.nav-group--favorites .nav-favorite')
  await expect(pinned).toHaveAttribute('aria-pressed', 'true')
  await page.locator('.tool-nav').getByRole('button', { name: 'MooTool', exact: true }).focus()
  await page.mouse.move(500, 300)
  await expect(pinned).toHaveCSS('opacity', '0')
  await pinned.focus()
  await expect(pinned).toHaveCSS('opacity', '1')
  await expect(pinned).toHaveAttribute('title', 'Remove Quick File Preview from favorites')
})

test('palette favorites persist, remain unique and follow the keyboard selection', async ({ page }) => {
  await page.goto('/')
  const input = await searchWorkspace(page, 'calculator')
  await input.press('ControlOrMeta+d')
  const favorites = page.locator('.nav-group--favorites')
  await expect(favorites.locator('.nav-button')).toHaveText(['Calculator'])
  await page.reload()
  await expect(favorites.locator('.nav-button')).toHaveText(['Calculator'])
  await expect(page.locator('.tool-group-divider')).toHaveText('All tools')
  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect(favorites.getByRole('button', { name: 'Calculator', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Expand sidebar' }).click()
  await searchWorkspace(page, '')
  const option = page.locator('.command-palette [data-command-id="calculator"]')
  await expect(option).toHaveCount(1)
  await expect(option).toHaveAttribute('aria-selected', 'true')
  await input.press('ControlOrMeta+d')
  await expect(favorites).toHaveCount(0)
  await expect(option).toHaveAttribute('aria-selected', 'true')
  await input.press('Enter')
  await expect(page.locator('#calculator-expression')).toBeVisible()
  await expect(page.locator('.nav-button[aria-current="page"]')).toBeInViewport({ ratio: 1 })
})

test('command palette prioritizes Electron IDs and opens the selected tool with Enter', async ({ page }) => {
  await page.goto('/')
  const input = await searchWorkspace(page, 'java')
  const options = page.locator('.command-palette [role="option"]')
  await expect(options.first()).toHaveAttribute('data-command-id', 'runtime')
  await expect(options.nth(1)).toHaveAttribute('data-command-id', 'reformat')
  await input.press('Enter')
  await expect(page.locator('.runtime-workbench')).toBeVisible()
  await searchWorkspace(page, 'ymlProperties')
  await expect(options).toHaveCount(1)
  await expect(options.first()).toHaveAttribute('data-command-id', 'config')
  await input.press('Enter')
  await expect(page.getByRole('tab', { name: 'YAML / Properties', selected: true })).toBeVisible()
  await searchWorkspace(page, 'minify')
  await expect(options.first()).toHaveAttribute('data-command-id', 'json-minify')
})

test('palette destinations select algorithms and clearing an encoding tab keeps other drafts', async ({ page }) => {
  await page.goto('/')
  const open = async (query: string) => (await searchWorkspace(page, query)).press('Enter')
  await open('sha 256')
  const algorithm = page.locator('.crypto-options select')
  await expect(algorithm).toHaveValue('sha256')
  await open('base32')
  await expect(algorithm).toHaveValue('Base32')
  await open('sha-512')
  await expect(algorithm).toHaveValue('sha512')
  await open('url')
  const source = page.locator('.encode-layout .cm-content').first()
  await expect(page.getByRole('tab', { name: 'URL', selected: true })).toBeVisible()
  await source.fill('my draft')
  await open('ascii')
  await page.getByRole('button', { name: 'Clear current conversion' }).click()
  await expect(source).toHaveText('')
  await page.getByRole('combobox', { name: 'ASCII' }).selectOption('hex')
  await page.locator('.encode-layout .cm-content').last().fill('41 42 43')
  await page.getByRole('button', { name: 'To text', exact: true }).click()
  await expect(source).toHaveText('ABC')
  await open('url')
  await expect(source).toHaveText('my draft')
})

test('palette preview supports pin, save and import shortcuts', async ({ page }) => {
  await page.goto('/')
  const input = await searchWorkspace(page, 'base64 decode aGVsbG8=')
  await input.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Result preview' })).toHaveText('hello')
  await page.keyboard.press('ControlOrMeta+d')
  await expect(page.locator('.command-palette__preferences [aria-pressed]')).toHaveAttribute('aria-pressed', 'true')
  const download = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+s')
  expect((await download).suggestedFilename()).toBe('clipboard.txt')
  await expect(page.locator('.command-palette__preview-actions [role="status"]')).toHaveText('File saved')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.locator('.quick-note-content .cm-content')).toHaveText('hello')
})

test('sending text makes independent copies without changing the source', async ({ page }) => {
  await mockCommandVault(page)
  await page.goto('/')
  await (await searchWorkspace(page, 'url')).press('Enter')
  const source = page.locator('.encode-layout .cm-content').first()
  const send = page.locator('.encode-layout .send-tool-text').first()
  const json = page.getByRole('button', { name: 'Add to JSON workspace' })
  const content = '{"id":9007199254740993,"amount":1.200}'
  await source.fill(content)
  for (const suffix of [2, 3]) {
    await send.click()
    await expect(page.locator('.tool-text-preview')).toHaveText(content)
    await json.click()
    await expect(page.locator('.json-editor .cm-content')).toHaveText(content)
    await expect(page.locator(`.json-vault [data-path="snippet (${suffix}).json"]`)).toBeVisible()
    await (await searchWorkspace(page, 'url')).press('Enter')
    await expect(source).toHaveText(content)
  }
  await source.fill('plain text')
  await send.click()
  await expect(json).toBeDisabled()
  await page.getByRole('button', { name: 'Add to Quick Notes' }).click()
  await expect(page.locator('.quick-note-content .cm-content')).toHaveText('plain text')
})

test('compact workspaces keep toolbars inside their own panes', async ({ page }) => {
  await mockCommandVault(page)
  await page.setViewportSize({ width: 1080, height: 720 })
  await page.goto('/')
  const fits = async (selector: string) => {
    const toolbar = page.locator(selector)
    await expect(toolbar).toBeVisible()
    await expect.poll(() => toolbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(toolbar.locator('button').last()).toBeInViewport({ ratio: 1 })
  }
  await (await searchWorkspace(page, 'json')).press('Enter')
  const more = page.locator('.json-vault-more summary')
  await more.click()
  await expect(page.locator('.json-vault-more > div')).toBeInViewport({ ratio: 1 })
  expect(await page.locator('.json-vault__list-controls').evaluate(element => {
    const label = element.querySelector('label')!
    const sort = element.querySelector('select')!.getBoundingClientRect()
    const bounds = label.getBoundingClientRect()
    return bounds.bottom <= sort.top || bounds.left + label.scrollWidth <= sort.left
  })).toBe(true)
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await fits('.json-toolbar')
  await movePaneDivider(page, page.locator('.json-workbench').getByRole('separator').first(), 400)
  await fits('.json-toolbar')
  await (await searchWorkspace(page, 'note')).press('Enter')
  await fits('.quick-note-toolbar')
  const actions = page.getByRole('button', { name: 'More actions', exact: true })
  await actions.click()
  const panel = page.getByRole('dialog', { name: 'More actions' })
  await expect(panel.getByRole('spinbutton', { name: 'Font size' })).toBeVisible()
  await expect(panel).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(actions).toBeFocused()
  await page.getByRole('button', { name: 'Quick replace', exact: true }).click()
  await fits('.quick-note-toolbar')
  await (await searchWorkspace(page, 'ocr')).press('Enter')
  await fits('.image-toolbar')
  await (await searchWorkspace(page, 'base64')).press('Enter')
  await fits('.crypto-workbench .conversion-toolbar')
})

test('JSON toolbar keeps exact literals and reports duplicate paths without changing the editor', async ({ page }) => {
  await mockCommandVault(page)
  await page.goto('/?surface=json')
  const editor = page.locator('.json-editor .cm-content')
  await expect(editor).toHaveText('{"old":true}')
  const original = '{"id":9007199254740993,"value":1.234567890123456789}'
  await editor.fill(original)
  const format = page.locator('[data-json-command="format"]')
  const minify = page.locator('.json-toolbar').getByRole('button', { name: 'Minify', exact: true })
  await format.click()
  await expect(editor).toContainText('"id": 9007199254740993')
  await minify.click()
  await expect(editor).toHaveText(original)
  const duplicate = '{"id":1,"id":2}'
  await editor.fill(duplicate)
  for (const action of [format, minify]) {
    await action.click()
    const error = page.locator('.toast--error').filter({ hasText: '$.id' })
    await expect(error).toBeVisible()
    await expect(editor).toHaveText(duplicate)
    await error.locator('.toast__dismiss').click()
  }
})

test('Calculator restores the selection on activation unless a new input event supersedes it', async ({ page }) => {
  await page.goto('/?surface=calculator')
  const input = page.locator('#calculator-expression')
  await input.fill('12+34')
  for (const cancel of [false, true]) {
    const selection = await input.evaluate(async (node: HTMLInputElement, cancel) => {
      node.focus()
      node.setSelectionRange(1, 4, 'backward')
      window.dispatchEvent(new Event('blur'))
      node.setSelectionRange(0, 0)
      window.dispatchEvent(new Event('focus'))
      if (cancel) node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
      await new Promise(requestAnimationFrame)
      return [node.selectionStart, node.selectionEnd, node.selectionDirection]
    }, cancel)
    expect(selection.slice(0, 2)).toEqual(cancel ? [0, 0] : [1, 4])
    if (!cancel) expect(selection[2]).toBe('backward')
  }
})

test('private mode blocks browser-preview history, tool drafts and legacy crypto secret searches', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('mootool-next-tauri:settings') ?? '{}'), privacy: { privateMode: true } }))
    localStorage.setItem('mootool.func-history.v1', JSON.stringify([{ id: 1, funcType: 'Crypto', summary: 'LEGACY_SYNTHETIC_SECRET', inputText: 'LEGACY_SYNTHETIC_SECRET', outputText: 'LEGACY_SYNTHETIC_SECRET', extraData: 'random|password', createTime: '2020-01-01 00:00:00' }]))
  })
  await page.goto('/?surface=crypto')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await expect(history).toContainText('Legacy sensitive record (hidden)')
  await expect(history).not.toContainText('LEGACY_SYNTHETIC_SECRET')
  await history.getByRole('button', { name: 'Reveal values' }).click()
  await expect(history).toContainText('LEGACY_SYNTHETIC_SECRET')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(history).not.toContainText('LEGACY_SYNTHETIC_SECRET')
  await history.getByRole('textbox').fill('LEGACY_SYNTHETIC_SECRET')
  await expect(history).toContainText('No history yet')
  await page.goto('/?surface=regex')
  const pattern = page.locator('#regex-pattern')
  await pattern.fill('PRIVATE_SYNTHETIC_PATTERN')
  await page.waitForTimeout(600)
  expect(await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.includes('regex.draft')).map(([, value]) => value).join(''))).not.toContain('PRIVATE_SYNTHETIC_PATTERN')
})
