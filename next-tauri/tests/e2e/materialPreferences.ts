import type { Page } from '@playwright/test'

// Playwright's emulateMedia omits reduced transparency. Use Chromium's media
// emulation so CSS and matchMedia both see the same preferences on every host.
export async function materialPreferences(page: Page) {
  const session = await page.context().newCDPSession(page)
  const apply = (colorScheme: 'light' | 'dark', preference?: 'contrast' | 'reduce') =>
    session.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: colorScheme },
        { name: 'prefers-reduced-transparency', value: preference === 'reduce' ? 'reduce' : 'no-preference' },
        { name: 'prefers-contrast', value: preference === 'contrast' ? 'more' : 'no-preference' },
        { name: 'forced-colors', value: 'none' }
      ]
    })
  await apply('light')
  return apply
}
