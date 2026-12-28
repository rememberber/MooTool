import { expect, test } from '@playwright/test'

test('JSON session reports only after its restored workspace editor is ready', async ({ page }) => {
  const seededJson = '{"isolation":"seeded JSON workspace","count":17}'
  await page.route('**/src/platform/api/vaultApi.ts*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      vaultApi.snapshot = async () => ({ ...browserSnapshot, rootPath: '/fixture-isolation',
        files: [{ relativePath: 'seed.json', sizeBytes: 49, modifiedAt: 1 }] });
      vaultApi.read = async () => {
        document.documentElement.dataset.jsonReadStarted = 'true';
        await new Promise(resolve => window.addEventListener('release-json-read', resolve, { once: true }));
        return { relativePath: 'seed.json', content: ${JSON.stringify(seededJson)}, fingerprint: 'fixture', modifiedAt: 1 };
      };
    ` })
  })
  await page.route('**/src/platform/api/toolWebviewApi.ts*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      const originalReport = toolWebviewApis.json.report;
      toolWebviewApis.json.report = async report => {
        const root = document.documentElement;
        const digests = JSON.parse(root.dataset.jsonDigests ?? '[]');
        root.dataset.jsonDigests = JSON.stringify([...digests, JSON.parse(report.stateDigest)]);
        return originalReport(report);
      };
    ` })
  })
  await page.goto('/?surface=json')
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-json-read-started', 'true')
  expect(await root.getAttribute('data-json-digests')).toBeNull()
  await page.evaluate(() => window.dispatchEvent(new Event('release-json-read')))
  await expect(page.locator('.json-editor .cm-content')).toHaveText(seededJson)
  await expect.poll(async () => {
    const reports = JSON.parse(await root.getAttribute('data-json-digests') ?? '[]')
    return reports.map((report: { contentLength: number }) => report.contentLength)
  }).toEqual([seededJson.length])
})
