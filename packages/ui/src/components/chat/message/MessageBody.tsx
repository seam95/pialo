import React from 'react';
import type { MessageBodyProps } from './body/messageBodyProps';
import { UserMessageBody } from './body/UserMessageBody';
import { AssistantMessageBody } from './body/AssistantMessageBody';


const MessageBody = React.memo(({ isUser, ...props }: MessageBodyProps) => {

    if (isUser) {
        return (
            <UserMessageBody
                parts={props.parts}
                messageCreatedAt={props.messageCreatedAt}
                isMobile={props.isMobile}
                alwaysShowActions={props.alwaysShowActions}
                hasTouchInput={props.hasTouchInput}
                hasTextContent={props.hasTextContent}
                onCopyMessage={props.onCopyMessage}
                onEditMessage={props.onEditMessage}
                onRevertMessage={props.onRevertMessage}
                copiedMessage={props.copiedMessage}
                onSelectMessages={props.onSelectMessages}
                onShowPopup={props.onShowPopup}
                contextPinned={props.contextPinned}
                contextPinPending={props.contextPinPending}
                onToggleContextPin={props.onToggleContextPin}
                userMessagePart={props.userMessagePart}
                extraActions={props.extraActions}
                promptOrigin={props.promptOrigin}
            />
        );
    }

    return <AssistantMessageBody {...props} />;
});

export default MessageBody;
