import { expect, test, type Page } from '@playwright/test'

const other = '/work/项目 B'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'mootool-next-tauri:settings'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ general: { language: 'en-US' } }))
  })
})

async function switchDatabase(page: Page, directory: string) {
  await page.evaluate(directory => {
    const key = 'mootool-next-tauri:settings'
    const previous = JSON.parse(localStorage.getItem(key)!)
    const newValue = JSON.stringify({ ...previous, revision: (previous.revision || 0) + 1, data: { directory } })
    localStorage.setItem(key, newValue)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }))
  }, directory)
}

for (const kind of ['calculator', 'regex'] as const) {
  test(kind + ' uses separate drafts and pending saves across directories', async ({ page }) => {
    const field = kind === 'regex' ? 'pattern' : 'expression'
    await page.addInitScript(({ field, kind, other }) => {
      const key = 'mootool.' + kind + '.draft'
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, JSON.stringify({ [field]: '111' }))
        localStorage.setItem(key + ':' + other, JSON.stringify({ [field]: '222' }))
      }
    }, { field, kind, other })
    await page.goto('/?surface=' + kind)
    const editor = page.locator(kind === 'regex' ? '#regex-pattern' : '#calculator-expression')
    await expect(editor).toHaveValue('111')
    await editor.fill('123')
    await switchDatabase(page, other)
    await expect(editor).toHaveValue('222')
    await editor.fill('234')
    await page.reload()
    await expect(editor).toHaveValue('234')
    await switchDatabase(page, '')
    await expect(editor).toHaveValue('123')
  })
}

test('Hosts cancels the old autosave and detaches an unsaved draft from a reused ID', async ({ page }) => {
  await page.addInitScript(other => {
    for (const [suffix, name] of [['', 'Alpha'], [':' + other, 'Beta']]) {
      localStorage.setItem('mootool-next-tauri:host-profiles:v2' + suffix, JSON.stringify([{
        id: 1, name, content: '# ' + name, createTime: '2025-06-15 12:00:00', modifiedTime: '2025-06-15 12:00:00'
      }]))
    }
  }, other)
  await page.goto('/?surface=host')
  const editor = page.getByRole('textbox', { name: 'Host profile', exact: true })
  const list = page.locator('.host-profile-list')
  await expect(editor).toHaveText('# Alpha')
  await switchDatabase(page, other)
  await expect(editor).toHaveText('# Beta')
  await editor.fill('# Unsaved beta')
  await switchDatabase(page, '')
  await expect(list).toContainText('Alpha')
  await expect(editor).toHaveText('# Unsaved beta')
  await expect(page.locator('.host-name')).toHaveValue('')
  await editor.fill('# Keep detached')
  await page.clock.install()
  await page.clock.fastForward(500)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:host-profiles:v2')!)[0].content)).toBe('# Alpha')
})

test('HTTP keeps the draft but drops its save target and pending delete after a switch', async ({ page }) => {
  await page.addInitScript(other => {
    for (const [suffix, name] of [['', 'Alpha'], [':' + other, 'Beta']]) {
      localStorage.setItem('mootool-next-tauri:http-saved:v2' + suffix, JSON.stringify([{
        id: 1, name, url: 'https://example.test/' + name, method: 'GET', params: [], headers: [], cookies: [],
        body: '', bodyType: 'application/json', responseBody: '', responseHeaders: '', responseCookies: '',
        createTime: '2025-06-15 12:00:00', modifiedTime: '2025-06-15 12:00:00'
      }]))
    }
  }, other)
  await page.goto('/?surface=http')
  const entry = page.locator('.http-saved-request')
  await entry.click()
  const url = page.getByPlaceholder('https://api.example.com')
  await url.fill('https://example.test/edited')
  const remove = page.getByTitle('Delete request', { exact: true })
  await remove.click()
  await expect(page.getByRole('dialog')).toContainText('Alpha')
  await switchDatabase(page, other)
  await expect(entry).toContainText('Beta')
  await page.getByRole('dialog').getByRole('button').last().click()
  await expect(remove).toBeDisabled()
  await expect(url).toHaveValue('https://example.test/edited')
  await entry.click()
  await expect(url).toHaveValue('https://example.test/Beta')
  await switchDatabase(page, '')
  await expect(entry).toContainText('Alpha')
  await expect(remove).toBeDisabled()
})

test('open Word Book and history use the selected database even when IDs match', async ({ page }) => {
  await page.addInitScript(other => {
    for (const [suffix, sourceText] of [['', 'Alpha'], [':' + other, 'Beta']]) {
      const row = { id: 1, sourceText, targetText: sourceText + ' result', sourceLang: 'en', targetLang: 'de',
        translatorType: 'bing', remark: sourceText, createTime: '2025-06-15 12:00:00', modifiedTime: '2025-06-15 12:00:00' }
      for (const key of ['words', 'history']) {
        localStorage.setItem('mootool-next-tauri:translation-' + key + ':v2' + suffix, JSON.stringify([row]))
      }
    }
  }, other)
  await page.goto('/?surface=translation')
  await page.getByRole('tab', { name: 'Word Book' }).click()
  await page.locator('.translation-record').click()
  const note = page.getByRole('textbox', { name: 'Note (optional)' })
  await expect(note).toHaveValue('Alpha')
  await note.fill('Unfinished Alpha')
  await switchDatabase(page, other)
  await expect(note).toHaveValue('Beta')
  await switchDatabase(page, '')
  await expect(note).toHaveValue('Unfinished Alpha')
  await switchDatabase(page, other)
  await expect(note).toHaveValue('Beta')
  await page.getByRole('tab', { name: 'History' }).click()
  const row = page.locator('.translation-history article')
  await expect(row).toContainText('Beta result')
  await switchDatabase(page, '')
  await expect(row).toContainText('Alpha result')
})

test('QR history refreshes in place and deletes only from the selected database', async ({ page }) => {
  await page.addInitScript(other => {
    for (const [suffix, summary] of [['', 'Alpha'], [':' + other, 'Beta']]) {
      localStorage.setItem('mootool.func-history.v1' + suffix, JSON.stringify([{
        id: 1, funcType: 'qrCode', summary, inputText: summary, outputText: '', extraData: null, createTime: '2025-06-15 12:00:00'
      }]))
    }
  }, other)
  await page.goto('/?surface=qrcode')
  await page.getByRole('tab', { name: 'History' }).click()
  const row = page.locator('.qrcode-history article')
  await expect(row).toContainText('Alpha')
  await switchDatabase(page, other)
  await expect(row).toContainText('Beta')
  await row.getByRole('button').last().click()
  await expect(row).toHaveCount(0)
  await switchDatabase(page, '')
  await expect(row).toContainText('Alpha')
})

test('switching databases resets selected favorites and dismisses a stale deletion prompt', async ({ page }) => {
  await page.addInitScript(other => {
    const createTime = '2025-06-15 12:00:00'
    for (const [suffix, name] of [['', 'Alpha'], [':' + other, 'Beta']]) {
      localStorage.setItem('mootool.named-favorites.v1' + suffix, JSON.stringify({
        folders: [{ id: 1, kind: 'cron', title: 'Folder ' + name, createTime }],
        favorites: [{ id: 1, kind: 'cron', folderId: 1, name, value: '0 0 9 * * ?', description: '', sortOrder: 0, createTime }]
      }))
    }
  }, other)
  await page.goto('/?surface=cron')
  await page.getByRole('button', { name: 'Favorites', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Favorites', exact: true })
  await dialog.getByRole('checkbox', { name: 'Alpha' }).check()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).first().click()
  const confirm = page.getByRole('dialog', { name: 'Confirm action' })
  await expect(confirm).toBeVisible()
  await switchDatabase(page, other)
  await expect(confirm).toHaveCount(0)
  await expect(dialog.locator('article strong')).toHaveText(['Beta'])
  await expect(dialog.getByRole('checkbox', { name: 'Beta' })).not.toBeChecked()
  await switchDatabase(page, '')
  await expect(dialog.locator('article strong')).toHaveText(['Alpha'])
})

test('restoring a backup at the same path invalidates the old draft cache and skips the legacy fallback', async ({ page }) => {
  await page.route('**/src/platform/api/dataWorkspace.ts*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      getDataWorkspace = async () => ({
        key: sessionStorage.getItem('database') || 'original',
        restored: Boolean(sessionStorage.getItem('database'))
      });
      onDatabaseRestored = async refresh => {
        window.addEventListener('test-restore', refresh);
        return () => window.removeEventListener('test-restore', refresh);
      };
    ` })
  })
  await page.addInitScript(() => {
    localStorage.setItem('mootool.calculator.draft', JSON.stringify({ expression: 'legacy' }))
    localStorage.setItem('mootool.calculator.draft:original', JSON.stringify({ expression: '456' }))
    localStorage.setItem('mootool.calculator.draft:restored', JSON.stringify({ expression: '789' }))
  })
  await page.goto('/?surface=calculator')
  const editor = page.locator('#calculator-expression')
  await expect(editor).toHaveValue('456')
  const restore = (database: string) => page.evaluate(database => {
    sessionStorage.setItem('database', database)
    window.dispatchEvent(new Event('test-restore'))
  }, database)
  await restore('restored')
  await expect(editor).toHaveValue('789')
  await restore('empty')
  await expect(editor).not.toHaveValue('789')
  await expect(editor).not.toHaveValue('legacy')
  expect(await page.evaluate(() => localStorage.getItem('mootool.calculator.draft:empty'))).toBeNull()
})

test('a late HTTP response is not persisted across a settings and database boundary', async ({ page }) => {
  let complete!: () => void
  const released = new Promise<void>(resolve => { complete = resolve })
  await page.route('**/late-response', async route => {
    await released
    await route.fulfill({ status: 200, body: 'First database only' })
  })
  await page.goto('/?surface=http')
  await page.getByPlaceholder('https://api.example.com').fill(new URL('/late-response', page.url()).href)
  const started = page.waitForRequest('**/late-response')
  const ended = page.waitForResponse('**/late-response')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await started
  try {
    await switchDatabase(page, other)
    await page.getByTitle('History', { exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
  } finally {
    complete()
  }
  const response = await ended
  await response.finished()
  // A settings revision is a conservative privacy barrier, including a
  // private-on then private-off transition while an HTTP request is pending.
  await page.waitForTimeout(250)
  expect(await page.evaluate(() => localStorage.getItem('mootool-next-tauri:http-history:v2'))).toBeNull()
  expect(await page.evaluate(other => localStorage.getItem('mootool-next-tauri:http-history:v2:' + other), other)).toBeNull()
})

test('a pending automatic translation does not send text from the previous database', async ({ page }) => {
  await page.route('**/src/platform/api/translationApi.ts*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      translationApi.translate = async request => {
        document.body.dataset.translated = request.text;
        return { text: 'Translated', provider: 'bing', fallbackUsed: false };
      };
    ` })
  })
  await page.clock.install()
  await page.goto('/?surface=translation')
  const editor = page.locator('.translation-source-editor .cm-content')
  await editor.fill('Before switching')
  await switchDatabase(page, other)
  await page.clock.fastForward(800)
  await expect(page.locator('body')).not.toHaveAttribute('data-translated')
  await expect(editor).toHaveText('Before switching')
  await editor.fill('New input')
  await page.clock.fastForward(800)
  await expect(page.locator('body')).toHaveAttribute('data-translated', 'New input')
})

test('switching galleries cancels pending deletion and prevents late writes to the new directory', async ({ page }) => {
  await page.goto('/?surface=image')
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
  const gallery = page.locator('.image-library')
  const load = async () => {
    await page.locator('input[type=file]').setInputFiles({
      name: 'shared.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')
    })
    await expect(gallery.locator('article')).toHaveCount(1)
  }
  await load()
  await switchDatabase(page, other)
  await expect(gallery.locator('article')).toHaveCount(0)
  await load()
  await gallery.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await switchDatabase(page, '')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(gallery.locator('article')).toHaveCount(1)
  expect(await page.evaluate(async other => {
    const { workspaceImageApi } = await import('/src/platform/api/imageApi.ts')
    const stale = workspaceImageApi(other)
    const results = await Promise.allSettled([
      stale.delete(['shared.png']),
      stale.rename('shared.png', 'unexpected.png'),
      stale.save({ name: 'unexpected.png', width: 1, height: 1, createOnly: true, dataUrl: document.createElement('canvas').toDataURL() })
    ])
    return results.map(item => item.status)
  }, other)).toEqual(['rejected', 'rejected', 'rejected'])
  await switchDatabase(page, other)
  await expect(gallery.getByRole('checkbox', { name: 'Select shared.png' })).toBeVisible()
})

for (const legacy of [false, true]) {
  test('backup restore confirms the source and target before writing ' + (legacy ? 'legacy data' : 'checked data'), async ({ page }) => {
    await page.route('**/src/platform/api/backupApi.ts', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        backupApi.chooseImportDirectory = async () => '/backup';
        backupApi.preview = async () => ({
          sourcePath: '/backup', dataDirectory: '/projects/current', confirmation: 'preview-42',
          manifest: { appVersion: '0.1.0-rc.6', databaseSchemaVersion: 17, createdAt: 1780000000000,
            imageCount: 12, vaultFileCount: ${legacy} ? 0 : 23, vaultIncluded: !${legacy},
            ...(${legacy} ? { formatVersion: 2 } : { formatVersion: 4, activeFiles: { json: 'Project/example.json', quickNote: 'Guides/工作.md' }, quickNotes: { noteCount: 7 }, contentSha256: 'a'.repeat(64) }) }
        });
        backupApi.importFrom = async (directory, confirmation) => {
          sessionStorage.setItem('restore', JSON.stringify([directory, confirmation]));
          if (!${legacy}) throw new Error('backup content checksum mismatch');
          return { rollbackPath: '/projects/current/restore-rollbacks/42' };
        };
      ` })
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.locator('.settings-page')
    await settings.getByRole('button', { name: 'Data & Backup', exact: true }).click()
    const restore = settings.getByRole('button', { name: 'Restore from backup' })
    const dialog = page.getByRole('dialog')
    await restore.click()
    await expect(dialog).toContainText('/projects/current')
    await expect(dialog).toContainText('/backup')
    await expect(dialog).toContainText('Images: 12 · JSON documents: ' + (legacy ? 0 : 23))
    await expect(dialog).toContainText(legacy ? 'No Quick Notes included' : 'Quick Notes: 7')
    if (legacy) {
      await expect(dialog).toContainText('no checksum')
      await expect(dialog).toContainText('No JSON Vault included')
    } else {
      await expect(dialog).toContainText('Last Quick Note · Guides/工作.md')
      await expect(dialog).toContainText('Last JSON document · Project/example.json')
    }
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    expect(await page.evaluate(() => sessionStorage.getItem('restore'))).toBeNull()
    await restore.click()
    await dialog.getByRole('button', { name: 'Restore from backup' }).click()
    await expect(settings.getByRole('status')).toContainText(legacy ? '/projects/current/restore-rollbacks/42' : 'Your data was not replaced')
    expect(await page.evaluate(() => sessionStorage.getItem('restore'))).toBe(JSON.stringify(['/backup', 'preview-42']))
  })
}

test('changing the destination invalidates a migration preview and dismisses its confirmation', async ({ page }) => {
  await page.route('**/src/platform/api/productImportApi.ts', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      productImportApi.chooseSourceDirectory = async () => '/profile';
      productImportApi.preview = async () => ({
        sourceProduct: 'nextElectron', sourceDirectory: '/profile', fingerprint: 'abc',
        target: { confirmation: 'target', locations: {
          database: '/data/db', quickNotes: '/data/notes', jsonVault: '/data/json', images: '/data/images'
        } },
        items: { quickNotes: 1 }, totalItems: 1, warnings: []
      });
      productImportApi.run = async () => {
        sessionStorage.setItem('import-attempt', 'true');
        throw { code: 'product_import_target_changed', message: 'destination changed' };
      };
    ` })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.settings-page').getByRole('button', { name: 'Data & Backup', exact: true }).click()
  const choose = page.getByRole('button', { name: 'Choose Electron data directory' })
  const start = page.getByRole('button', { name: 'Back up and import' })
  await choose.click()
  await start.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('/data/db')
  await switchDatabase(page, other)
  await expect(dialog).toHaveCount(0)
  await expect(start).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('import-attempt'))).toBeNull()
  await choose.click()
  await start.click()
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.locator('.settings-import-status')).toHaveText('The destination changed. Scan again before importing.')
  await expect(start).toHaveCount(0)
})
