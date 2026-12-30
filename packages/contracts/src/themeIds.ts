export const normalizeThemeId = (themeId: string): string => {
  if (themeId === 'mono-plus-light') return 'pialo-light';
  if (themeId === 'mono-plus-dark') return 'pialo-dark';
  return themeId;
};
