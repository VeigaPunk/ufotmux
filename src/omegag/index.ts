/**
 * omegag compatibility slice: config emitter, key compat, action helpers.
 */
export {
  OMEGAG_BUTTON_CONTROLS,
  OMEGAG_BUTTON_KEYS,
  OMEGAG_LONG_PRESS_MS,
  emitOmegaGConfig,
  tomlString,
  type OmegaGButtonControl,
} from "./config.ts";
export {
  checkOmegaGKeyCompat,
  isOmegaGMouseToken,
  parseOmegaGCombo,
} from "./keys-compat.ts";
export {
  omegaGTmuxAction,
  quoteOmegaGArgv,
  tokenizeOmegaGArgv,
  validateOmegaGAction,
  type OmegaGActionValidation,
} from "./actions.ts";
