import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { AiIntegrationService } from './aiIntegrationService'
import { aiClients } from '../src/platform/contracts/aiIntegration'

const selection = { client: z.enum(aiClients), mode: z.enum(['both', 'skill', 'mcp']) }
const requestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('inspect'), ...selection }),
  z.strictObject({ action: z.literal('install'), ...selection, id: z.string().regex(/^\d{13}-[a-f0-9]{64}$/) }),
  z.strictObject({ action: z.literal('uninstall'), ...selection }),
  z.strictObject({ action: z.literal('test') })
])

async function run() {
  const stateDirectory = process.argv[2]
  if (!stateDirectory) throw new Error('Missing MooTool settings directory')
  const service = new AiIntegrationService({
    home: homedir(), codexHome: process.env.CODEX_HOME, claudeConfigDir: process.env.CLAUDE_CONFIG_DIR,
    stateDirectory, command: process.execPath, entry: join(__dirname, 'mootool-mcp.cjs')
  })
  let input = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk
  const request = requestSchema.parse(JSON.parse(input))
  if (request.action === 'test') return service.testConnection()
  const { client, mode } = request
  if (request.action === 'inspect') {
    const status = await service.getStatus(client)
    try {
      const preview = await service.preview({ client, mode })
      return { status, preview: { ...preview, id: `${Date.now()}-${preview.id}` } }
    } catch (error) {
      return { status, error: String(error) }
    }
  }
  const preview = await service.preview({ client, mode, operation: request.action })
  if (request.action === 'install') {
    const [issuedAt, fingerprint] = request.id.split('-')
    const age = Date.now() - Number(issuedAt)
    if (age < 0 || age > 600_000) throw new Error('Installation preview expired. Refresh the preview.')
    if (fingerprint !== preview.id) throw new Error('Configuration changed since preview. Refresh the preview.')
  }
  return service.install(preview.id)
}

void run().then(result => process.stdout.write(JSON.stringify(result))).catch(error => {
  process.stderr.write(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
