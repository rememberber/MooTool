import { defineMessages } from '../../app/localizedMessages'

export const systemMessages = defineMessages({
  'zh-CN': {
    'sleep.title': '阻止显示器休眠', 'snapshot.collectedAt': '采集时间',
    'title': '系统信息', 'session.summary': '{os} · {arch} · {cores} 线程',
    'session.pending': '等待系统快照', 'notice.loading': '正在收集系统信息…', 'notice.refreshed': '系统快照已刷新',
    'notice.copied': '系统快照已复制', 'action.copy': '复制',
    'notice.sleepPrevented': '已阻止显示器休眠，退出应用或关闭开关后释放', 'notice.sleepRestored': '已恢复系统显示器休眠策略',
    'action.refresh': '刷新', 'tab.system': '系统', 'tab.cpu': '处理器', 'tab.memory': '内存', 'tab.storage': '存储', 'tab.network': '网络', 'empty': '没有可显示的信息', 'label.platform': '平台', 'label.distribution': '发行版', 'label.kernel': '内核', 'label.serial': '序列号', 'label.manufacturer': '制造商', 'label.model': '型号', 'label.timeZone': '时区', 'label.brand': '品牌', 'label.vendor': '供应商', 'label.family': '系列', 'label.baseSpeed': '基础频率', 'label.maximumSpeed': '最高频率', 'label.interface': '接口', 'label.speed': '速度', 'label.status': '状态', 'label.performanceCores': '性能核心', 'label.efficiencyCores': '能效核心', 'label.active': '活跃', 'label.type': '类型', 'label.mtu': 'MTU', 'label.total': '总计', 'label.usage': '使用率', 'label.swapTotal': '交换空间总计', 'label.swapUsed': '交换空间已用', 'label.device': '设备', 'label.capacity': '容量', 'label.filesystem': '文件系统', 'label.received': '接收', 'label.sent': '发送', 'card.os': '操作系统', 'fact.architecture': '架构', 'fact.hostname': '主机名',
    'card.cpu': '处理器', 'fact.physicalCores': '物理核心', 'fact.logicalCores': '逻辑核心', 'card.memory': '物理内存',
    'fact.cpuUsage': '当前负载',
    'fact.used': '已用', 'fact.available': '可用', 'fact.uptime': '运行时间',
    'sleep.preventing': '保持唤醒中',
    'sleep.allowed': '允许休眠',
    'report.error': '系统状态上报失败：{error}', 'host.loading': '正在读取硬件与系统信息…'
  },
  'en-US': {
    'sleep.title': 'Prevent display sleep', 'snapshot.collectedAt': 'Collection time',
    'title': 'System Information', 'session.summary': '{os} · {arch} · {cores} threads',
    'session.pending': 'Waiting for system snapshot', 'notice.loading': 'Collecting system information…', 'notice.refreshed': 'System snapshot refreshed',
    'notice.copied': 'System snapshot copied', 'action.copy': 'Copy',
    'notice.sleepPrevented': 'Display sleep is prevented until the app exits or the switch is disabled', 'notice.sleepRestored': 'System display sleep policy restored',
    'action.refresh': 'Refresh', 'tab.system': 'System', 'tab.cpu': 'Processor', 'tab.memory': 'Memory', 'tab.storage': 'Storage', 'tab.network': 'Network', 'empty': 'No information available', 'label.platform': 'Platform', 'label.distribution': 'Distribution', 'label.kernel': 'Kernel', 'label.serial': 'Serial', 'label.manufacturer': 'Manufacturer', 'label.model': 'Model', 'label.timeZone': 'Time zone', 'label.brand': 'Brand', 'label.vendor': 'Vendor', 'label.family': 'Family', 'label.baseSpeed': 'Base speed', 'label.maximumSpeed': 'Maximum speed', 'label.interface': 'Interface', 'label.speed': 'Speed', 'label.status': 'Status', 'label.performanceCores': 'Performance cores', 'label.efficiencyCores': 'Efficiency cores', 'label.active': 'Active', 'label.type': 'Type', 'label.mtu': 'MTU', 'label.total': 'Total', 'label.usage': 'Usage', 'label.swapTotal': 'Swap total', 'label.swapUsed': 'Swap used', 'label.device': 'Device', 'label.capacity': 'Capacity', 'label.filesystem': 'Filesystem', 'label.received': 'Received', 'label.sent': 'Sent', 'card.os': 'Operating System', 'fact.architecture': 'Architecture', 'fact.hostname': 'Host name',
    'card.cpu': 'Processor', 'fact.physicalCores': 'Physical cores', 'fact.logicalCores': 'Logical cores', 'card.memory': 'Physical Memory',
    'fact.cpuUsage': 'Current load',
    'fact.used': 'Used', 'fact.available': 'Available', 'fact.uptime': 'Uptime',
    'sleep.preventing': 'Keeping awake',
    'sleep.allowed': 'Allow sleep',
    'report.error': 'System status reporting failed: {error}', 'host.loading': 'Reading Hardware & System information…'
  },
  'ja-JP': {
    'sleep.title': 'ディスプレイのスリープを防止', 'snapshot.collectedAt': '収集時刻',
    'title': 'システム情報', 'session.summary': '{os} · {arch} · {cores} スレッド',
    'session.pending': 'システムスナップショットを待機中', 'notice.loading': 'システム情報を収集中…', 'notice.refreshed': 'システムスナップショットを更新しました',
    'notice.copied': 'システムスナップショットをコピーしました', 'action.copy': 'コピー',
    'notice.sleepPrevented': 'アプリ終了またはスイッチ解除までディスプレイのスリープを防止します', 'notice.sleepRestored': 'システムのディスプレイスリープ設定を復元しました',
    'action.refresh': '更新', 'tab.system': 'システム', 'tab.cpu': 'プロセッサ', 'tab.memory': 'メモリ', 'tab.storage': 'ストレージ', 'tab.network': 'ネットワーク', 'empty': '表示できる情報がありません', 'label.platform': 'プラットフォーム', 'label.distribution': 'ディストリビューション', 'label.kernel': 'カーネル', 'label.serial': 'シリアル番号', 'label.manufacturer': 'メーカー', 'label.model': 'モデル', 'label.timeZone': 'タイムゾーン', 'label.brand': 'ブランド', 'label.vendor': 'ベンダー', 'label.family': 'ファミリー', 'label.baseSpeed': '基本速度', 'label.maximumSpeed': '最大速度', 'label.interface': 'インターフェース', 'label.speed': '速度', 'label.status': '状態', 'label.performanceCores': '高性能コア', 'label.efficiencyCores': '高効率コア', 'label.active': 'アクティブ', 'label.type': 'タイプ', 'label.mtu': 'MTU', 'label.total': '合計', 'label.usage': '使用率', 'label.swapTotal': 'スワップ合計', 'label.swapUsed': 'スワップ使用量', 'label.device': 'デバイス', 'label.capacity': '容量', 'label.filesystem': 'ファイルシステム', 'label.received': '受信', 'label.sent': '送信', 'card.os': 'オペレーティングシステム', 'fact.architecture': 'アーキテクチャ', 'fact.hostname': 'ホスト名',
    'card.cpu': 'プロセッサ', 'fact.physicalCores': '物理コア', 'fact.logicalCores': '論理コア', 'card.memory': '物理メモリ',
    'fact.cpuUsage': '現在の負荷',
    'fact.used': '使用済み', 'fact.available': '利用可能', 'fact.uptime': '稼働時間',
    'sleep.preventing': 'スリープ防止中',
    'sleep.allowed': 'スリープを許可',
    'report.error': 'システム状態の報告に失敗しました：{error}', 'host.loading': 'ハードウェアとシステム情報を読み込み中…'
  }
})
