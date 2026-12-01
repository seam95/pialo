import * as React from 'react';

import { delimiterForPath } from '../previews/delimitedText';
import { detectTableDelimiter, type TableDelimiter } from '../previews/tableDelimiter';

export const useTableDelimiter = (content: string | null | undefined, filePath: string) => {
  const detected = React.useMemo(() => (
    content ? detectTableDelimiter(content) ?? delimiterForPath(filePath) : delimiterForPath(filePath)
  ), [content, filePath]);
  const [override, setOverride] = React.useState<TableDelimiter | null>(null);

  React.useEffect(() => {
    setOverride(null);
  }, [filePath]);

  return {
    delimiter: override ?? detected,
    detected,
    setDelimiter: setOverride,
  };
};
