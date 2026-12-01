const ALLOWED_EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

export const parseExternalUrl = (target) => {
  const parsed = new URL(target);
  if (!ALLOWED_EXTERNAL_SCHEMES.has(parsed.protocol)) {
    throw new Error('URL scheme cannot be opened externally');
  }
  return parsed;
};
