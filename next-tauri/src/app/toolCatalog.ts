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

export const toolCatalog: ToolDefinition[] = [
  {
    ...tool('quick-note', '随手记', '文本与配置', NotebookPen, ['note', 'markdown']),
    ready: true
  },
  {
    ...tool('text-diff', '文本对比', '文本与配置', Columns2, ['diff', 'compare']),
    ready: true
  },
  {
    ...tool('reformat', '格式化', '文本与配置', Paintbrush, ['format', 'nginx', 'java', 'xml', 'html']),
    ready: true
  },
  {
    ...tool('json', 'JSON', '开发工具', Braces, ['json', 'path', 'format', 'minify']),
    ready: true
  },
  { ...tool('runtime', '代码运行', '开发工具', SquareTerminal, ['code', 'run']), ready: true },
  {
    ...tool('config', '配置文件转换', '开发工具', FileCog, ['yaml', 'properties']),
    ready: true
  },
  {
    ...tool('protobuf', 'Protobuf', '开发工具', Binary, ['proto']),
    ready: true
  },
  {
    ...tool('variables', '环境变量', '开发工具', Variable, ['env']),
    ready: true
  },
  { ...tool('http', 'HTTP', '网络工具', Globe2, ['request', 'api']), ready: true },
  { ...tool('host', 'Host', '网络工具', ServerCog, ['hosts', 'dns']), ready: true },
  {
    ...tool('network', '网络 / IP', '网络工具', Network, ['ip', 'port']),
    ready: true
  },
  {
    ...tool('ua', 'UA 分析', '网络工具', CodeXml, ['user agent', 'browser']),
    ready: true
  },
  {
    ...tool('encode', '编码解码', '编码工具', ArrowRightLeft, ['base64', 'unicode', 'url', 'hex', 'ascii']),
    ready: true
  },
  {
    ...tool('crypto', '加解密 / 随机', '编码工具', LockKeyhole, ['hash', 'aes', 'uuid']),
    ready: true
  },
  {
    ...tool('regex', 'Regex', '编码工具', Regex, ['regexp', '正则']),
    ready: true
  },
  {
    ...tool('cron', 'Cron', '编码工具', CalendarClock, ['schedule']),
    ready: true
  },
  {
    ...tool('qrcode', '二维码', '编码工具', QrCode, ['qr']),
    ready: true
  },
  {
    ...tool('timestamp', '时间转换', '实用工具', Clock3, ['timestamp', 'date', 'timezone']),
    ready: true
  },
  {
    ...tool('message-board', '留言板', '实用工具', MessageSquareText, ['message']),
    ready: true
  },
  { ...tool('translation', '翻译', '实用工具', Languages, ['translate']), ready: true },
  {
    ...tool('calculator', '计算器', '实用工具', Calculator, ['calc', 'math', '进制']),
    ready: true
  },
  {
    ...tool('color', '调色板', '实用工具', Palette, ['color', 'picker']),
    ready: true
  },
  { ...tool('image', '图片工具', '实用工具', Image, ['capture', 'resize']), ready: true },
  { ...tool('pdf', 'PDF', '实用工具', FileText, ['pdf', 'merge']), ready: true },
  { ...tool('file-preview', '文件预览', '实用工具', Files, ['preview', 'file']), ready: true },
  { ...tool('batch-rename', '批量重命名', '实用工具', FileCog, ['rename', 'batch', 'files', '重命名', '批量', '文件']), ready: true },
  {
    ...tool('system', '硬件与系统', '系统工具', Cpu, ['hardware', 'system']),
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
export const navigationToolCatalog = import.meta.env.DEV ? toolCatalog : productToolCatalog
export const toolGroups = [...new Set(productToolCatalog.map((item) => item.group))]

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
