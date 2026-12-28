import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtemp, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'

test('HTTP folders, environment credentials, and redacted/private history use an isolated profile', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'mootool-http-workspace-'))
  const received: Array<{ url?: string; authorization?: string }> = []
  const server = createServer((req, res) => {
    received.push({ url: req.url, authorization: req.headers.authorization })
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Set-Cookie', 'local-fixture=synthetic-response-cookie')
    res.end(JSON.stringify({ data: 'synthetic-response-body' }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture address')
  const app = await electron.launch({ args: ['.', `--user-data-dir=${profile}`], cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test' } })
  try {
    // Use a disposable key inside this isolated native test only, without accessing the owner's OS keychain.
    // Production code has no fallback codec and tests fail-closed behavior separately below.
    await app.evaluate(({ safeStorage }) => {
      const { randomBytes, createCipheriv, createDecipheriv } = process.getBuiltinModule('node:crypto')!
      const key = randomBytes(32)
      Object.assign(safeStorage, {
        isEncryptionAvailable: () => true,
        getSelectedStorageBackend: () => 'gnome_libsecret',
        encryptString(value: string) {
          const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce)
          return Buffer.concat([nonce, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()])
        },
        decryptString(data: Buffer) {
          const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
          decipher.setAuthTag(data.subarray(-16))
          return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8')
        }
      })
    })
    const page = await app.firstWindow()
    await page.locator('.tool-button').first().waitFor()
    await page.evaluate(() => window.mootool.updateSettings({ general: { autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN' } }))
    await page.locator('.tool-button').filter({ hasText: 'HTTP 请求' }).click()
    await page.getByRole('button', { name: '配置环境' }).click()
    const envDialog = page.getByRole('dialog', { name: '配置环境' })
    await envDialog.getByLabel('环境名称').fill('Local fixture')
    await envDialog.getByLabel('基准 URL').fill(`http://127.0.0.1:${address.port}`)
    await envDialog.getByLabel('普通变量（每行 KEY=value）').fill('tenant=demo')
    await envDialog.getByLabel('凭据名称').fill('TOKEN')
    await envDialog.getByLabel('新凭据值').fill('synthetic-credential')
    await envDialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(envDialog).toHaveCount(0)
    const environments = await page.evaluate(() => window.mootool.listHttpEnvironments())
    expect(environments[0].secretNames).toEqual(['TOKEN'])
    expect(JSON.stringify(environments)).not.toContain('synthetic-credential')
    await page.getByTestId('http-url').fill('{{baseUrl}}/echo?token=synthetic-query')
    await page.getByRole('tab', { name: 'Headers', exact: true }).click()
    await page.getByRole('button', { name: '添加参数' }).click()
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Authorization')
    await page.getByRole('textbox', { name: 'Value', exact: true }).fill('Bearer {{secret:TOKEN}}')
    await page.getByTestId('http-send').click()
    await expect(page.getByTestId('http-response')).toContainText('synthetic-response-body')
    expect(received).toEqual([{ url: '/echo?token=synthetic-query', authorization: 'Bearer synthetic-credential' }])
    const history = await page.evaluate(() => window.mootool.listHttpHistory())
    expect(history).toHaveLength(1)
    expect(JSON.stringify(history)).not.toContain('synthetic-')
    expect(history[0].url).toBe(`http://127.0.0.1:${address.port}`)
    await page.getByLabel('私密请求（不记录历史）').check()
    await page.getByTestId('http-send').click()
    await expect.poll(() => received.length).toBe(2)
    await expect(page.getByTestId('http-send')).toBeVisible()
    expect(await page.evaluate(() => window.mootool.listHttpHistory())).toHaveLength(1)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    const save = page.getByRole('dialog', { name: '请求名称' })
    await save.getByRole('textbox', { name: '请求名称', exact: true }).fill('Fixture request')
    await save.getByLabel('请求文件夹（留空为未分组）').fill('Local folder')
    await save.getByRole('button', { name: '保存', exact: true }).click()
    await expect(save).toHaveCount(0)
    await expect(page.locator('.http-saved-group-label').filter({ hasText: 'Local folder' })).toBeVisible()
    const paths = await page.evaluate(() => window.mootool.getAppPaths())
    const userData = await realpath(paths.userData)
    if (userData !== await realpath(profile)) throw new Error('Refusing to inspect non-test data')
    const path = join(userData, 'MooToolNext.db')
    const db = new DatabaseSync(path, { readOnly: true })
    try {
      expect(JSON.stringify(db.prepare('SELECT * FROM t_msg_http').all())).not.toContain('synthetic-')
      expect(JSON.stringify(db.prepare('SELECT * FROM t_http_environment').all())).not.toContain('synthetic-')
      expect(JSON.stringify(db.prepare('SELECT * FROM t_http_request_history').all())).not.toContain('synthetic-')
    } finally { db.close() }
    await app.evaluate(({ safeStorage }) => { safeStorage.isEncryptionAvailable = () => false })
    expect(await page.evaluate(() => window.mootool.getHttpStorageStatus())).toBe(false)
    await expect(page.evaluate(() => window.mootool.saveHttpEnvironment({ name: 'Locked', baseUrl: 'http://localhost', variables: {}, secrets: { TOKEN: 'synthetic-only' }, removeSecrets: [] }))).rejects.toThrow(/Secure OS storage/)
  } finally {
    await app.close()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(profile, { recursive: true, force: true })
  }
})
