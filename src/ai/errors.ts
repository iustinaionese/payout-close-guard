/** A replayed run met a prompt that was never recorded. */
export class MissingRecordingError extends Error {}

/**
 * An error that retrying cannot fix: no key, a rejected key, no credit, no endpoint
 * that meets the routing rules, or a malformed request. The run stops, instead of
 * quietly sending every judgement case to a person.
 */
export class FatalGatewayError extends Error {}
