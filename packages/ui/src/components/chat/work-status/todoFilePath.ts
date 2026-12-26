const FILE_PATH_PATTERN = /(?:^|[\s(`'"])((?:\/|\.\/|\.\.\/)?(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+\.[A-Za-z0-9]{1,10})(?=$|[\s)`'",:;!?])/;

export function extractTodoFilePath(text: string): string | null {
  const match = FILE_PATH_PATTERN.exec(text);
  return match?.[1] ?? null;
}
