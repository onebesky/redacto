export type RedactoErrorCode =
  | 'INVALID_OPTIONS'
  | 'INVALID_MAP'
  | 'INVALID_INPUT'
  | 'DETECTOR_FAILED'
  | 'ASYNC_REQUIRED'
  | 'REPLACEMENT_FAILED';

/** Every error thrown by redacto is an instance of this class. */
export class RedactoError extends Error {
  readonly code: RedactoErrorCode;

  constructor(code: RedactoErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RedactoError';
    this.code = code;
  }
}
