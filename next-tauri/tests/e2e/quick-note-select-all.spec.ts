import { expect, test } from '@playwright/test'

// The native acceptance suite exercises the actual macOS menu accelerator.
// This browser regression independently checks the ordinary editor keybinding
// and simulated clipboard events without reading/writing system clipboard data.
test('Quick Note selects all 1,100 lines after scrolling and scopes the shortcut to the focused field', async ({ page }) => {
  const text = Array.from({ length: 1100 }, (_, index) => `Line ${String(index).padStart(4, '0')} — synthetic note`).join('\n')
  await page.setViewportSize({ width: 900, height: 600 })
  await page.addInitScript(text => {
    localStorage.setItem('mootool-next-tauri:settings', JSON.stringify({ general: { language: 'en-US' } }))
    localStorage.setItem('mootool-next-tauri:quick-notes:v1', JSON.stringify([{
      id: 'Large.txt', relativePath: 'Large.txt', title: 'Large', content: text,
      syntax: 'text/plain', createdAt: 1, updatedAt: 1
    }]))
  }, text)
  await page.goto('/?surface=quick-note')
  const editor = page.locator('.quick-note-content .cm-content')
  const scroller = page.locator('.quick-note-content .cm-scroller')
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('mootool-next-tauri:quick-notes:v1')!)[0].content)
  const clipboard = async (type: 'copy' | 'cut') => editor.evaluate((element, type) => {
    const data = new DataTransfer()
    element.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }))
    return data.getData('text/plain')
  }, type)
  await expect(editor).toBeVisible()
  await editor.focus()
  for (const fraction of [0, 0.5, 1]) {
    await scroller.evaluate((element, fraction) => { element.scrollTop = (element.scrollHeight - element.clientHeight) * fraction }, fraction)
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThanOrEqual(fraction * 1000)
    await expect.poll(() => editor.locator('.cm-line').count()).toBeLessThan(1100)
    if (fraction > 0) await expect.poll(() => editor.evaluate(el => {
      const scroller = el.closest('.cm-editor')!.querySelector('.cm-scroller')!.getBoundingClientRect()
      return [...el.querySelectorAll('.cm-line')].some(line => line.textContent?.startsWith('Line 0000') && line.getBoundingClientRect().bottom > scroller.top && line.getBoundingClientRect().top < scroller.bottom)
    })).toBe(false)
    await page.keyboard.press('ControlOrMeta+a')
    await expect.poll(() => clipboard('copy')).toBe(text)
  }
  // Native menu dispatches this event to the focused editor, independent of
  // whether its platform keyboard event reaches JavaScript.
  expect(await editor.evaluate(el => el.dispatchEvent(new Event('mootool:native-select-all', { cancelable: true })))).toBe(false)
  expect(await clipboard('cut')).toBe(text)
  await expect.poll(saved).toBe('')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(saved).toBe(text)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('synthetic replacement')
  await expect.poll(saved).toBe('synthetic replacement')
  const search = page.locator('.quick-note-search input')
  await search.fill('Large')
  await search.press('Home')
  await search.press('ControlOrMeta+a')
  expect(await search.evaluate((field: HTMLInputElement) => [field.selectionStart, field.selectionEnd])).toEqual([0, 5])
  expect(await editor.evaluate(el => el.dispatchEvent(new Event('mootool:native-select-all', { cancelable: true })))).toBe(true)
  await expect(search).toBeFocused()
  await expect.poll(saved).toBe('synthetic replacement')
})
