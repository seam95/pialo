import React from 'react';

import type { ToolPart as ToolPartType } from '@/lib/pi/model';
import { HighlightedCode } from '@/components/code/HighlightedCode';
import type { ToolPopupContent } from '../../types';
import { tryParseJsonOutput } from '../../toolRenderers';
import { isShellTool } from '@/lib/pi/tools';
import { TOOL_COLLAPSED_CUSTOM_STYLE, CODE_TAG_PROPS } from './toolRowStyles';
import { getToolOutputLanguage, getToolOutputText } from './toolOutputText';
import { StreamingPlainTextOutput } from './StreamingPlainTextOutput';
import { JsonToolOutput } from './JsonToolOutput';
import { CommandOutput } from './CommandOutput';

export const ToolScrollableTextOutput: React.FC<{
    output: string;
    part: ToolPartType;
    metadata: Record<string, unknown> | undefined;
    input: Record<string, unknown> | undefined;
    isStreaming?: boolean;
    onShowPopup?: (content: ToolPopupContent) => void;
}> = ({ output, part, metadata, input, isStreaming = false, onShowPopup: _onShowPopup }) => {
    const renderedOutput = getToolOutputText(output, part, metadata);
    const outputLanguage = getToolOutputLanguage(output, part, metadata, input);
    const jsonResult = React.useMemo(() => tryParseJsonOutput(renderedOutput), [renderedOutput]);
    if (isShellTool(part.tool) && isStreaming) {
        return (
            <div className="typography-code text-muted-foreground">
                <StreamingPlainTextOutput output={renderedOutput} />
            </div>
        );
    }

    if (jsonResult.isJson) {
        return (
            <JsonToolOutput
                jsonResult={jsonResult}
                renderedOutput={renderedOutput}
            />
        );
    }

    if (isShellTool(part.tool)) return <CommandOutput output={renderedOutput} language={outputLanguage} />;

    return (
        <div>
            <HighlightedCode
                language={outputLanguage}
                code={renderedOutput}
                style={TOOL_COLLAPSED_CUSTOM_STYLE}
                codeStyle={CODE_TAG_PROPS.style}
                wrap
            />
        </div>
    );
};

ToolScrollableTextOutput.displayName = 'ToolScrollableTextOutput';
