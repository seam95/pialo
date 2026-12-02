import type { CustomRendererProps } from 'streamdown'

import { useMarkdownPresentation } from './MarkdownPresentationContext'
import { isLiteralFence } from '../uiBlocks/taggedBlocks'
import { useReplyUiBlockComponent, useUiBlockComponent } from '../uiBlocks/useUiBlockComponent'

export function MarkdownUiBlock(props: CustomRendererProps) {
  const { purpose, uiBlocks } = useMarkdownPresentation()
  if (!uiBlocks || isLiteralFence(props.meta)) return <pre dir="ltr"><code>{props.code}</code></pre>
  return purpose === 'image' ? <ImageUiBlock {...props} /> : <ReplyMarkdownUiBlock {...props} />
}

function ImageUiBlock({ code, isIncomplete }: CustomRendererProps) {
  const UiBlock = useUiBlockComponent()
  if (!UiBlock) return <pre dir="ltr"><code>{code}</code></pre>
  return <UiBlock source={code} complete={!isIncomplete} />
}

function ReplyMarkdownUiBlock({ code, isIncomplete }: CustomRendererProps) {
  const { settledReply, directory, uiBlocks } = useMarkdownPresentation()
  const ReplyUiBlock = useReplyUiBlockComponent()
  if (!uiBlocks) return <pre dir="ltr"><code>{code}</code></pre>
  if (!ReplyUiBlock) return <pre dir="ltr"><code>{code}</code></pre>
  return <ReplyUiBlock code={code} complete={!isIncomplete} reply={settledReply} directory={directory ?? ''} />
}
