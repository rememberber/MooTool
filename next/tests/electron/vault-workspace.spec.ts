import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const launch = (root: string) => electron.launch({
  args: ['.', `--user-data-dir=${join(root, 'user')}`], cwd: process.cwd(),
  env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0' }
})
const show = (page: Page, name: string) => page.locator('.tool-button').filter({ hasText: name }).click()
const selectedJson = (page: Page) => page.locator('.vault-tree [aria-selected="true"]')
const selectedNote = (page: Page) => page.locator('.quick-note-tree [aria-selected="true"]')
const savedPaths = async (root: string) => Object.values(JSON.parse(await readFile(join(root, 'user', 'mootool-next.json'), 'utf8')).vaultActiveFiles)

test('navigates a Markdown note by heading in the editor, preview and split views', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mootool-quick-note-outline-'))
  let app: ElectronApplication | undefined
  try {
    const filler = Array.from({ length: 45 }, (_, index) => `Paragraph ${index + 1}\n\n`).join('')
    const markdown = [
      '# **中文** &amp; headings',
      '## Repeated',
      '```md\n# Inside a code block\n```',
      `${filler}## Repeated`,
      'Setext title\n------------',
      filler
    ].join('\n\n')
    await mkdir(join(root, 'notes'))
    await writeFile(join(root, 'notes', 'Outline.md'), markdown.replaceAll('\n', '\r\n'))
    app = await launch(root)
    const page = await app.firstWindow()
    await page.evaluate((root) => window.mootool.updateSettings({ vault: { quickNotePath: `${root}/notes` } }), root)
    await show(page, '随手记')
    const editor = page.getByLabel('笔记内容', { exact: true })
    await expect(page.getByLabel('语法')).toHaveValue('text/markdown')
    const toggle = page.getByRole('button', { name: '大纲', exact: true })
    const outline = page.getByRole('navigation', { name: '大纲' })
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(outline.getByRole('button')).toHaveText(['中文 & headings', 'Repeated', 'Repeated', 'Setext title'])

    const repeated = outline.getByRole('button', { name: 'Repeated', exact: true })
    const secondHeadingLine = markdown.slice(0, markdown.lastIndexOf('## Repeated')).split('\n').length
    const activeLineNumber = page.locator('.cm-lineNumbers .cm-activeLineGutter')
    await repeated.last().click()
    await expect(editor).toBeFocused()
    await expect(activeLineNumber).toHaveText(String(secondHeadingLine))

    const previewTarget = page.locator('.quick-note-preview').getByRole('heading', { name: 'Repeated', exact: true }).last()
    for (const mode of ['预览', '分栏']) {
      await page.getByRole('tab', { name: mode }).click()
      await repeated.first().click()
      await expect(previewTarget).not.toBeInViewport()
      await repeated.last().click()
      await expect(previewTarget).toBeInViewport()
    }
    await expect(activeLineNumber).toHaveText(String(secondHeadingLine))

    await editor.fill('## Updated\n\n### Nested')
    await expect(outline.getByRole('button')).toHaveText(['Updated', 'Nested'])
    await editor.fill('Plain body')
    await expect(outline.getByText('暂无 Markdown 标题')).toBeVisible()
    await page.getByLabel('语法').selectOption('text/plain')
    await expect(toggle).toHaveCount(0)
    await expect(outline).toHaveCount(0)
    await page.getByLabel('语法').selectOption('text/markdown')
    await expect(outline).toBeVisible()
    await toggle.click()
    await expect(outline).toHaveCount(0)
  } finally { await app?.close(); await rm(root, { recursive: true, force: true }) }
})

test('opens Quick Note web links in the system browser without leaving the preview', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mootool-quick-note-links-'))
  let app: ElectronApplication | undefined
  try {
    await mkdir(join(root, 'notes'))
    await writeFile(join(root, 'notes', 'Links.md'), [
      '[Markdown link](https://example.test/guide?q=note#intro)',
      '<a href="http://example.test/page" target="_blank"><strong>HTML link</strong></a>',
      '[Local link](other.md)',
      '[Jump to section](#section)',
      '<h2 id="section">Section</h2>'
    ].join('\n\n'))
    const electronApp = app = await launch(root)
    await electronApp.evaluate(({ shell }) => {
      const openedLinks: string[] = []
      Reflect.set(globalThis, 'openedQuickNoteLinks', openedLinks)
      shell.openExternal = async (url) => { openedLinks.push(url) }
    })
    const openedLinks = () => electronApp.evaluate(() => Reflect.get(globalThis, 'openedQuickNoteLinks'))
    const page = await electronApp.firstWindow()
    await page.evaluate((root) => window.mootool.updateSettings({ vault: { quickNotePath: `${root}/notes` } }), root)
    await show(page, '随手记')
    await page.getByRole('tab', { name: '预览' }).click()

    const initialUrl = page.url()
    const preview = page.locator('.quick-note-preview')
    await preview.getByText('HTML link', { exact: true }).click()
    await expect.poll(openedLinks).toEqual(['http://example.test/page'])
    await expect(page).toHaveURL(initialUrl)

    await page.getByRole('tab', { name: '分栏' }).click()
    const markdownLink = preview.getByRole('link', { name: 'Markdown link' })
    await markdownLink.press('Enter')
    await markdownLink.click({ button: 'middle' })
    const expected = ['http://example.test/page', ...Array<string>(2).fill('https://example.test/guide?q=note#intro')]
    await expect.poll(openedLinks).toEqual(expected)
    await expect(page).toHaveURL(initialUrl)
    expect(electronApp.windows()).toHaveLength(1)

    await preview.getByRole('link', { name: 'Local link' }).click()
    await expect(page).toHaveURL(initialUrl)
    await preview.getByRole('link', { name: 'Jump to section' }).click()
    await expect(page).toHaveURL(`${initialUrl}#section`)
    await expect(selectedNote(page)).toHaveAttribute('data-path', 'Links.md')
    expect(await openedLinks()).toEqual(expected)
  } finally { await app?.close(); await rm(root, { recursive: true, force: true }) }
})

test('empty vaults create bound files before editing, without duplicate files on reload or empty searches', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mootool-workspace-empty-'))
  const app = await launch(root)
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(5000)
    await page.evaluate((root) => window.mootool.updateSettings({ vault: { jsonPath: `${root}/json`, quickNotePath: `${root}/notes` } }), root)
    await show(page, 'JSON')
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'snippet.json')
    const jsonEditor = page.locator('.json-editor .cm-content')
    await expect(jsonEditor).toHaveText('{}')
    await jsonEditor.fill('{"saved":true}')
    await expect.poll(() => readFile(join(root, 'json', 'snippet.json'), 'utf8')).toBe('{"saved":true}')
    await page.locator('.vault-panel__search input').fill('no-matches')
    await expect(page.locator('.vault-tree [role="treeitem"]')).toHaveCount(0)
    expect(await page.evaluate(() => window.mootool.listJsonVault())).toHaveLength(1)
    await page.locator('.vault-panel__actions').getByRole('button', { name: '定位当前文件' }).click()
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'snippet.json')

    await show(page, '随手记')
    await expect(selectedNote(page)).toHaveAttribute('data-path', 'Untitled.txt')
    const noteEditor = page.getByLabel('笔记内容', { exact: true })
    await noteEditor.fill('saved note body')
    await expect.poll(() => page.evaluate(() => window.mootool.readQuickNote('Untitled.txt'))).toMatchObject({ content: 'saved note body' })
    await page.locator('.quick-note-search input').fill('no-matches')
    await expect(page.locator('.quick-note-tree [role="treeitem"]')).toHaveCount(0)
    expect(await page.evaluate(() => window.mootool.listQuickNotes())).toHaveLength(1)
    await page.locator('.quick-note-tree-actions').getByRole('button', { name: '定位当前文件' }).click()
    await expect(selectedNote(page)).toHaveAttribute('data-path', 'Untitled.txt')
    await expect.poll(() => savedPaths(root)).toEqual(expect.arrayContaining(['snippet.json', 'Untitled.txt']))

    await page.reload()
    await expect(selectedNote(page)).toHaveAttribute('data-path', 'Untitled.txt')
    await expect(page.getByLabel('笔记内容', { exact: true })).toHaveText('saved note body')
    await show(page, 'JSON')
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'snippet.json')
    await expect(page.locator('.json-editor .cm-content')).toHaveText('{"saved":true}')
    expect(await page.evaluate(() => window.mootool.listJsonVault())).toHaveLength(1)
    expect(await page.evaluate(() => window.mootool.listQuickNotes())).toHaveLength(1)
    // Deleting the last file also leaves the editor bound to a new file.
    await page.locator('.vault-panel__actions').getByRole('button', { name: /^删除/ }).click()
    await page.locator('.desktop-dialog__confirm').click()
    await expect(page.locator('.json-editor .cm-content')).toHaveText('{}')
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'snippet.json')
    await show(page, '随手记')
    await page.locator('.quick-note-tree-actions').getByRole('button', { name: '删除', exact: true }).click()
    await page.getByRole('dialog').locator('.dialog-button--danger').click()
    await expect(page.getByLabel('笔记内容', { exact: true })).toHaveText('')
    await expect(selectedNote(page)).toHaveAttribute('data-path', 'Untitled.txt')
  } finally { await app.close(); await rm(root, { recursive: true, force: true }) }
})

test('app restarts restore the last opened files, fall back after deletion, and isolate changed vault roots', async () => {
  test.setTimeout(60_000)
  const root = await mkdtemp(join(tmpdir(), 'mootool-workspace-restore-'))
  let app: ElectronApplication | undefined
  try {
    app = await launch(root)
    let page = await app.firstWindow()
    await page.evaluate(async (root) => {
      await window.mootool.updateSettings({ vault: { jsonPath: `${root}/json`, quickNotePath: `${root}/notes`, jsonTreeExpandMode: 'collapseAll', quickNoteTreeExpandMode: 'collapseAll' } })
      await window.mootool.createQuickNoteFolder('folder')
      for (const name of ['a', 'z']) {
        await window.mootool.saveJsonVaultFile({ relativePath: `folder/${name}.json`, content: `{"name":"${name}"}` })
        const note = await window.mootool.createQuickNote({ title: name, parentPath: 'folder' })
        await window.mootool.saveQuickNote({ ...note, content: `${name} note` })
      }
    }, root)
    await show(page, 'JSON')
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'folder/a.json')
    await page.locator('.vault-tree [data-path="folder/z.json"]').click()
    await expect(page.locator('.json-editor .cm-content')).toHaveText('{"name":"z"}')
    await show(page, '随手记')
    await page.locator('.quick-note-tree [data-path="folder/a.txt"]').click()
    await expect(page.getByLabel('笔记内容', { exact: true })).toHaveText('a note')
    await expect.poll(() => savedPaths(root)).toEqual(expect.arrayContaining(['folder/z.json', 'folder/a.txt']))
    // Selecting a directory does not replace the remembered file.
    await page.locator('.quick-note-tree [data-path="folder"]').click()
    await app.close()

    app = await launch(root)
    page = await app.firstWindow()
    await expect(selectedNote(page)).toHaveAttribute('data-path', 'folder/a.txt')
    await expect(selectedNote(page)).toBeInViewport()
    await expect(page.getByLabel('笔记内容', { exact: true })).toHaveText('a note')
    await show(page, 'JSON')
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'folder/z.json')
    await expect(selectedJson(page)).toBeInViewport()
    await expect(page.locator('.json-editor .cm-content')).toHaveText('{"name":"z"}')
    await app.close()
    app = undefined
    await rm(join(root, 'json', 'folder', 'z.json'))
    await rm(join(root, 'notes', 'folder', 'a.txt'))

    app = await launch(root)
    page = await app.firstWindow()
    await show(page, 'JSON')
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'folder/a.json')
    await expect(page.locator('.json-editor .cm-content')).toHaveText('{"name":"a"}')
    await show(page, '随手记')
    await expect(selectedNote(page)).toHaveAttribute('data-path', 'folder/z.txt')
    await expect(page.getByLabel('笔记内容', { exact: true })).toHaveText('z note')

    // A custom root equal to the data directory differs from its default subfolder.
    await page.evaluate((root) => window.mootool.updateSettings({ data: { directory: `${root}/data` }, vault: { jsonPath: '', quickNotePath: '' } }), root)
    await show(page, 'JSON')
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'snippet.json')
    await writeFile(join(root, 'data', 'root.json'), '{"customRoot":true}')
    await page.evaluate((root) => window.mootool.updateSettings({ vault: { jsonPath: `${root}/data` } }), root)
    await expect(selectedJson(page)).not.toHaveAttribute('data-path', 'snippet.json')
    expect(await readFile(join(root, 'data', 'json-vault', 'snippet.json'), 'utf8')).toBe('{}')
    // Changing roots must not write the old editor contents into a new file.
    await page.evaluate((root) => window.mootool.updateSettings({ vault: { jsonPath: `${root}/other-json`, quickNotePath: `${root}/other-notes` } }), root)
    await expect(selectedNote(page)).toHaveAttribute('data-path', 'Untitled.txt')
    await expect(page.getByLabel('笔记内容', { exact: true })).toHaveText('')
    await show(page, 'JSON')
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'snippet.json')
    await expect(page.locator('.json-editor .cm-content')).toHaveText('{}')
    expect(await readFile(join(root, 'other-json', 'snippet.json'), 'utf8')).toBe('{}')
    expect(await page.evaluate(() => window.mootool.readQuickNote('Untitled.txt'))).toMatchObject({ content: '' })
    await page.evaluate((root) => window.mootool.updateSettings({ vault: { jsonPath: `${root}/json`, quickNotePath: `${root}/notes` } }), root)
    await expect(selectedJson(page)).toHaveAttribute('data-path', 'folder/a.json')
    await show(page, '随手记')
    await expect(selectedNote(page)).toHaveAttribute('data-path', 'folder/z.txt')
  } finally { await app?.close(); await rm(root, { recursive: true, force: true }) }
})
