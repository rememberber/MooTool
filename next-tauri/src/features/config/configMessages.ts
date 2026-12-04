import { defineMessages } from '../../app/localizedMessages'

export const configMessages = defineMessages({
  'zh-CN': {
    'session.summary': 'YAML {yaml} · Properties {properties} 字符',
    'tab.convert': 'YAML / Properties', 'tab.validate': 'YAML 校验',
    'action.format': '格式化', 'action.validate': '校验', 'action.toProperties': '转为 Properties', 'action.toYaml': '转为 YAML',
    'action.copied': '已复制', 'action.clear': '清空 YAML 和 Properties', 'action.history': '历史',
    'validation.title': '校验结果', 'validation.prompt': '运行校验或格式化后查看结果', 'action.copyPane': '复制 {type}',
    'validation.detailValid': 'YAML 格式有效', 'validation.detailInvalid': 'YAML 格式无效：{message}', 'editor.label': '{type} 编辑器',
    'notice.formatted': 'YAML 已格式化',
    'notice.toProperties': '已转换为 Properties', 'notice.toYaml': '已转换为 YAML',
    'notice.copyFailed': '复制失败，请检查剪贴板权限',
    'report.error': '配置转换状态上报失败：{error}', 'host.loading': '正在加载配置转换…'
  },
  'en-US': {
    'session.summary': 'YAML {yaml} · Properties {properties} characters',
    'tab.convert': 'YAML / Properties', 'tab.validate': 'YAML validation',
    'action.format': 'Format', 'action.validate': 'Validate', 'action.toProperties': 'To Properties', 'action.toYaml': 'To YAML',
    'action.copied': 'Copied', 'action.clear': 'Clear YAML and Properties', 'action.history': 'History',
    'validation.title': 'Validation result', 'validation.prompt': 'Validate or format YAML to see the result', 'action.copyPane': 'Copy {type}',
    'validation.detailValid': 'YAML is valid', 'validation.detailInvalid': 'Invalid YAML: {message}', 'editor.label': '{type} editor',
    'notice.formatted': 'YAML formatted',
    'notice.toProperties': 'Converted to Properties', 'notice.toYaml': 'Converted to YAML',
    'notice.copyFailed': 'Copy failed. Check clipboard permission.',
    'report.error': 'Configuration conversion status reporting failed: {error}', 'host.loading': 'Loading configuration converter…'
  },
  'ja-JP': {
    'session.summary': 'YAML {yaml} · Properties {properties} 文字',
    'tab.convert': 'YAML / Properties', 'tab.validate': 'YAML 検証',
    'action.format': '整形', 'action.validate': '検証', 'action.toProperties': 'Properties へ', 'action.toYaml': 'YAML へ',
    'action.copied': 'コピー済み', 'action.clear': 'YAML と Properties をクリア', 'action.history': '履歴',
    'validation.title': '検証結果', 'validation.prompt': '検証または整形すると結果が表示されます', 'action.copyPane': '{type} をコピー',
    'validation.detailValid': 'YAML は有効です', 'validation.detailInvalid': '無効な YAML: {message}', 'editor.label': '{type} エディター',
    'notice.formatted': 'YAML を整形しました',
    'notice.toProperties': 'Properties に変換しました', 'notice.toYaml': 'YAML に変換しました',
    'notice.copyFailed': 'コピーに失敗しました。クリップボード権限を確認してください。',
    'report.error': '設定変換状態の報告に失敗しました：{error}', 'host.loading': '設定コンバーターを読み込み中…'
  }
})
