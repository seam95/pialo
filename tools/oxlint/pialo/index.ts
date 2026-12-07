import { eslintCompatPlugin } from "@oxlint/plugins";

import { noCommentsRule } from "./rules/no-comments.ts";
import { noCrossRuntimeImportsRule } from "./rules/no-cross-runtime-imports.ts";
import { noEffectsInComponentsRule } from "./rules/no-effects-in-components.ts";
import { noModuleMocksInTestsRule } from "./rules/no-module-mocks-in-tests.ts";
import { noOpendirRule } from "./rules/no-opendir.ts";
import { noPhysicalSidesRule } from "./rules/no-physical-sides.ts";
import { noRawFetchRule } from "./rules/no-raw-fetch.ts";
import { noRealWaitsInTestsRule } from "./rules/no-real-waits-in-tests.ts";
import { noSessionListScanInSelectorsRule } from "./rules/no-session-list-scan-in-selectors.ts";
import { noShortEnumSelectRule } from "./rules/no-short-enum-select.ts";
import { noSourceTextInTestsRule } from "./rules/no-source-text-in-tests.ts";
import { noTimersRule } from "./rules/no-timers.ts";
import { noValueofTypeEscapeRule } from "./rules/no-valueof-type-escape.ts";
import { originCheckAwaitedRule } from "./rules/origin-check-awaited.ts";
import { noVirtualizerReturnFromHooksRule } from "./rules/no-virtualizer-return-from-hooks.ts";
import { piClientBoundariesRule } from "./rules/pi-client-boundaries.ts";
import { contractsBoundariesRule } from "./rules/contracts-boundaries.ts";
import { builtInSkillScriptsRule } from "./rules/built-in-skill-scripts.ts";
import { serverJsSpecifiersRule } from "./rules/server-js-specifiers.ts";
import { singlePiSettingsFactoryRule } from "./rules/single-pi-settings-factory.ts";

/**
 * Pialo's own lint rules. `oxlint.config.ts` runs the ones the code
 * already satisfies and fails on any finding; `oxlint.anti-slop.config.ts`
 * runs the ones with a backlog, as a ratchet over changed files.
 */
const pialoPlugin = eslintCompatPlugin({
  meta: { name: "pialo" },
  rules: {
    "no-comments": noCommentsRule,
    "no-cross-runtime-imports": noCrossRuntimeImportsRule,
    "no-effects-in-components": noEffectsInComponentsRule,
    "no-module-mocks-in-tests": noModuleMocksInTestsRule,
    "no-opendir": noOpendirRule,
    "no-physical-sides": noPhysicalSidesRule,
    "no-raw-fetch": noRawFetchRule,
    "no-real-waits-in-tests": noRealWaitsInTestsRule,
    "no-session-list-scan-in-selectors": noSessionListScanInSelectorsRule,
    "no-short-enum-select": noShortEnumSelectRule,
    "no-source-text-in-tests": noSourceTextInTestsRule,
    "no-timers": noTimersRule,
    "no-valueof-type-escape": noValueofTypeEscapeRule,
    "origin-check-awaited": originCheckAwaitedRule,
    "no-virtualizer-return-from-hooks": noVirtualizerReturnFromHooksRule,
    "pi-client-boundaries": piClientBoundariesRule,
    "contracts-boundaries": contractsBoundariesRule,
    "built-in-skill-scripts": builtInSkillScriptsRule,
    "server-js-specifiers": serverJsSpecifiersRule,
    "single-pi-settings-factory": singlePiSettingsFactoryRule,
  },
});

export default pialoPlugin;
