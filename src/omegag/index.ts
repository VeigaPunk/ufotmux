/**
 * omegag compatibility slice: config emitter, key compat, action helpers.
 */
export {
  OMEGAG_BUTTON_CONTROLS,
  OMEGAG_BUTTON_KEYS,
  OMEGAG_DEFAULT_GYRO,
  OMEGAG_LONG_PRESS_MS,
  emitOmegaGConfig,
  hasUnpairedSurrogate,
  tomlString,
  validateOmegaGConfigObject,
  type OmegaGButtonControl,
} from "./config.ts";
export {
  checkOmegaGKeyCompat,
  isOmegaGMouseToken,
  isOmegaGWhitespace,
  parseOmegaGCombo,
  splitOmegaGWhitespace,
  trimOmegaGWhitespace,
} from "./keys-compat.ts";
export {
  OMEGAG_DEFAULT_TMUX_ACTIONS,
  isOmegaGTmuxActionName,
  omegaGTmuxAction,
  quoteOmegaGArgv,
  tokenizeOmegaGArgv,
  validateOmegaGAction,
  type OmegaGActionValidation,
} from "./actions.ts";
