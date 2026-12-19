import { defineMessages } from '../../app/localizedMessages'

export const runtimeMessages = defineMessages({
  'zh-CN': {
    'title': '代码运行', 'mode.java': 'Java / Groovy 执行模式',
    'session.running': '运行中', 'session.exit': '退出 {code}', 'session.available': '可用', 'session.missing': '未检测',
    'notice.detecting': '正在加载…', 'notice.detected': '已检测到 {count} 个运行时', 'error.runtimeMissing': '未检测到 {runtime}',
    'error.codeLimit': '运行源码的 UTF-8 大小不能超过 1 MiB', 'error.directoryLimit': '工作目录不能超过 1000 个字符或包含空字符', 'notice.draftLimit': '草稿过长，仅保存前 1048576 个 UTF-16 码元。编辑器中的内容保持不变。',
    'error.unclosedArguments': '运行参数存在未闭合引号', 'error.argumentLimit': '运行参数超出限制',
    'notice.timeout': '运行超时', 'notice.cancelled': '运行已停止', 'notice.truncated': '输出超过 2 MB，已截断并停止运行',
    'notice.stopping': '正在停止运行…', 'notice.configure': '请在设置中配置 {runtime} 运行时路径',
    'operation.run': '运行代码', 'field.arguments': '程序参数', 'field.workingDirectory': '工作目录',
    'placeholder.workingDirectory': '使用隔离的临时目录', 'action.chooseDirectory': '选择目录', 'action.detect': '检测运行时',
    'action.stop': '停止', 'action.run': '运行', 'action.history': '运行历史', 'action.format': '格式化', 'action.clear': '清空输出',
    'action.options': '运行参数', 'action.openSettings': '打开运行环境设置', 'action.close': '关闭',
    'aria.source': '运行源码', 'pane.editor': '代码编辑器', 'pane.output': '控制台输出',
    'output.running': '正在运行 {runtime}…', 'output.ready': '等待运行代码', 'output.success': '运行完成', 'output.failed': '运行失败',
    'output.command': '命令', 'output.exit': '退出码 {code}', 'output.duration': '耗时 {duration} ms',
    'report.error': '运行状态上报失败：{error}', 'host.loading': '正在加载代码运行工具…'
  },
  'en-US': {
    'title': 'Code Runner', 'mode.java': 'Java / Groovy mode',
    'session.running': 'Running', 'session.exit': 'Exit {code}', 'session.available': 'Available', 'session.missing': 'Not detected',
    'notice.detecting': 'Loading…', 'notice.detected': '{count} runtimes detected', 'error.runtimeMissing': '{runtime} was not detected',
    'error.codeLimit': 'Source code exceeds the 1 MiB UTF-8 limit', 'error.directoryLimit': 'Working directory must be at most 1000 characters without null characters', 'notice.draftLimit': 'Only the first 1,048,576 UTF-16 units of this draft will be saved. The editor still contains the full text.',
    'error.unclosedArguments': 'Runtime arguments contain an unclosed quote', 'error.argumentLimit': 'Runtime arguments exceed the limit',
    'notice.timeout': 'Run timed out', 'notice.cancelled': 'Run stopped', 'notice.truncated': 'Output exceeded 2 MB and the run was stopped',
    'notice.stopping': 'Stopping the run…', 'notice.configure': 'Configure the {runtime} runtime path in Settings',
    'operation.run': 'Run code', 'field.arguments': 'Program arguments', 'field.workingDirectory': 'Working directory',
    'placeholder.workingDirectory': 'Use an isolated temporary directory', 'action.chooseDirectory': 'Choose directory', 'action.detect': 'Detect runtimes',
    'action.stop': 'Stop', 'action.run': 'Run', 'action.history': 'Run history', 'action.format': 'Format', 'action.clear': 'Clear output',
    'action.options': 'Run Options', 'action.openSettings': 'Open runtime settings', 'action.close': 'Close',
    'aria.source': 'Runtime source', 'pane.editor': 'Code editor', 'pane.output': 'Console output',
    'output.running': 'Running {runtime}…', 'output.ready': 'Run code to see output', 'output.success': 'Run completed', 'output.failed': 'Run failed',
    'output.command': 'Command', 'output.exit': 'Exit code {code}', 'output.duration': '{duration} ms',
    'report.error': 'Runtime status reporting failed: {error}', 'host.loading': 'Loading Code Runner…'
  },
  'ja-JP': {
    'title': 'コード実行', 'mode.java': 'Java / Groovy モード',
    'session.running': '実行中', 'session.exit': '終了 {code}', 'session.available': '利用可能', 'session.missing': '未検出',
    'notice.detecting': '読み込み中…', 'notice.detected': '{count} 個のランタイムを検出しました', 'error.runtimeMissing': '{runtime} が見つかりません',
    'error.codeLimit': '実行するコードは UTF-8 で 1 MiB 以内にしてください', 'error.directoryLimit': '作業ディレクトリは 1000 文字以内で、ヌル文字は使えません', 'notice.draftLimit': '下書きは先頭の 1,048,576 UTF-16 コード単位まで保存されます。エディターには全文が残ります。',
    'error.unclosedArguments': '実行引数に閉じられていない引用符があります', 'error.argumentLimit': '実行引数が上限を超えています',
    'notice.timeout': '実行がタイムアウトしました', 'notice.cancelled': '実行を停止しました', 'notice.truncated': '出力が 2 MB を超えたため停止しました',
    'notice.stopping': '実行を停止中…', 'notice.configure': '設定で {runtime} ランタイムのパスを指定してください',
    'operation.run': 'コードを実行', 'field.arguments': 'プログラム引数', 'field.workingDirectory': '作業ディレクトリ',
    'placeholder.workingDirectory': '分離された一時ディレクトリを使用', 'action.chooseDirectory': 'ディレクトリを選択', 'action.detect': 'ランタイムを検出',
    'action.stop': '停止', 'action.run': '実行', 'action.history': '実行履歴', 'action.format': '整形', 'action.clear': '出力をクリア',
    'action.options': '実行オプション', 'action.openSettings': 'ランタイム設定を開く', 'action.close': '閉じる',
    'aria.source': '実行ソース', 'pane.editor': 'コードエディター', 'pane.output': 'コンソール出力',
    'output.running': '{runtime} を実行中…', 'output.ready': 'コードを実行すると結果が表示されます', 'output.success': '実行が完了しました', 'output.failed': '実行に失敗しました',
    'output.command': 'コマンド', 'output.exit': '終了コード {code}', 'output.duration': '{duration} ms',
    'report.error': '実行状態の報告に失敗しました：{error}', 'host.loading': 'コード実行ツールを読み込み中…'
  }
})
