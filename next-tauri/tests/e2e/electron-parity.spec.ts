import { expect, test } from '@playwright/test'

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

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    window.localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'en-US' } }))
  })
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
  await page.getByRole('button', { name: 'Split', exact: true }).click()
  const preview = page.locator('.quick-note-preview')
  await expect(preview.getByRole('heading', { name: 'Start', level: 1 })).toBeVisible()
  await outline.getByRole('button', { name: 'Second section' }).click()
  await expect.poll(() => preview.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await expect(preview.locator('[onerror]')).toHaveCount(0)
  await expect(preview).toContainText('Missing attachment')
})

test('Quick Note restores the last selected file by relative path', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify(
      ['First', 'Second'].map((title, index) => ({
        id: `${title}.md`, relativePath: `${title}.md`, title, content: `# ${title}`,
        syntax: 'text/markdown', createdAt: 1, updatedAt: 2 - index
      }))
    ))
  })
  await page.goto('/?surface=quick-note')
  const title = page.getByRole('textbox', { name: 'Note title' })
  await expect(title).toHaveValue('First')
  await page.locator('[data-path="Second.md"]').click()
  await expect(title).toHaveValue('Second')
  await page.reload()
  await expect(title).toHaveValue('Second')
})
