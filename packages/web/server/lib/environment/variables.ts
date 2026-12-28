const VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
export type EnvironmentVariables = Record<string, string>;
export type ProcessEnvironment = Record<string, string | undefined>;
export const MAX_VARIABLES = 200;
const MAX_VARIABLE_NAME_LENGTH = 256;
export const MAX_VARIABLE_VALUE_LENGTH = 32_000;

export const isVariableName = (name: string) => name.length <= MAX_VARIABLE_NAME_LENGTH
  && VARIABLE_NAME_PATTERN.test(name)
  && name !== '__proto__';

const hasOwn = (record: ProcessEnvironment, key: string) => Object.prototype.hasOwnProperty.call(record, key);

const isPathListName = (name: string) => {
  const upper = name.toUpperCase();
  return upper === 'PATH' || upper === 'CDPATH' || upper.endsWith('_PATH');
};

const existingSpelling = (baseEnv: ProcessEnvironment, name: string) => {
  if (hasOwn(baseEnv, name)) return name;
  const upper = name.toUpperCase();
  return Object.keys(baseEnv).find((key) => key.toUpperCase() === upper) ?? name;
};

const mergeListValue = (front: string, back: string, delimiter: string) => {
  const seen = new Set();
  const segments: string[] = [];
  for (const segment of [...front.split(delimiter), ...back.split(delimiter)]) {
    if (!segment || seen.has(segment)) continue;
    seen.add(segment);
    segments.push(segment);
  }
  return segments.join(delimiter);
};

export const overlayEnvironment = (baseEnv: ProcessEnvironment, variables: EnvironmentVariables, delimiter = process.platform === 'win32' ? ';' : ':') => {
  const next = { ...baseEnv };
  for (const [name, value] of Object.entries(variables)) {
    if (!isPathListName(name)) {
      next[name] = value;
      continue;
    }
    const key = existingSpelling(next, name);
    const inherited = next[key];
    next[key] = inherited ? mergeListValue(value, inherited, delimiter) : value;
  }
  return next;
};
