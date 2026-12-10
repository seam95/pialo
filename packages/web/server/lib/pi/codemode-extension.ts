import { createCodemodeExtension as createPiCodemodeExtension } from '@earendil-works/pi-coding-agent';

import type { InlineExtension } from '@earendil-works/pi-coding-agent';

export const CODEMODE_EXTENSION_NAME = 'codemode';

export const createCodemodeExtension = (): InlineExtension => ({
  name: CODEMODE_EXTENSION_NAME,
  builtin: true,
  replaceable: true,
  factory: createPiCodemodeExtension(),
});
