import { release } from 'node:os'
import { productToolCatalog } from '../../src/app/toolCatalog'
import { mockBatchRename } from './batchRenameFixture'
import { materialPreferences } from './materialPreferences'
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'

type Locale = 'zh-CN' | 'en-US' | 'ja-JP'
type Theme = 'light' | 'dark'

const productSurfaces = productToolCatalog.map(tool => tool.id)

const visualMatrix: Array<{ key: string; locale: Locale; theme: Theme; width: 1080 | 1440 }> = [
  { key: 'zh-light-wide', locale: 'zh-CN', theme: 'light', width: 1440 },
  { key: 'en-dark-compact', locale: 'en-US', theme: 'dark', width: 1080 },
  { key: 'ja-light-compact', locale: 'ja-JP', theme: 'light', width: 1080 }
]

// The GitHub-hosted Apple Silicon runner rasterizes the same macOS system fonts
// differently from the x64 baseline host. Keep its allowance narrowly above the
// observed 1.57% glyph-only delta; DOM overflow and accessibility checks remain exact.
const visualScreenshotOptions = {
  maxDiffPixelRatio: process.platform === 'darwin' && process.arch === 'arm64' ? 0.018 : 0.01
}

const stableCss = `
  *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
  /* The home snapshots use a classic scrollbar. Overlay scrollbars otherwise
     shift the centered column by half the missing gutter on macOS. */
  .home-page::-webkit-scrollbar { width: 15px; }
  .utility-session,
  .tool-surface-report-error, .utility-status code { visibility: hidden !important; }
`

test.beforeEach(async ({ page }) => {
  await materialPreferences(page)
  await page.clock.install({ time: new Date('2025-06-15T08:30:00.000Z') })
})

async function open(
  page: Page,
  path: string,
  width = 1366,
  height = 820,
  appearance: { locale: Locale; theme: Theme; fontSize?: number } = { locale: 'zh-CN', theme: 'light' },
  storage: Record<string, string> = {}
) {
  await page.addInitScript(({ appearance: value, storage }) => {
    window.localStorage.clear()
    for (const [key, item] of Object.entries(storage)) window.localStorage.setItem(key, item)
    window.localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({
      general: { language: value.locale },
      appearance: { theme: value.theme, fontSize: value.fontSize ?? 13, interfaceStyle: 'modern', unifiedBackground: true }
    }))
  }, { appearance, storage })
  await page.setViewportSize({ width, height })
  await page.goto(path)
  await page.addStyleTag({ content: stableCss })
  await page.waitForLoadState('networkidle')
  await page.waitForFunction(({ theme, locale }) => (
    document.documentElement.dataset.theme === theme
    && document.documentElement.lang === locale
  ), appearance)
}

async function generateQrcodePreview(page: Page): Promise<void> {
  const generate = page.getByRole('button', { name: /生成二维码|Generate QR code|QR コードを生成/ })
  await generate.click()
  const preview = page.locator('.qrcode-preview-panel > img')
  await expect(preview).toBeVisible()
  await preview.evaluate((image: HTMLImageElement) => image.decode())
  await expect(generate).toBeEnabled()
  await expect(page.getByRole('status').filter({ hasText: /二维码已生成|QR Code generated|QR コードを生成しました/ })).toBeVisible()
  await page.locator('.toast--success .toast__dismiss').click()
}

test('main shell and compact navigation remain usable', async ({ page }) => {
  await open(page, '/')
  await expect(page.locator('.app-shell')).toHaveScreenshot('shell-wide.png', visualScreenshotOptions)

  await page.keyboard.press('ControlOrMeta+K')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('combobox', { name: /搜索|Search|検索/ }).fill('JSON')
  await page.keyboard.press('Enter')
  await expect(page.locator('.nav-button[aria-label="JSON"]')).toHaveAttribute('aria-current', 'page')

  await page.setViewportSize({ width: 720, height: 760 })
  await expect(page.locator('.sidebar-footer')).toBeVisible()
  await expect(page.locator('.app-shell')).toHaveScreenshot('shell-compact.png', visualScreenshotOptions)
})

async function expectWorkspaceDragRegion(page: Page) {
  // A flex spacer can collapse or be covered by controls. Tauri only starts
  // dragging when the pointer hits the marked element itself.
  await expect.poll(() => page.locator('[data-tauri-drag-region]').evaluateAll(regions =>
    regions.some(region => {
      const { left, right, top, bottom, width, height } = region.getBoundingClientRect()
      if (width < 8 || height < 8) return false
      return [left + 3, left + width / 2, right - 3].some(x =>
        [top + 3, top + height / 2, bottom - 3].some(y => document.elementFromPoint(x, y) === region))
    })
  ), { message: 'The tool should expose a draggable gap in the workspace' }).toBe(true)
}

test('System Information shows physical storage before mounted volumes', async ({ page }) => {
  await page.route('**/src/platform/api/diagnosticsApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const system = diagnosticsApi.system;
      diagnosticsApi.system = async () => ({
        ...await system(), collectedAt: '2025-06-15T08:30:00.000Z',
        hardware: { cpuFamily: '', cpuModel: '', baseFrequencyMhz: null, maxFrequencyMhz: null,
          physicalDisks: [{ device: '/dev/disk0', kind: 'SSD', interface: 'NVMe', vendor: 'Demo',
            model: 'Demo SSD', serial: 'AB****CD', capacityBytes: 2 ** 40 }] },
        disks: [{ name: 'Demo', device: '/dev/disk3s1', mountPoint: '/', fileSystem: 'apfs',
          totalBytes: 2 ** 40, usedBytes: 128 * 2 ** 30, availableBytes: 384 * 2 ** 30 }]
      });
    ` })
  })
  await open(page, '/?surface=system', 1440, 900, { locale: 'zh-CN', theme: 'dark' })
  await page.getByRole('tab', { name: '存储' }).click()
  await page.mouse.move(0, 0)
  await expect(page.locator('.hardware-group h2')).toHaveText(['Demo SSD', '/'])
  await expect(page.locator('#root')).toHaveScreenshot('system-storage-dark.png', visualScreenshotOptions)
})

test('Host profile workspace with find and replace', async ({ page }) => {
  await open(page, '/?surface=host', 1192, 900, { locale: 'zh-CN', theme: 'light' }, {
    'mootool-next-tauri:host-profiles:v2': JSON.stringify(['Beta', 'Alpha'].map((name, index) => ({
      id: index + 1, name, content: '# ' + name + '\n127.0.0.1 localhost\n::1 localhost\n',
      createTime: '2025-06-15 12:00:00', modifiedTime: '2025-06-15 12:00:00'
    })))
  })
  const editor = page.locator('.host-code-editor .cm-content')
  await expect(editor).toContainText('# Alpha')
  await editor.press('ControlOrMeta+f')
  await page.locator('.host-find-replace input').first().fill('localhost')
  await expect(editor.locator('.cm-searchMatch')).toHaveCount(2)
  await expect(page.locator('#root')).toHaveScreenshot('host-profile-find.png', visualScreenshotOptions)
})

for (const surface of productSurfaces) {
  for (const visual of visualMatrix) {
    test(`${surface} visual baseline · ${visual.key}`, async ({ page }) => {
      if (surface === 'system' || surface === 'timestamp') await page.clock.setFixedTime(new Date('2025-06-15T08:30:00.000Z'))
      if (surface === 'regex') {
        await page.route('**/src/platform/api/javaRegexApi.ts', async (route) => {
          const response = await route.fetch()
          await route.fulfill({ response, body: `${await response.text()}
            javaRegexApi.match = async () => ({ limited: false, matches: [
              { index: 0, value: 'moo1', groups: ['moo', '1'] },
              { index: 11, value: 'moo333', groups: ['moo', '333'] }
            ] });
          ` })
        })
      }
      await open(page, `/?surface=${surface}`, visual.width, 900, visual)
      await expect(page.locator('h1.visually-hidden')).toHaveCount(1)
      await expectWorkspaceDragRegion(page)
      if (surface === 'system') {
        await expect(page.locator('.system-workbench')).toHaveAttribute('data-system-ready', 'true')
        await expect(page.locator('.system-workbench time')).toHaveAttribute('datetime', '2025-06-15T08:30:00.000Z')
      }
      if (surface === 'qrcode') {
        await generateQrcodePreview(page)
      }
      if (surface === 'text-diff') {
        await expect(page.locator('.diff-editor-pane:first-child .cm-diff-character-changed').first()).toBeVisible()
      }
      if (surface === 'regex') await expect(page.locator('.regex-match-list button')).toHaveCount(2)
      // macOS 15 wraps the Japanese board's balanced display text at a
      // different glyph. Compare its actual layout, keeping the same tolerance.
      const mac15Board = surface === 'message-board' && visual.key === 'ja-light-compact'
        && process.platform === 'darwin' && release().startsWith('24.')
      const snapshot = mac15Board ? 'message-board-ja-light-compact-macos15.png' : `${surface}-${visual.key}.png`
      await expect(page.locator('#root')).toHaveScreenshot(snapshot, visualScreenshotOptions)
    })
  }

  test(`${surface} immersive, responsive, and accessible DOM contract`, async ({ page }) => {
    await open(page, `/?surface=${surface}`, 720, 760)
    await expect(page.locator('h1')).toHaveCount(1)
    await expect(page.locator('h1.visually-hidden')).toHaveCount(1)
    await expectWorkspaceDragRegion(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
    expect(await page.locator('.eyebrow').allTextContents()).not.toContainEqual(expect.stringMatching(/tauri/i))
    expect(await page.locator('button').evaluateAll((buttons) => buttons
      .filter((button) => (button as HTMLElement).getClientRects().length > 0 && !(button.getAttribute('aria-label')
        || button.getAttribute('aria-labelledby')
        || button.getAttribute('title')
        || button.textContent?.trim()))
      .map((button) => ({
        button: button.outerHTML.slice(0, 180),
        icon: button.querySelector('svg')?.getAttribute('class') || '',
        text: button.textContent || '',
        ancestors: [button.parentElement, button.parentElement?.parentElement, button.parentElement?.parentElement?.parentElement]
          .map((element) => element?.className || element?.tagName || '').join(' > ')
      })))).toEqual([])
  })
}

test('Environment Variables persistent scope and process editor', async ({ page }) => {
  await open(page, '/?surface=variables', 1080, 760, { locale: 'en-US', theme: 'dark' }, {
    'mootool-next-tauri:environment-user': 'EDITOR=nano\nJAVA_HOME=/opt/java/21\nLANG=en_US.UTF-8\nPATH=/usr/local/bin:/usr/bin:/bin'
  })
  const scope = page.getByRole('combobox', { name: 'Scope', exact: true })
  await scope.selectOption('user')
  await expect(page.getByText('JAVA_HOME', { exact: true })).toBeVisible()
  await scope.blur()
  await expect(page.locator('#root')).toHaveScreenshot('variables-user-dark.png', visualScreenshotOptions)
  await scope.selectOption('process')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Add Environment Variable' })
  await expect(editor.getByRole('combobox', { name: 'Save to' })).toHaveValue('user')
  await page.mouse.move(0, 0)
  await expect(page).toHaveScreenshot('variables-add-dark.png', visualScreenshotOptions)
})

test('Text Diff unified patch and stacked editors in a compact workspace', async ({ page }) => {
  await open(page, '/?surface=text-diff', 1080, 900, { locale: 'en-US', theme: 'dark' })
  await page.getByRole('combobox', { name: 'Display mode' }).selectOption('unified')
  await expect(page.locator('.unified-diff .cm-diff-line-added')).toHaveCount(2)
  await page.getByRole('button', { name: 'Switch to stacked layout' }).click()
  await expect(page.locator('.diff-editor-grid')).toHaveAttribute('data-pane-layout', 'stacked')
  await page.mouse.move(0, 0)
  await expect(page.locator('#root')).toHaveScreenshot('text-diff-unified-stacked.png', visualScreenshotOptions)
})

test('File Preview JSON reader with the batch and find bar in dark mode', async ({ page }) => {
  await open(page, '/?surface=file-preview', 1080, 900, { locale: 'en-US', theme: 'dark' })
  await page.getByTestId('preview-file-input').evaluate((input: HTMLInputElement) => {
    const files = new DataTransfer()
    const lastModified = Date.UTC(2025, 5, 15, 8, 30)
    const settings = { name: 'MooTool', recent: ['report.pdf', 'notes.txt'], preview: { wrap: true, zoom: 1 } }
    files.items.add(new File([JSON.stringify(settings)], 'settings.json', { lastModified }))
    files.items.add(new File(['Review the report'], 'notes.txt', { lastModified }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await page.getByRole('button', { name: 'Find', exact: true }).click()
  await page.getByRole('textbox', { name: 'Find', exact: true }).fill('report')
  await expect(page.locator('.cm-foldGutter span:visible').first()).toBeVisible()
  await expect(page.locator('.cm-searchMatch')).toBeVisible()
  await page.mouse.move(0, 0)
  await expect(page.locator('#root')).toHaveScreenshot('file-preview-json-find.png', visualScreenshotOptions)
})

test('PDF split queue and completed outputs in dark mode', async ({ page }) => {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.addPage([100, 500])
  pdf.addPage([200, 500])
  const buffer = Buffer.from(await pdf.save())
  await open(page, '/?surface=pdf', 1080, 900, { locale: 'en-US', theme: 'dark' })
  await page.locator('input[type=file]').setInputFiles(['Report.pdf', 'Appendix.pdf'].map(name => ({
    name, mimeType: 'application/pdf', buffer
  })))
  await page.getByLabel('Appendix.pdf Split rule').selectOption('custom')
  await page.getByLabel('Appendix.pdf Output pages').fill('2')
  await page.getByRole('button', { name: 'Start split' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.locator('.pdf-output-item')).toHaveCount(2)
  await expect(page.locator('.pdf-status')).toHaveText(['Done', 'Done'])
  await page.locator('.toast--success .toast__dismiss').click()
  await page.mouse.move(0, 0)
  await expect(page.locator('#root')).toHaveScreenshot('pdf-split-results.png', visualScreenshotOptions)
})

test('Batch Rename conflict rows and warning in dark mode', async ({ page }) => {
  await mockBatchRename(page)
  await open(page, '/?surface=batch-rename', 1080, 900, { locale: 'en-US', theme: 'dark' })
  await page.getByRole('button', { name: 'Select files' }).click()
  await page.getByLabel('Prefix').fill('new_')
  await page.getByRole('button', { name: 'Preview rename' }).click()
  await expect(page.locator('.batch-rename-row--conflict')).toBeVisible()
  await page.mouse.move(0, 0)
  await expect(page.locator('#root')).toHaveScreenshot('batch-rename-conflicts.png', visualScreenshotOptions)
})

test('settings visual baseline', async ({ page }) => {
  await open(page, '/')
  await page.locator('.sidebar-settings-button').click()
  await expect(page.locator('.settings-content__header')).toHaveText('常规')
  await expect(page.locator('#root')).toHaveScreenshot('settings.png', { maxDiffPixelRatio: 0.01 })
})

test('settings appearance visual baseline', async ({ page }) => {
  await open(page, '/', 1080, 820, { locale: 'en-US', theme: 'dark' })
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: 'Appearance' }).click()
  await expect(page.locator('.settings-content__header')).toHaveText('Appearance')
  await expect(page.locator('#root')).toHaveScreenshot('settings-appearance-en-dark.png', visualScreenshotOptions)
})

test('settings shortcuts Smartisan visual baseline', async ({ page }) => {
  await open(page, '/', 1080, 820, { locale: 'en-US', theme: 'dark' })
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: 'Appearance' }).click()
  await page.getByRole('combobox', { name: 'Interface style' }).selectOption('smartisan')
  await expect(page.locator('html')).toHaveAttribute('data-interface-style', 'smartisan')
  await page.locator('.settings-nav').getByRole('button', { name: 'Shortcuts' }).click()
  await expect(page.locator('.global-shortcut-settings').getByRole('status')).toContainText('Global shortcut is disabled')
  await page.mouse.move(0, 0)
  await expect(page.locator('.settings-page')).toHaveScreenshot('settings-shortcuts-smartisan-en-dark.png', visualScreenshotOptions)
})

test('settings layout visual baseline', async ({ page }) => {
  await open(page, '/', 1440, 900)
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: '布局与习惯' }).click()
  await expect(page.locator('.settings-content__header')).toHaveText('布局与习惯')
  await expect(page.locator('#root')).toHaveScreenshot('settings-layout-zh-light.png', visualScreenshotOptions)
})

test('settings editor visual baseline', async ({ page }) => {
  await open(page, '/', 1080, 820, { locale: 'en-US', theme: 'dark' })
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: 'Editor' }).click()
  await expect(page.locator('.settings-content__header')).toHaveText('Editor')
  await expect(page.locator('#root')).toHaveScreenshot('settings-editor-en-dark.png', visualScreenshotOptions)
})

test('settings network visual baseline', async ({ page }) => {
  await open(page, '/', 1440, 900)
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: '网络', exact: true }).click()
  await expect(page.locator('.settings-content__header')).toHaveText('网络')
  await expect(page.locator('#root')).toHaveScreenshot('settings-network-zh-light.png', visualScreenshotOptions)
})

test('settings Vault visual baseline', async ({ page }) => {
  await open(page, '/', 1440, 900)
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: 'Vault', exact: true }).click()
  await expect(page.locator('.settings-content__header')).toHaveText('Vault')
  await expect(page.locator('#root')).toHaveScreenshot('settings-vault-zh-light.png', visualScreenshotOptions)
})

test('settings Tool Defaults visual baseline', async ({ page }) => {
  await open(page, '/', 1440, 900)
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: '工具默认值', exact: true }).click()
  await expect(page.getByRole('heading', { name: '默认参数', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await expect(page.locator('#root')).toHaveScreenshot('settings-tool-defaults-zh-light.png', visualScreenshotOptions)
})

test('settings Runtimes visual baseline', async ({ page }) => {
  await open(page, '/', 1440, 900)
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: '运行环境', exact: true }).click()
  await expect(page.getByRole('heading', { name: '本机运行时', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '重新检测', exact: true })).toBeEnabled()
  await expect(page.locator('#root')).toHaveScreenshot('settings-runtimes-zh-light.png', visualScreenshotOptions)
})

test('settings Data and Backup visual baseline', async ({ page }) => {
  await page.route('**/src/platform/api/backupApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      backupApi.getInfo = async () => ({
        defaultDataDirectory: '/MooTool/data',
        databasePath: '/MooTool/data/mootool-tauri.sqlite3',
        settingsPath: '/MooTool/config/mootool-tauri.json',
        imagesPath: '/MooTool/data/images'
      });
    ` })
  })
  await open(page, '/', 1440, 900)
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: '数据与备份', exact: true }).click()
  await expect(page.getByText('/MooTool/data/images', { exact: true })).toBeVisible()
  await expect(page.locator('#root')).toHaveScreenshot('settings-data-backup-zh-light.png', visualScreenshotOptions)
})

test('settings About and Updates visual baseline', async ({ page }) => {
  await open(page, '/', 1440, 900)
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav').getByRole('button', { name: '关于与更新', exact: true }).click()
  await expect(page.locator('.settings-about')).toContainText(/版本 \d/)
  await expect(page.getByRole('button', { name: '项目主页', exact: true })).toBeEnabled()
  await expect(page.locator('#root')).toHaveScreenshot('settings-about-zh-light.png', visualScreenshotOptions)
})

test('Calculator compact workspace shows the conversion fields beside the computed result', async ({ page }) => {
  await open(page, '/?surface=calculator', 760, 640, { locale: 'ja-JP', theme: 'light' })
  await page.locator('#calculator-hex').fill('A.F')
  await page.getByRole('button', { name: 'HEX → DEC', exact: true }).click()
  await expect(page.locator('.calculator-result')).toHaveText('10.9375')
  await page.mouse.move(0, 0)
  await expect(page.locator('#root')).toHaveScreenshot('calculator-conversion-ja-compact.png', visualScreenshotOptions)
})

test('Time Converter narrow workspace keeps the clock actions clear of the zone selector', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2025-06-15T08:30:00Z'))
  await open(page, '/?surface=timestamp', 620, 680)
  await expectWorkspaceDragRegion(page)
  await expect(page.locator('#root')).toHaveScreenshot('timestamp-zh-narrow.png', visualScreenshotOptions)
})

test('tool history visual baseline', async ({ page }) => {
  await open(page, '/?surface=calculator', 1440, 900)
  await page.evaluate(() => {
    localStorage.setItem('mootool.func-history.v1', JSON.stringify([
      { id: 2, funcType: 'calculator', summary: '8 × 7', inputText: '8 * 7', outputText: '56', extraData: null, createTime: '2025-06-15 16:30:00' },
      { id: 1, funcType: 'calculator', summary: '1 + 2', inputText: '1 + 2', outputText: '3', extraData: null, createTime: '2025-06-15 16:29:00' }
    ]))
  })
  await page.getByRole('button', { name: '历史', exact: true }).click()
  const history = page.getByRole('dialog', { name: '历史记录', exact: true })
  await expect(history.locator('article')).toHaveCount(2)
  await expect(history).toHaveScreenshot('func-history-zh-light.png', visualScreenshotOptions)
})

test('tool history compact dark filter and clear confirmation', async ({ page }) => {
  await open(page, '/?surface=calculator', 620, 640, { locale: 'en-US', theme: 'dark' }, {
    'mootool.func-history.v1': JSON.stringify([
      { id: 2, funcType: 'calculator', summary: 'Expression', inputText: '8 * 7', outputText: '56', extraData: null, createTime: '2025-06-15 16:30:00' },
      { id: 1, funcType: 'calculator', summary: 'Hexadecimal', inputText: '255', outputText: 'ff', extraData: null, createTime: '2025-06-15 16:29:00' }
    ])
  })
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'History', exact: true })
  await history.getByRole('textbox').fill('expression')
  await expect(history.locator('article')).toHaveCount(1)
  await expect(history).toHaveScreenshot('func-history-en-dark-compact.png', visualScreenshotOptions)
  await history.getByRole('button', { name: 'Clear all', exact: true }).click()
  const confirmation = page.getByRole('dialog', { name: 'Confirm action', exact: true })
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.mouse.move(0, 0)
  await expect(confirmation).toHaveScreenshot('func-history-clear-en-dark-compact.png', visualScreenshotOptions)
})

test('expression favorites visual baseline', async ({ page }) => {
  await open(page, '/?surface=regex', 1440, 900)
  await page.evaluate(() => {
    const createTime = '2025-06-15 16:30:00'
    localStorage.setItem('mootool.named-favorites.v1', JSON.stringify({
      folders: [{ id: 5, kind: 'regex', title: '常用正则', createTime }],
      favorites: [
        { id: 11, name: '邮件地址', value: '^[^@]+@[^@]+$', description: '表单校验' },
        { id: 12, name: '订单编号', value: '^MO-[0-9]+$', description: '发票与退款' }
      ].map((entry, sortOrder) => ({ ...entry, kind: 'regex', folderId: 5, sortOrder, createTime }))
    }))
  })
  await page.getByRole('button', { name: '收藏夹', exact: true }).click()
  const favorites = page.getByRole('dialog', { name: '收藏夹', exact: true })
  await expect(favorites.locator('article')).toHaveCount(2)
  await expect(favorites).toHaveScreenshot('expression-favorites-zh-light.png', visualScreenshotOptions)
})

test('Color favorites manager and save dialog have stable layouts', async ({ page }) => {
  await open(page, '/?surface=color', 1440, 900)
  await page.evaluate(() => {
    const createTime = '2025-06-15 16:30:00'
    localStorage.setItem('mootool.named-favorites.v1', JSON.stringify({
      folders: [{ id: 5, kind: 'color', title: '工作配色', createTime }],
      favorites: [
        { id: 11, name: '晨光', value: '#DE8F7D' },
        { id: 12, name: '海蓝', value: '#4F83CC' },
        { id: 13, name: '薄荷', value: '#81C5A4' }
      ].map((entry, sortOrder) => ({ ...entry, kind: 'color', folderId: 5, description: '', sortOrder, createTime }))
    }))
  })
  await page.getByRole('button', { name: '收藏夹', exact: true }).click()
  const manager = page.getByRole('dialog', { name: '收藏夹', exact: true })
  await expect(manager.locator('article')).toHaveCount(3)
  await expect(manager).toHaveScreenshot('color-favorites-zh-light.png', visualScreenshotOptions)
  await manager.getByRole('button', { name: '关闭 收藏夹', exact: true }).click()
  await page.getByRole('button', { name: '收藏', exact: true }).click()
  const save = page.getByRole('dialog', { name: '颜色收藏', exact: true })
  await expect(save.locator('option:checked')).toHaveText('工作配色')
  await expect(save).toHaveScreenshot('color-favorite-save-zh-light.png', visualScreenshotOptions)
})

test('Translation word book and history visual baselines', async ({ page }) => {
  await open(page, '/?surface=translation', 1192, 900)
  await page.evaluate(() => {
    const createTime = '2025-06-15 16:30:00'
    const rows = [
      { id: 1, sourceText: 'Version control', targetText: '版本控制', sourceLang: 'en', targetLang: 'zh-CN' },
      { id: 2, sourceText: 'Quick Notes', targetText: '随手记', sourceLang: 'en', targetLang: 'zh-CN' }
    ]
    localStorage.setItem('mootool-next-tauri:translation-words:v2', JSON.stringify(rows.map((row) => ({
      ...row, createTime, modifiedTime: createTime, remark: '开发文档'
    }))))
    localStorage.setItem('mootool-next-tauri:translation-history:v2', JSON.stringify(rows.map((row) => ({
      ...row, createTime, translatorType: 'bing'
    }))))
  })
  await page.getByRole('tab', { name: '单词本', exact: true }).click()
  const words = page.locator('.translation-record-layout')
  await expect(words.locator('.translation-record')).toHaveCount(2)
  await expect(words.getByRole('textbox', { name: '备注（可选）' })).toHaveValue('开发文档')
  await expect(words).toHaveScreenshot('translation-words-zh-light.png', visualScreenshotOptions)
  await page.getByRole('tab', { name: '历史记录', exact: true }).click()
  const history = page.locator('.translation-history')
  await expect(history.locator('article')).toHaveCount(2)
  await expect(history).toHaveScreenshot('translation-history-zh-light.png', visualScreenshotOptions)
})

test('QR recognition and history visual baselines', async ({ page }) => {
  await open(page, '/?surface=qrcode', 1192, 900)
  await generateQrcodePreview(page)
  const png = await page.locator('.qrcode-preview-panel img').getAttribute('src')
  await page.getByRole('tab', { name: '识别', exact: true }).click()
  await page.locator('input[type="file"]').nth(1).setInputFiles({
    name: 'mootool-qrcode.png', mimeType: 'image/png', buffer: Buffer.from(png!.split(',')[1], 'base64')
  })
  const recognition = page.locator('.qrcode-recognize-layout')
  await expect(recognition.getByRole('textbox', { name: '识别结果' })).toHaveText('https://github.com/rememberber/MooTool')
  await expect(page.getByRole('status').filter({ hasText: '二维码识别完成' })).toBeVisible()
  await page.locator('.toast--success .toast__dismiss').click()
  await expect(recognition).toHaveScreenshot('qrcode-recognize-zh-light.png', visualScreenshotOptions)
  await page.getByRole('tab', { name: '历史', exact: true }).click()
  const history = page.locator('.qrcode-history')
  await expect(history.locator('article')).toHaveCount(2)
  await expect(history).toHaveScreenshot('qrcode-history-zh-light.png', visualScreenshotOptions)
})

test('Time Converter full-screen clock visual baseline', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2025-06-15T08:31:00Z'))
  await open(page, '/?surface=timestamp', 1440, 900)
  await page.getByRole('button', { name: 'UTC', exact: true }).click()
  await page.getByRole('button', { name: '大屏时钟', exact: true }).click()
  const clock = page.getByRole('dialog', { name: '大屏时钟', exact: true })
  await expect(clock.locator('strong')).toHaveText('08:31:00')
  await expect(clock).toHaveScreenshot('timestamp-clock-zh-light.png', visualScreenshotOptions)
})

test('JSON resizers and conversion panel are keyboard reachable', async ({ page }) => {
  await open(page, '/?surface=json')
  const separators = page.getByRole('separator')
  await expect(separators).toHaveCount(1)
  const initial = await separators.first().getAttribute('aria-valuenow')
  await separators.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(separators.first()).not.toHaveAttribute('aria-valuenow', initial ?? '')
  const more = page.getByRole('button', { name: '更多工具', exact: true })
  await more.press('Enter')
  const inspector = page.locator('.json-inspector')
  await expect(inspector.getByRole('button', { name: '关闭' })).toBeFocused()
  await expect(inspector.getByRole('button', { name: 'JSON 转 XML' })).toBeVisible()
  await expect(inspector).toHaveScreenshot('json-inspector-zh-light.png', visualScreenshotOptions)
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
})

async function mockJsonFile(page: Page) {
  await page.route('**/src/platform/api/vaultApi.ts', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      vaultApi.snapshot = async () => ({ ...browserSnapshot, rootPath: '/fixtures/json',
        files: [{ relativePath: 'sample.json', sizeBytes: 84, modifiedAt: 1 }] });
      vaultApi.read = async relativePath => ({ relativePath, fingerprint: relativePath, modifiedAt: 1,
        content: JSON.stringify({ name: 'MooTool', tools: [{ name: 'JSON', local: true }, { name: 'PDF', local: true }] }, null, 2) });
    ` })
  })
}

async function expectSingleFieldFocus(page: Page, selector: string) {
  const field = page.locator(selector)
  const input = field.locator('input')
  await input.blur() // History dialogs focus the search field on open.
  for (const style of ['modern', 'quiet', 'smartisan', 'miui-v5', 'hero', 'claude']) {
    await test.step(`${selector} · ${style}`, async () => {
      await page.evaluate(value => { document.documentElement.dataset.interfaceStyle = value }, style)
      await input.hover()
      const restingShadow = await field.evaluate(element => getComputedStyle(element).boxShadow)
      await expect(input).toHaveCSS('box-shadow', 'none')
      await input.click()
      await expect(input).toBeFocused()
      await expect(field).not.toHaveCSS('box-shadow', restingShadow)
      await expect(input).toHaveCSS('box-shadow', 'none')
      await expect(input).toHaveCSS('outline-style', 'none')
      await expect(input).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(input).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)')
      expect(await input.evaluate(el => el.offsetHeight <= el.parentElement!.clientHeight)).toBe(true)
      await input.press('Tab')
      await expect(field).toHaveCSS('box-shadow', restingShadow)
    })
  }
}

for (const [surface, selector, tab] of [
  ['quick-note', '.quick-note-search'],
  ['json', '.json-vault__search'],
  ['host', '.host-profile-search'],
  ['variables', '.variables-search'],
  ['regex', '.regex-common__search', 'Common patterns'],
  ['translation', '.translation-record-search', 'History']
] as const) {
  test(`${surface} search draws one focus ring around the icon and input`, async ({ page }) => {
    if (surface === 'json') await mockJsonFile(page)
    await open(page, `/?surface=${surface}`, 760, 800, { locale: 'en-US', theme: 'dark' })
    if (tab) await page.getByRole('tab', { name: tab }).click()
    await expectSingleFieldFocus(page, selector)
  })
}

test('HTTP search and timeout fields draw one focus ring and contain their inputs', async ({ page }) => {
  await open(page, '/?surface=http', 1192, 900, { locale: 'en-US', theme: 'light' })
  await expectSingleFieldFocus(page, '.http-collection-panel > header label')
  await expectSingleFieldFocus(page, '.http-timeout')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await expectSingleFieldFocus(page, '.http-history-search')
})

test('operation history search draws one focus ring around the icon and input', async ({ page }) => {
  await open(page, '/', 1192, 900, { locale: 'en-US', theme: 'light' })
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Operation history', exact: true }).click()
  await expectSingleFieldFocus(page, '.history-toolbar label')
})

test('JSON file workspace with the inspector open', async ({ page }) => {
  await mockJsonFile(page)
  await open(page, '/?surface=json', 1192, 900)
  await expect(page.locator('.json-editor .cm-content')).toContainText('MooTool')
  await page.locator('.json-toolbar').getByRole('button', { name: '更多工具' }).click()
  await expect(page.locator('.json-inspector')).toBeVisible()
  await expect(page.locator('.json-editor .cm-gutters')).toHaveCSS('width', '62px')
  await expect(page.locator('#root')).toHaveScreenshot('json-file-inspector-zh-light.png', visualScreenshotOptions)
})

test('Vault Git working changes visual baseline', async ({ page }) => {
  await page.route('**/src/platform/api/quickNoteGitApi.ts', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      quickNoteGitApi.status = async () => ({
        ...emptyStatus(), available: true, repository: true, branch: 'main', ahead: 2, behind: 1,
        remote: 'https://example.invalid/notes.git',
        changes: ['Work/Release.md', 'Inbox.md', 'Archive/Changelog.md'].map((path, i) => ({
          path, status: [' M', '??', ' D'][i], conflict: false
        }))
      });
      quickNoteGitApi.diff = async ({ path }) => ({ files: [{
        path, status: ' M', preview: 'text',
        before: ['# Release notes', '', 'Version 1.0', '', '- Review notes', '- Export draft'].join('\\n'),
        after: ['# Release notes', '', 'Version 1.1', '', '- Review notes', '- Export PDF', '- Publish'].join('\\n')
      }] });
    ` })
  })
  await open(page, '/?surface=quick-note', 1080, 820, { locale: 'en-US', theme: 'dark' })
  await page.getByRole('button', { name: 'Git sync (3)', exact: true }).click()
  const git = page.getByRole('dialog', { name: 'Quick Note Vault Git' })
  await git.getByRole('button', { name: /Release.md/ }).click()
  await expect(git.locator('.git-diff-editor').last()).toContainText('Publish')
  await expect(git.getByRole('button', { name: 'Commit all changes' })).toBeInViewport({ ratio: 1 })
  await page.mouse.move(0, 0)
  await expect(git).toHaveScreenshot('vault-git-changes-en-dark.png', visualScreenshotOptions)
})

test('Quick Note file workspace with Markdown headings and lists', async ({ page }) => {
  await open(page, '/?surface=quick-note', 1192, 900, { locale: 'zh-CN', theme: 'light' }, {
    'mootool-next-tauri:quick-notes:v1': JSON.stringify([{
      id: 'Sample.md', relativePath: 'Sample.md', title: 'Sample', syntax: 'text/markdown',
      content: '# Sample\n\n## Tools\n\n- JSON\n- PDF\n\n**MooTool**',
      fontName: 'ui-monospace', fontSize: 14, lineSpacing: 1, createdAt: 1, updatedAt: 1
    }])
  })
  await expect(page.locator('.quick-note-content .cm-content')).toContainText('MooTool')
  await expect(page.locator('.quick-note-content .cm-gutters')).toHaveCSS('width', '58px')
  await expect(page.locator('#root')).toHaveScreenshot('quick-note-file-zh-light.png', visualScreenshotOptions)
})

test('JSON toolbar tooltip stays inside the compact window', async ({ page }) => {
  await open(page, '/?surface=json', 1080, 820, { locale: 'en-US', theme: 'dark' })
  await page.locator('.json-toolbar').getByRole('button', { name: 'More tools' }).hover()
  await expect(page.getByRole('tooltip')).toHaveText('More tools')
  await expect(page).toHaveScreenshot('json-toolbar-tooltip-en-dark.png', {
    ...visualScreenshotOptions, clip: { x: 760, y: 0, width: 320, height: 96 }
  })
})

test('JSON visual path picker shows the selected subtree alongside its path', async ({ page }) => {
  await mockJsonFile(page)
  await open(page, '/?surface=json')
  await page.getByRole('button', { name: '更多工具', exact: true }).click()
  await page.getByRole('button', { name: '可视化选择' }).click()
  const picker = page.getByRole('dialog', { name: '选择 JSON Path' })
  const tools = picker.getByRole('button', { name: /^tools.*\$\.tools$/ })
  await tools.click()
  await expect(picker.locator('pre')).toContainText('PDF')
  await page.mouse.move(0, 0)
  await expect(picker).toHaveScreenshot('json-path-picker-zh-light.png', visualScreenshotOptions)
  await tools.dblclick()
  await expect(picker).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'JSONPath' })).toHaveValue('$.tools')
})

test('tool surfaces load on first visit instead of at shell startup', async ({ page }) => {
  const requested = new Set<string>()
  page.on('request', (request) => requested.add(request.url()))
  await open(page, '/')
  expect([...requested].some((url) => url.includes('/features/json/JsonToolSurface.tsx'))).toBe(false)
  expect([...requested].some((url) => url.includes('/features/qrcode/QrcodeSurface.tsx'))).toBe(false)

  await page.getByRole('button', { name: 'JSON', exact: true }).click()
  await expect(page.locator('.json-workbench')).toBeVisible()
  expect([...requested].some((url) => url.includes('/features/json/JsonToolSurface.tsx'))).toBe(true)
  expect([...requested].some((url) => url.includes('/features/qrcode/QrcodeSurface.tsx'))).toBe(false)
})

test('dark theme visual baseline', async ({ page }) => {
  await open(page, '/?surface=json', 1366, 820, { locale: 'zh-CN', theme: 'dark' })
  await expect(page.locator('#root')).toHaveScreenshot('json-workbench-dark.png', { maxDiffPixelRatio: 0.01 })
})

for (const fontSize of [12, 18] as const) {
  test(`shell remains usable at ${fontSize}px interface font size`, async ({ page }) => {
    await open(page, '/', 1280, 760, { locale: 'zh-CN', theme: 'light', fontSize })
    await expect(page.locator('.app-shell')).toHaveScreenshot(`shell-font-${fontSize}.png`, visualScreenshotOptions)
  })
}

test('Formatter file visual baseline with original and formatted XML', async ({ page }) => {
  await open(page, '/?surface=reformat', 1192, 920)
  await page.getByRole('tab', { name: '文件', exact: true }).click()
  await page.getByRole('combobox', { name: '类型' }).selectOption('xml')
  const pick = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '选择文件' }).click()
  await (await pick).setFiles({
    name: 'tool.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<root><tool id="mootool"><name>MooTool</name></tool></root>')
  })
  await page.getByRole('button', { name: '格式化', exact: true }).click()
  await expect(page.getByRole('textbox', { name: '格式化结果' }).locator('.cm-line')).toHaveCount(5)
  await page.locator('.toast--success .toast__dismiss').click()
  await page.mouse.move(0, 0)
  await expect(page.locator('#root')).toHaveScreenshot('reformat-file-zh-light.png', visualScreenshotOptions)
})

test('runtime options visual baseline', async ({ page }) => {
  await open(page, '/?surface=runtime', 1192, 900)
  await page.getByRole('tab', { name: 'Node.js' }).click()
  await page.getByRole('button', { name: '运行参数' }).click()
  const dialog = page.getByRole('dialog', { name: '运行参数 · Node.js' })
  await expect(dialog.getByRole('textbox', { name: '程序参数' })).toBeFocused()
  await expect(dialog).toHaveCSS('width', '640px')
  await expect(dialog).toHaveScreenshot('runtime-options-zh-light.png', visualScreenshotOptions)
})

test('regex common patterns visual baseline', async ({ page }) => {
  await open(page, '/?surface=regex', 1192, 920)
  await page.getByRole('tab', { name: '常用正则' }).click()
  await expect(page.locator('.common-pattern-list button')).toHaveCount(21)
  await page.mouse.move(0, 0)
  await expect(page.locator('#root')).toHaveScreenshot('regex-common-zh-light.png', visualScreenshotOptions)
})
