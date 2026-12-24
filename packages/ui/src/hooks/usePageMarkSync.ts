import * as React from 'react'

import type { ChatQuoteMark } from '@/components/chat/hooks/chatQuoteHighlightStore'
import { setPageMarks, type PageQuoteMark } from '@/components/chat/message/pageQuoteBridge'

export function usePageMarkSync(marks: readonly ChatQuoteMark[], focusedMarkId: string | null): void {
  const parts = React.useRef<Set<string>>(new Set())
  React.useEffect(() => {
    const byPart = new Map<string, PageQuoteMark[]>()
    for (const mark of marks) {
      const page = mark.anchor.page
      if (!page) continue
      const list = byPart.get(page.partId) ?? []
      const pageMark: PageQuoteMark = { id: mark.id, anchor: mark.anchor, focused: mark.id === focusedMarkId, readOnly: mark.readOnly }
      if (mark.number !== undefined) pageMark.number = mark.number
      list.push(pageMark)
      byPart.set(page.partId, list)
    }
    for (const partId of parts.current) if (!byPart.has(partId)) setPageMarks(partId, [])
    for (const [partId, pageMarks] of byPart) setPageMarks(partId, pageMarks)
    parts.current = new Set(byPart.keys())
  }, [focusedMarkId, marks])
}
