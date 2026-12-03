/** Only synchronous domain validation is safe to expose as the legacy HTTP 400 message. */
export class ContentValidationError extends Error {
  constructor(message: string, cause?: unknown) { super(message, { cause }); this.name = 'ContentValidationError'; }
}

export function validateContent<T>(work: () => T): T {
  try { return work(); }
  catch (error) {
    if (error instanceof ContentValidationError) throw error;
    if (!(error instanceof Error) || error instanceof TypeError || error instanceof RangeError) throw error;
    throw new ContentValidationError(error.message, error);
  }
}
