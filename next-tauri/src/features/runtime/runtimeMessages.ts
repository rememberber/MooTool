import { defineMessages } from '../../app/localizedMessages'

export const runtimeMessages = defineMessages({
  'zh-CN': {
    'title': '代码运行', 'mode.java': 'Java / Groovy 执行模式',
    'session.running': '运行中', 'session.exit': '退出 {code}', 'session.available': '可用', 'session.missing': '未检测',
    'notice.detecting': '正在检测本机运行时…', 'notice.detected': '已检测到 {count} 个运行时', 'error.runtimeMissing': '未检测到 {runtime}',
    'error.unclosedArguments': '运行参数存在未闭合引号', 'error.argumentLimit': '运行参数超出限制',
    'notice.timeout': '运行超时', 'notice.cancelled': '运行已停止', 'notice.truncated': '输出超过 2 MB，运行已停止',
    'notice.stopping': '正在停止运行…', 'notice.configure': '在设置中配置 {runtime} 运行环境路径',
    'operation.run': '运行代码', 'field.arguments': '程序参数', 'field.workingDirectory': '工作目录',
    'placeholder.workingDirectory': '留空使用隔离临时目录', 'action.chooseDirectory': '选择工作目录', 'action.detect': '检测运行环境',
    'action.stop': '停止', 'action.run': '运行', 'action.history': '运行历史', 'action.format': '格式化', 'action.clear': '清空输出',
    'action.options': '运行参数', 'action.openSettings': '打开运行环境设置', 'action.close': '关闭',
    'aria.source': '运行源码', 'pane.editor': '代码编辑器', 'pane.output': '控制台输出',
    'output.running': '进程正在运行…', 'output.ready': '等待运行', 'output.success': '运行完成', 'output.failed': '运行失败',
    'output.empty': '运行代码后在此查看输出', 'output.command': '命令', 'output.exit': '退出码 {code}', 'output.duration': '{duration} ms',
    'report.error': '运行状态上报失败：{error}', 'host.loading': '正在加载代码运行工具…'
  },
  'en-US': {
    'title': 'Code Runner', 'mode.java': 'Java / Groovy mode',
    'session.running': 'Running', 'session.exit': 'Exit {code}', 'session.available': 'Available', 'session.missing': 'Not detected',
    'notice.detecting': 'Detecting local runtimes…', 'notice.detected': '{count} runtimes detected', 'error.runtimeMissing': '{runtime} was not detected',
    'error.unclosedArguments': 'Runtime arguments contain an unclosed quote', 'error.argumentLimit': 'Runtime arguments exceed the limit',
    'notice.timeout': 'Run timed out', 'notice.cancelled': 'Run stopped', 'notice.truncated': 'Output exceeded 2 MB and the run was stopped',
    'notice.stopping': 'Stopping the run…', 'notice.configure': 'Configure the {runtime} runtime path in Settings',
    'operation.run': 'Run code', 'field.arguments': 'Program arguments', 'field.workingDirectory': 'Working directory',
    'placeholder.workingDirectory': 'Use an isolated temporary directory', 'action.chooseDirectory': 'Choose working directory', 'action.detect': 'Detect runtimes',
    'action.stop': 'Stop', 'action.run': 'Run', 'action.history': 'Run history', 'action.format': 'Format', 'action.clear': 'Clear output',
    'action.options': 'Run Options', 'action.openSettings': 'Open runtime settings', 'action.close': 'Close',
    'aria.source': 'Runtime source', 'pane.editor': 'Code editor', 'pane.output': 'Console output',
    'output.running': 'Process is running…', 'output.ready': 'Ready', 'output.success': 'Run completed', 'output.failed': 'Run failed',
    'output.empty': 'Run code to see output', 'output.command': 'Command', 'output.exit': 'Exit code {code}', 'output.duration': '{duration} ms',
    'report.error': 'Runtime status reporting failed: {error}', 'host.loading': 'Loading Code Runner…'
  },
  'ja-JP': {
    'title': 'コード実行', 'mode.java': 'Java / Groovy モード',
    'session.running': '実行中', 'session.exit': '終了 {code}', 'session.available': '利用可能', 'session.missing': '未検出',
    'notice.detecting': 'ローカルランタイムを検出中…', 'notice.detected': '{count} 個のランタイムを検出しました', 'error.runtimeMissing': '{runtime} が見つかりません',
    'error.unclosedArguments': '実行引数に閉じられていない引用符があります', 'error.argumentLimit': '実行引数が上限を超えています',
    'notice.timeout': '実行がタイムアウトしました', 'notice.cancelled': '実行を停止しました', 'notice.truncated': '出力が 2 MB を超えたため実行を停止しました',
    'notice.stopping': '実行を停止中…', 'notice.configure': '設定で {runtime} のパスを構成してください',
    'operation.run': 'コードを実行', 'field.arguments': 'プログラム引数', 'field.workingDirectory': '作業ディレクトリ',
    'placeholder.workingDirectory': '隔離された一時ディレクトリを使用', 'action.chooseDirectory': '作業ディレクトリを選択', 'action.detect': 'ランタイムを検出',
    'action.stop': '停止', 'action.run': '実行', 'action.history': '実行履歴', 'action.format': '整形', 'action.clear': '出力をクリア',
    'action.options': '実行オプション', 'action.openSettings': 'ランタイム設定を開く', 'action.close': '閉じる',
    'aria.source': '実行ソース', 'pane.editor': 'コードエディター', 'pane.output': 'コンソール出力',
    'output.running': 'プロセスを実行中…', 'output.ready': '実行待ち', 'output.success': '実行完了', 'output.failed': '実行に失敗しました',
    'output.empty': 'コードを実行すると出力が表示されます', 'output.command': 'コマンド', 'output.exit': '終了コード {code}', 'output.duration': '{duration} ms',
    'report.error': '実行状態の報告に失敗しました：{error}', 'host.loading': 'コード実行ツールを読み込み中…'
  }
})
