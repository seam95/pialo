import { createRequire } from 'node:module';

import type { DateTime as LuxonDateTime, IANAZone as LuxonIANAZone } from 'luxon';

const require = createRequire(import.meta.url);
// SAFETY: the CommonJS build exports the same DateTime and IANAZone the package's declarations describe.
const luxon = require('luxon') as typeof import('luxon');

export const DateTime = luxon.DateTime;
export const IANAZone = luxon.IANAZone;

export type DateTime = LuxonDateTime;
export type IANAZone = LuxonIANAZone;
