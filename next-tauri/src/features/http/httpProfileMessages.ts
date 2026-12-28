import { defineMessages } from '../../app/localizedMessages'

export const httpWorkspaceCopy = defineMessages({
  'en-US': {
    locked:'Protected request is locked. Unlock the OS credential store or explicitly delete the record.', folders:'Folders', allFolders:'All folders', folder:'Request folder', environment:'Environment', noEnvironment:'No environment', manage:'Manage environments', privateMode:'Private request / no history',
    historyOnly:'History stores origin, status and duration only. Older sensitive records are masked; clear history to delete them. Saved requests are encrypted; names and folders are not.',
    rawCurl:'Copy the raw draft to clipboard? It may contain credentials. Saved references are not resolved.', redirects:'Automatic redirects disabled to avoid leaking request data.', safeCurl:'Copy redacted cURL',
    title:'HTTP environments', newProfile:'New environment', name:'Name', origin:'HTTPS origin (immutable)', variables:'Non-secret variables (JSON object)', instructions:'Use {{baseUrl}} or {{VAR}} in URL, values or body. Use {{secret:TOKEN}} only in header/cookie values; the OS credential store is required. Do not put secrets in names or non-secret variables.',
    save:'Save environment', remove:'Delete environment', secretName:'Credential reference name', secretValue:'New credential (write-only)', saveSecret:'Save credential', removeSecret:'Remove credential', saved:'Saved credential names', confirm:'Remove the selected item?', close:'Close'
  },
  'zh-CN': {
    locked:'受保护的请求已锁定。请解锁系统凭据库，或明确删除这条记录。', folders:'文件夹', allFolders:'全部文件夹', folder:'请求文件夹', environment:'环境', noEnvironment:'无环境', manage:'管理环境', privateMode:'隐私请求 / 不记录历史',
    historyOnly:'历史仅保存源站、状态和耗时。旧历史已遮蔽，可清空删除。显式保存的请求已加密，名称、文件夹不加密。',
    rawCurl:'复制原始草稿到剪贴板？可能包含凭据，不解析已保存的凭据引用。', redirects:'为防止泄漏请求数据，已禁用自动重定向。', safeCurl:'复制脱敏 cURL',
    title:'HTTP 环境', newProfile:'新建环境', name:'名称', origin:'HTTPS 源站（不可变）', variables:'非秘密环境变量（JSON 对象）', instructions:'URL、值或正文可使用 {{baseUrl}} 或 {{VAR}}。仅在请求头和 Cookie 值中使用 {{secret:TOKEN}}，依赖系统安全凭据库。请勿在名称或普通变量中填写秘密。',
    save:'保存环境', remove:'删除环境', secretName:'凭据引用名称', secretValue:'新凭据（只写）', saveSecret:'保存凭据', removeSecret:'删除凭据', saved:'已保存凭据名称', confirm:'确定删除所选项目？', close:'关闭'
  },
  'ja-JP': {
    locked:'保護されたリクエストはロックされています。OS の認証情報ストアを解除するか、明示的に削除してください。', folders:'フォルダー', allFolders:'すべてのフォルダー', folder:'リクエストフォルダー', environment:'環境', noEnvironment:'環境なし', manage:'環境を管理', privateMode:'プライベートリクエスト / 履歴なし',
    historyOnly:'履歴はオリジン、状態、所要時間のみ保存します。旧履歴はマスクされ、消去できます。保存リクエストは暗号化されますが名前とフォルダーは対象外です。',
    rawCurl:'生の下書きをクリップボードにコピーしますか？認証情報が含まれる可能性があります。保存した参照は展開しません。', redirects:'データ漏洩防止のため自動リダイレクトは無効です。', safeCurl:'伏字の cURL をコピー',
    title:'HTTP 環境', newProfile:'新しい環境', name:'名前', origin:'HTTPS オリジン（変更不可）', variables:'秘密でない変数（JSON オブジェクト）', instructions:'URL、値、本文に {{baseUrl}} または {{VAR}} を使用できます。ヘッダーと Cookie の値のみ {{secret:TOKEN}} を使用可能です。OS の認証情報ストアが必要です。名前や通常変数に秘密を入力しないでください。',
    save:'環境を保存', remove:'環境を削除', secretName:'認証情報の参照名', secretValue:'新しい認証情報（書き込み専用）', saveSecret:'認証情報を保存', removeSecret:'認証情報を削除', saved:'保存された認証情報名', confirm:'選択した項目を削除しますか？', close:'閉じる'
  }
})
