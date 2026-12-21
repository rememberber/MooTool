import {
  Binary,
  Braces,
  Calculator,
  CalendarClock,
  Clock3,
  SquareTerminal,
  Columns2,
  Paintbrush,
  FileCog,
  Files,
  FileText,
  Globe2,
  Cpu,
  Image,
  LockKeyhole,
  Languages,
  MessageSquareText,
  Network,
  NotebookPen,
  Palette,
  PanelsTopLeft,
  QrCode,
  Regex,
  ArrowRightLeft,
  CodeXml,
  ServerCog,
  Home,
  TextCursorInput,
  Variable,
  type LucideIcon
} from 'lucide-react'

export type ToolId =
  | 'home'
  | 'quick-note'
  | 'text-diff'
  | 'reformat'
  | 'json'
  | 'config'
  | 'runtime'
  | 'protobuf'
  | 'variables'
  | 'http'
  | 'host'
  | 'network'
  | 'ua'
  | 'encode'
  | 'crypto'
  | 'regex'
  | 'cron'
  | 'qrcode'
  | 'timestamp'
  | 'message-board'
  | 'translation'
  | 'calculator'
  | 'color'
  | 'image'
  | 'pdf'
  | 'file-preview'
  | 'batch-rename'
  | 'system'
  | 'editor-lab'
  | 'webview-lab'

export interface ToolDefinition {
  id: ToolId
  title: string
  group: '文本与配置' | '开发工具' | '网络工具' | '编码工具' | '实用工具' | '系统工具'
  icon: LucideIcon
  ready: boolean
  engineeringOnly: boolean
  keywords: string[]
}

export const toolDestinations = {
  encode: ['url', 'unicode', 'hex', 'ascii'],
  crypto: ['Base64', 'Base32', 'MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512', 'SM3']
} as const
export type ToolDestination = (typeof toolDestinations)[keyof typeof toolDestinations][number]

export const toolCatalog: ToolDefinition[] = [
  {
    ...tool('quick-note', '随手记', '文本与配置', NotebookPen, ['note', 'memo', 'markdown', '随手记', '笔记', '记事']),
    ready: true
  },
  {
    ...tool('text-diff', '文本对比', '文本与配置', Columns2, ['diff', 'compare', 'text', '对比', '比较']),
    ready: true
  },
  {
    ...tool('reformat', '格式化', '文本与配置', Paintbrush, ['format', 'java', 'xml', 'html', 'nginx', '格式化']),
    ready: true
  },
  {
    ...tool('json', 'JSON', '开发工具', Braces, ['json', 'xml', 'javabean', 'jsonpath', '格式化', 'path']),
    ready: true
  },
  { ...tool('runtime', '代码运行', '开发工具', SquareTerminal, ['java', 'groovy', 'python', 'node', 'console', '运行', 'code', 'run']), ready: true },
  {
    ...tool('config', '配置文件转换', '开发工具', FileCog, ['yaml', 'yml', 'properties', 'config', '配置', '转换']),
    ready: true
  },
  {
    ...tool('protobuf', 'Protobuf', '开发工具', Binary, ['protobuf', 'proto', 'wire', '序列化']),
    ready: true
  },
  {
    ...tool('variables', '环境变量', '开发工具', Variable, ['env', 'environment', 'variable', '环境变量']),
    ready: true
  },
  { ...tool('http', 'HTTP', '网络工具', Globe2, ['http', 'curl', 'api', 'request', '请求']), ready: true },
  { ...tool('host', 'Host', '网络工具', ServerCog, ['host', 'dns', '域名', 'hosts']), ready: true },
  {
    ...tool('network', '网络 / IP', '网络工具', Network, ['network', 'ip', 'ping', 'whois', '网络', 'port']),
    ready: true
  },
  {
    ...tool('ua', 'UA 分析', '网络工具', CodeXml, ['ua', 'user-agent', 'browser', '浏览器', '分析', 'user agent']),
    ready: true
  },
  {
    ...tool('encode', '编码解码', '编码工具', ArrowRightLeft, ['encode', 'decode', '编码', '解码', ...toolDestinations.encode]),
    ready: true
  },
  {
    ...tool('crypto', '加解密 / 随机', '编码工具', LockKeyhole, ['crypto', 'hash', 'digest', '摘要', 'random', '加密', '随机', 'aes', ...toolDestinations.crypto]),
    ready: true
  },
  {
    ...tool('regex', 'Regex', '编码工具', Regex, ['regex', 'regexp', 'regular', '正则', '匹配']),
    ready: true
  },
  {
    ...tool('cron', 'Cron', '编码工具', CalendarClock, ['cron', 'schedule', '定时', '表达式']),
    ready: true
  },
  {
    ...tool('qrcode', '二维码', '编码工具', QrCode, ['qr', 'qrcode', '二维码', '条码']),
    ready: true
  },
  {
    ...tool('timestamp', '时间转换', '实用工具', Clock3, ['time', 'timestamp', 'clock', '时间', '时区', '时间戳', 'date', 'timezone']),
    ready: true
  },
  {
    ...tool('message-board', '留言板', '实用工具', MessageSquareText, ['message', 'sign', 'notice', 'board', '留言', '告示', '暂停营业', '马上回来']),
    ready: true
  },
  { ...tool('translation', '翻译', '实用工具', Languages, ['translate', 'translation', 'word', '翻译', '单词']), ready: true },
  {
    ...tool('calculator', '计算器', '实用工具', Calculator, ['calculator', 'calc', 'math', '计算', '表达式', '进制']),
    ready: true
  },
  {
    ...tool('color', '调色板', '实用工具', Palette, ['color', 'palette', 'hex', 'rgb', '调色', '颜色', 'picker']),
    ready: true
  },
  { ...tool('image', '图片工具', '实用工具', Image, ['image', 'ocr', 'screenshot', 'capture', 'resize', 'watermark', 'compress', 'svg', '图片', '图像', '截图', '文字识别', '识别文字', '截图识字', '水印', '调整尺寸', '压缩图片', '贴图']), ready: true },
  { ...tool('pdf', 'PDF', '实用工具', FileText, ['pdf', 'merge', 'split', '合并', '拆分']), ready: true },
  { ...tool('file-preview', '文件预览', '实用工具', Files, ['peek', 'preview', 'file', 'text', 'json', 'image', 'pdf', '文件', '预览', '快速']), ready: true },
  { ...tool('batch-rename', '批量重命名', '实用工具', FileCog, ['rename', 'batch', 'files', '重命名', '批量', '文件']), ready: true },
  {
    ...tool('system', '硬件与系统', '系统工具', Cpu, ['hardware', 'system', 'cpu', 'memory', '系统', '硬件']),
    ready: true
  },
  {
    ...tool('editor-lab', 'CodeMirror 实验台', '系统工具', TextCursorInput, ['codemirror', 'editor', 'ime', 'p0']),
    ready: true,
    engineeringOnly: true
  },
  {
    ...tool('webview-lab', 'WebView 实验台', '系统工具', PanelsTopLeft, ['webview', 'reparent', 'p0']),
    ready: true,
    engineeringOnly: true
  }
]

export const productToolCatalog = toolCatalog.filter((tool) => !tool.engineeringOnly)
export const navigationToolCatalog = import.meta.env?.DEV ? toolCatalog : productToolCatalog
export const toolGroups = [...new Set(productToolCatalog.map((item) => item.group))]

// Search by Electron IDs as well as the IDs used for Tauri navigation.
// Other camelCase IDs (quickNote, textDiff, filePreview, …) differ only by hyphens.
const electronToolIds: Partial<Record<ToolId, string>> = {
  home: 'mootool',
  runtime: 'java',
  config: 'ymlProperties',
  network: 'net',
  ua: 'uaParse',
  timestamp: 'timeConvert',
  color: 'colorBoard',
  system: 'hardware'
}

export function searchTools(query: string, title: (tool: ToolDefinition) => string) {
  const normalized = query.trim().toLowerCase()
  const compact = normalized.replace(/[-\s]/g, '')
  const matches: { id: ToolId; label: string; group?: ToolDefinition['group']; destination?: ToolDestination; rank: number }[] = []
  const tools = [
    { ...homeTool, group: undefined, keywords: ['home', 'about', '首页', '主页', '关于'] },
    ...navigationToolCatalog
  ]
  for (const tool of tools) {
    const label = tool.group ? title(tool) : tool.title
    const electronId = electronToolIds[tool.id]?.toLowerCase() ?? tool.id.replaceAll('-', '')
    const names = [label.toLowerCase(), electronId]
    const keywords = tool.keywords.map(value => value.toLowerCase())
    const destinations = tool.id === 'encode' || tool.id === 'crypto' ? toolDestinations[tool.id] : []
    const destination = destinations.find(id => id.toLowerCase().replaceAll('-', '') === compact)
    const rank = tool.id === normalized || names.includes(normalized) ? 0 : destination || keywords.includes(normalized) ? 1 : 2
    if (rank < 2 || tool.id.startsWith(normalized) || [...names, ...keywords].some(value => value.includes(normalized))) {
      matches.push({ id: tool.id, label, group: tool.group, destination, rank })
    }
  }
  return matches.sort((a, b) => a.rank - b.rank)
}

export const homeTool = {
  id: 'home' as const,
  title: 'MooTool',
  icon: Home
}

function tool(
  id: Exclude<ToolId, 'home'>,
  title: string,
  group: ToolDefinition['group'],
  icon: LucideIcon,
  keywords: string[]
): ToolDefinition {
  return { id, title, group, icon, keywords, ready: false, engineeringOnly: false }
}
