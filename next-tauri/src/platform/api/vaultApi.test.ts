import { describe, expect, it, vi } from 'vitest'
import { createVaultApi } from './vaultApi'

describe('Vault API', () => {
  it('maps the restricted Vault boundary to owned commands', async () => {
    const invoke = vi.fn().mockResolvedValue({})
    const api = createVaultApi(invoke)
    const save = {
      relativePath: 'example.json',
      content: '{}',
      expectedFingerprint: null
    }
    const git = {
      requestId: 'request-1',
      rootDirectory: '/tmp/vault',
      operation: 'pull' as const,
      editorDirty: false
    }

    await api.snapshot()
    await api.configure('/tmp/vault')
    await api.disconnect()
    await api.read('example.json')
    await api.read('example.json', '/tmp/vault')
    await api.ensureWorkspaceDocument('/tmp/vault')
    await api.save(save)
    await api.createDirectory('examples', '/tmp/vault')
    await api.move('example.json', 'examples/example.json', 'fingerprint', '/tmp/vault')
    await api.duplicate('examples/example.json', 'examples/example-copy.json', 'fingerprint', '/tmp/vault')
    await api.deleteEntry('example.json', 'fingerprint', '/tmp/vault')
    await api.deleteEntry('examples', null, '/tmp/vault')
    await api.revealRoot('/tmp/vault')
    await api.revealEntry('draft.json', '/tmp/vault')
    await api.exportFiles(['draft.json'], '/tmp/vault')
    await api.gitStatus('/tmp/vault')
    await api.gitDetails('/tmp/vault', 'examples/example.json')
    await api.gitDiff({ path: 'draft.json' }, '/tmp/vault')
    await api.configureGitRemote('https://example.com/mootool.git', '/tmp/vault')
    await api.runGit(git)
    await api.cancelGit('request-1')

    expect(invoke.mock.calls).toEqual([
      ['get_vault_snapshot'],
      ['configure_vault', { rootDirectory: '/tmp/vault' }],
      ['disconnect_vault'],
      ['read_vault_document', { relativePath: 'example.json' }],
      ['read_vault_document', { relativePath: 'example.json', rootDirectory: '/tmp/vault' }],
      ['ensure_vault_workspace_document', { rootDirectory: '/tmp/vault' }],
      ['save_vault_document', { request: save }],
      ['create_vault_directory', { relativePath: 'examples', rootDirectory: '/tmp/vault' }],
      ['move_vault_entry', { relativePath: 'example.json', destinationPath: 'examples/example.json', expectedFingerprint: 'fingerprint', rootDirectory: '/tmp/vault' }],
      ['duplicate_vault_document', { relativePath: 'examples/example.json', destinationPath: 'examples/example-copy.json', expectedFingerprint: 'fingerprint', rootDirectory: '/tmp/vault' }],
      ['delete_vault_entry', { relativePath: 'example.json', expectedFingerprint: 'fingerprint', rootDirectory: '/tmp/vault' }],
      ['delete_vault_entry', { relativePath: 'examples', expectedFingerprint: null, rootDirectory: '/tmp/vault' }],
      ['reveal_vault_root', { rootDirectory: '/tmp/vault' }],
      ['reveal_vault_entry', { relativePath: 'draft.json', rootDirectory: '/tmp/vault' }],
      ['export_vault_files', { relativePaths: ['draft.json'], rootDirectory: '/tmp/vault' }],
      ['get_vault_git_status', { rootDirectory: '/tmp/vault' }],
      ['get_vault_git_details', { rootDirectory: '/tmp/vault', relativePath: 'examples/example.json' }],
      ['get_vault_git_diff', { rootDirectory: '/tmp/vault', input: { path: 'draft.json' } }],
      ['configure_vault_git_remote', { remote: 'https://example.com/mootool.git', rootDirectory: '/tmp/vault' }],
      ['run_vault_git', { request: git }],
      ['cancel_vault_git', { requestId: 'request-1' }]
    ])
  })
})
