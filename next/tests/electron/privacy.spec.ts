import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('private mode skips automatic history and draft writes; environment reveal and export are scoped', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mootool-privacy-e2e-'))
  const marker = 'SYNTHETIC_MOOTOOL_PRIVACY_VALUE'
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${directory}`],
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0', HOME: directory, USERPROFILE: directory, MOOTOOL_PRIVACY_TEST_KEY: marker }
  })
  try {
    const page = await app.firstWindow()
    await page.locator('.tool-button').first().waitFor()
    await page.evaluate(() => window.mootool.updateSettings({ general: { autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN' } }))
    const toggle = page.locator('.sidebar-private-toggle')
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await page.evaluate(async () => {
      await window.mootool.saveHistory({ funcType: 'privacyTest', inputText: 'previous synthetic', outputText: 'old' })
      await window.mootool.saveToolDraft('regex', JSON.stringify({ pattern: 'previous' }))
    })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).privacy.privateMode)).toBe(true)
    await page.evaluate(async () => {
      await window.mootool.saveHistory({ funcType: 'privacyTest', inputText: 'private synthetic', outputText: 'new' })
      await window.mootool.saveToolDraft('regex', JSON.stringify({ pattern: 'private-direct' }))
    })
    expect(await page.evaluate(async () => (await window.mootool.listHistory({ funcType: 'privacyTest' })).map(row => row.inputText))).toEqual(['previous synthetic'])
    expect(await page.evaluate(() => window.mootool.getToolDraft('regex'))).toContain('previous')

    await page.locator('.tool-button').filter({ hasText: '正则' }).click()
    await page.locator('#regex-expression').fill('SYNTHETIC_PRIVATE_DRAFT')
    await expect.poll(() => page.locator('#regex-expression').inputValue()).toBe('SYNTHETIC_PRIVATE_DRAFT')
    expect((await page.evaluate(() => localStorage.getItem('mootool.regex.draft'))) ?? '').not.toContain('SYNTHETIC_PRIVATE_DRAFT')
    expect((await page.evaluate(() => window.mootool.getToolDraft('regex'))) ?? '').not.toContain('SYNTHETIC_PRIVATE_DRAFT')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).privacy.privateMode)).toBe(false)
    expect((await page.evaluate(() => window.mootool.getToolDraft('regex'))) ?? '').not.toContain('SYNTHETIC_PRIVATE_DRAFT')
    await page.evaluate(() => window.mootool.saveHistory({ funcType: 'crypto', inputText: 'synthetic ciphertext', outputText: 'synthetic password', extraData: 'random|password' }))
    expect(await page.evaluate(() => window.mootool.listHistory({ funcType: 'crypto' }))).toEqual([])

    // Inject only the synthetic marker into this isolated Electron main process,
    // so Windows launchers cannot strip it. Scope-specific IPC remains real.
    await app.evaluate((_, value) => { process.env.MOOTOOL_PRIVACY_TEST_KEY = value }, marker)
    await page.locator('.tool-button').filter({ hasText: '环境变量' }).click()
    await page.getByRole('textbox', { name: '按变量名称搜索' }).fill('MOOTOOL_PRIVACY_TEST_KEY')
    const row = page.locator('.environment-table tbody tr').filter({ hasText: 'MOOTOOL_PRIVACY_TEST_KEY' })
    await expect(row).toHaveCount(1)
    await expect(row).not.toContainText(marker)
    await expect(row.locator('[title]').filter({ hasText: marker })).toHaveCount(0)
    await row.getByRole('button', { name: '显示 MOOTOOL_PRIVACY_TEST_KEY' }).click()
    await expect(row).toContainText(marker)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(row).not.toContainText(marker)
    await row.getByRole('button', { name: '显示 MOOTOOL_PRIVACY_TEST_KEY' }).click()
    await page.getByRole('textbox', { name: '按变量名称搜索' }).fill('MOOTOOL_PRIVACY_TEST')
    await expect(row).not.toContainText(marker)
    await row.getByRole('button', { name: '显示 MOOTOOL_PRIVACY_TEST_KEY' }).click()
    await row.getByRole('button', { name: '隐藏 MOOTOOL_PRIVACY_TEST_KEY' }).click()
    await expect(row).not.toContainText(marker)

    // Only the synthetic filtered row is written, not unrelated environment data.
    const output = join(directory, 'synthetic-redacted.txt')
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }) }, output)
    await page.getByRole('button', { name: '脱敏导出' }).click()
    await expect.poll(() => readFile(output, 'utf8').catch(() => '')).toBe('MOOTOOL_PRIVACY_TEST_KEY=[REDACTED]')
    await page.getByRole('button', { name: '导出原值…', exact: true }).click()
    const confirmation = page.getByRole('dialog')
    await expect(confirmation).toContainText('1 个值')
    await confirmation.getByRole('button', { name: '取消' }).click()
    expect(await readFile(output, 'utf8')).not.toContain(marker)
  } finally {
    await app.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('failed settings hydration and pending/rejected private-mode disable do not permit automatic local drafts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mootool-privacy-failure-e2e-'))
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${directory}`],
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0', HOME: directory, USERPROFILE: directory }
  })
  try {
    const page = await app.firstWindow()
    const toggle = page.locator('.sidebar-private-toggle')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('settings:get')
      ipcMain.handle('settings:get', () => { throw new Error('synthetic settings read failure') })
      ipcMain.removeHandler('settings:update')
      ipcMain.handle('settings:update', async () => {
        await new Promise(resolve => setTimeout(resolve, 1500))
        throw new Error('synthetic settings update failure')
      })
    })
    await page.reload()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await page.locator('.tool-button').filter({ hasText: '正则' }).click()
    await page.locator('#regex-expression').fill('SYNTHETIC_UNHYDRATED')
    expect(await page.evaluate(() => localStorage.getItem('mootool.regex.draft'))).toBeNull()
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await page.locator('#regex-expression').fill('SYNTHETIC_PENDING_DISABLE')
    expect(await page.evaluate(() => localStorage.getItem('mootool.regex.draft'))).toBeNull()
    await page.getByText('synthetic settings update failure', { exact: false }).count()
    await page.waitForTimeout(1700)
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await page.locator('#regex-expression').fill('SYNTHETIC_FAILED_DISABLE')
    expect(await page.evaluate(() => localStorage.getItem('mootool.regex.draft'))).toBeNull()
  } finally {
    await app.close()
    await rm(directory, { recursive: true, force: true })
  }
})
