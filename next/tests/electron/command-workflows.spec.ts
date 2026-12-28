import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a named processing workflow saves metadata only, previews exact JSON values, and restores after restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mootool-workflows-'))
  let app: ElectronApplication | undefined
  const launch = async () => {
    app = await electron.launch({
      args: ['.', `--user-data-dir=${directory}`],
      cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0' }
    })
    const page = await app.firstWindow()
    await page.locator('.tool-button').first().waitFor()
    await page.evaluate(() => window.mootool.updateSettings({
      general: { autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN' }
    }))
    await page.getByRole('button', { name: '搜索', exact: true }).click()
    await page.getByRole('button', { name: '处理组合', exact: true }).click()
    return page
  }
  try {
    let page = await launch()
    await page.getByLabel('组合名称', { exact: true }).fill('提取大整数')
    await page.getByRole('button', { name: '添加步骤', exact: true }).click()
    await page.getByLabel('处理步骤 2', { exact: true }).selectOption('json-pointer')
    await page.getByLabel('JSON Pointer（例如 /data/id） 2', { exact: true }).fill('/data/id')
    const content = '{"data":{"id":12345678901234567890},"secret":"SYNTHETIC_TEST_ONLY"}'
    await page.getByLabel('输入文本', { exact: true }).fill(content)
    await page.getByRole('button', { name: '运行并预览' }).click()
    await expect(page.getByLabel('结果预览', { exact: true })).toHaveValue('12345678901234567890')
    await page.getByRole('button', { name: '保存组合', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: '组合已保存' })).toBeVisible()
    const preferences = await page.evaluate(() => window.mootool.getCommandPaletteState())
    expect(preferences.workflows?.[0]?.name).toBe('提取大整数')
    expect(JSON.stringify(preferences)).not.toContain('SYNTHETIC_TEST_ONLY')
    expect(JSON.stringify(preferences)).not.toContain('12345678901234567890')
    await app!.close(); app = undefined
    page = await launch()
    await page.getByLabel('已保存的组合', { exact: true }).selectOption({ label: '提取大整数' })
    await expect(page.getByLabel('组合名称', { exact: true })).toHaveValue('提取大整数')
    await expect(page.getByLabel('输入文本', { exact: true })).toHaveValue('')
    await expect(page.getByLabel('结果预览', { exact: true })).toHaveValue('')
    await page.getByLabel('输入文本', { exact: true }).fill('{"data":{"id":42}}')
    await page.getByRole('button', { name: '运行并预览' }).click()
    await expect(page.getByLabel('结果预览', { exact: true })).toHaveValue('42')
    await page.getByRole('button', { name: '删除组合', exact: true }).click()
    await page.getByRole('button', { name: '删除组合', exact: true }).click()
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getCommandPaletteState()).workflows?.length ?? 0)).toBe(0)
  } finally {
    await app?.close()
    await rm(directory, { recursive: true, force: true })
  }
})
