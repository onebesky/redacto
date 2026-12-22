export { createRedactor, detect, redact, redactObject } from './redact.js';
export {
  createRestoreStream,
  createRestoreTransform,
  restore,
  restoreIterable,
  restoreObject,
} from './restore.js';
export { assertValidMap, createMap, mergeMaps } from './map.js';
export { builtinDetectors, defaultDetectors, regexDetector } from './detectors/index.js';
export type { RegexDetectorSpec } from './detectors/index.js';
export { RedactoError } from './errors.js';
export type { RedactoErrorCode } from './errors.js';
export type {
  BuiltinDetectorName,
  BuiltinEntityType,
  DetectedEntity,
  Detector,
  DetectorMatch,
  EntityType,
  MapEntry,
  MaskOptions,
  PathEntity,
  RedactCallOptions,
  RedactedEntity,
  RedactionMap,
  RedactObjectResult,
  RedactOptions,
  Redactor,
  RedactResult,
  ReplaceContext,
  Replacer,
  RestoreOptions,
  RestoreStream,
  Rng,
  Session,
  Strategy,
  StrategyByType,
} from './types.js';
