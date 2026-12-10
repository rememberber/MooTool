import { EditorState } from '@codemirror/state'

export function transformPastedDocument(getTransform: () => ((document: string) => string) | undefined) {
  return EditorState.transactionFilter.of((transaction) => {
    if (!transaction.docChanged || !transaction.isUserEvent('input.paste') || transaction.startState.readOnly) return transaction

    const transform = getTransform()
    if (!transform) return transaction

    const document = transaction.newDoc.toString()
    const formatted = transform(document)
    return formatted === document ? transaction : [transaction, {
      changes: { from: 0, to: document.length, insert: formatted },
      sequential: true
    }]
  })
}
