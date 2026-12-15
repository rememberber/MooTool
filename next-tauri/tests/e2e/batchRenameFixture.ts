import type { Page } from '@playwright/test'

export async function mockBatchRename(page: Page, delayStatus = false) {
  await page.route('**/src/features/batchRename/batchRenameApi.ts*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}
      import { renameCandidate } from '/src/features/batchRename/batchRename.ts'
      const originals = ['alpha.txt', 'beta.txt'].map((name, index) => ({
        id: String(index), name, path: '/Samples/' + name
      }))
      const idle = { undoAvailable: false, recoveryRequired: false, journalPath: '/Samples/journal.json' }
      let preview, picked = false
      Object.assign(batchRenameApi, {
        status: () => ${delayStatus}
          ? new Promise(resolve => window.addEventListener('resolve-status', () => resolve(idle), { once: true }))
          : Promise.resolve(idle),
        subscribe: async listener => {
          const recover = () => listener({ ...idle, undoAvailable: true, recoveryRequired: true })
          window.addEventListener('batch-recovery', recover)
          return () => window.removeEventListener('batch-recovery', recover)
        },
        select: async () => {
          if (picked) return null
          picked = true
          return originals
        },
        preview: async (ids, options) => {
          const rows = ids.map((id, index) => {
            const file = originals.find(file => file.id === id)
            const newName = renameCandidate(file.name, options, index)
            const occupied = newName === 'new_beta.txt'
            return { ...file, newName, status: occupied ? 'conflict' : 'ready', issue: occupied ? 'occupied' : undefined }
          })
          const changedCount = rows.filter(row => row.status === 'ready').length
          const token = changedCount === rows.length ? 'plan:' + ids.join(',') : null
          return preview = { token, rows, changedCount }
        },
        execute: async token => {
          if (!token || token !== preview.token) throw new Error('batchRename.error.preview')
          const files = originals.map(file => {
            const name = preview.rows.find(row => row.id === file.id)?.newName ?? file.name
            return { ...file, name, path: '/Samples/' + name }
          })
          return { files, changedCount: preview.changedCount, status: { ...idle, undoAvailable: true } }
        },
        undo: async () => ({ files: originals, changedCount: originals.length, status: idle })
      })
    ` })
  })
}
