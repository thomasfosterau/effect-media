/**
 * The typed errors every backend reports. Each names the backend that raised
 * it, so a program that swaps backends can still tell where a failure came from.
 */
import * as Schema from "effect/Schema";

const common = {
  /** The backend that raised the error, such as `"sharp"` or `"wasm"`. */
  backend: Schema.String,
  /** The media type involved, when known. */
  mediaType: Schema.optionalKey(Schema.String),
  /** The underlying error from the backend, kept for debugging. */
  cause: Schema.optionalKey(Schema.Defect()),
};

/** The input could not be decoded: corrupt, truncated or not what its media type claims. */
export class DecodeError extends Schema.TaggedError<
  DecodeError,
  { readonly brand: unique symbol }
>()("DecodeError", {
  ...common,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.backend} could not decode ${this.mediaType ?? "input"}: ${this.reason}`;
  }
}

/** The output could not be encoded with the requested format or options. */
export class EncodeError extends Schema.TaggedError<
  EncodeError,
  { readonly brand: unique symbol }
>()("EncodeError", {
  ...common,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.backend} could not encode ${this.mediaType ?? "output"}: ${this.reason}`;
  }
}

/** The backend cannot read or write this media type at all. */
export class UnsupportedFormat extends Schema.TaggedError<
  UnsupportedFormat,
  { readonly brand: unique symbol }
>()("UnsupportedFormat", {
  ...common,
  direction: Schema.Literals(["decode", "encode"]),
}) {
  override get message(): string {
    return `${this.backend} cannot ${this.direction} ${this.mediaType ?? "this format"}`;
  }
}

/**
 * The backend cannot perform an operation, rather than silently approximating
 * it. `operation` is the operation's tag, such as `"Resize"`.
 */
export class UnsupportedOperation extends Schema.TaggedError<
  UnsupportedOperation,
  { readonly brand: unique symbol }
>()("UnsupportedOperation", {
  ...common,
  operation: Schema.String,
  detail: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    const detail = this.detail === undefined ? "" : ` (${this.detail})`;
    return `${this.backend} does not support ${this.operation}${detail}`;
  }
}

/** Width or height is zero, negative, not an integer, or too large for the backend. */
export class InvalidDimensions extends Schema.TaggedError<
  InvalidDimensions,
  { readonly brand: unique symbol }
>()("InvalidDimensions", {
  ...common,
  width: Schema.Finite,
  height: Schema.Finite,
}) {
  override get message(): string {
    return `${this.backend} cannot handle dimensions ${this.width}×${this.height}`;
  }
}

/**
 * A pipeline step has an invalid value, such as a zero or fractional width or
 * a padding wider than any image can be. `index` is the step's position in the
 * pipeline and `operation` its tag, such as `"Resize"`.
 */
export class InvalidTransform extends Schema.TaggedError<
  InvalidTransform,
  { readonly brand: unique symbol }
>()("InvalidTransform", {
  ...common,
  operation: Schema.String,
  index: Schema.Int,
  detail: Schema.String,
}) {
  override get message(): string {
    return `${this.backend}: step ${this.index} (${this.operation}) is invalid: ${this.detail}`;
  }
}

/**
 * The input would exceed a configured limit, such as a pixel count that guards
 * against decompression bombs.
 */
export class ResourceLimitExceeded extends Schema.TaggedError<
  ResourceLimitExceeded,
  { readonly brand: unique symbol }
>()("ResourceLimitExceeded", {
  ...common,
  limit: Schema.String,
  value: Schema.Finite,
  maximum: Schema.Finite,
}) {
  override get message(): string {
    return `${this.backend}: ${this.limit} ${this.value} exceeds the limit of ${this.maximum}`;
  }
}

/**
 * The backend failed to apply a planned operation, for example because the
 * engine ran out of memory or refused the image size.
 */
export class TransformError extends Schema.TaggedError<
  TransformError,
  { readonly brand: unique symbol }
>()("TransformError", {
  ...common,
  operation: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.backend} could not apply ${this.operation}: ${this.reason}`;
  }
}

/**
 * The backend could not be built, such as when its codecs fail to load. A
 * caller that can't recover turns it into a defect with `Layer.orDie`.
 */
export class BackendUnavailable extends Schema.TaggedError<
  BackendUnavailable,
  { readonly brand: unique symbol }
>()("BackendUnavailable", {
  ...common,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.backend} is unavailable: ${this.reason}`;
  }
}

/** Any error a media backend can raise. */
export type MediaError =
  | DecodeError
  | EncodeError
  | UnsupportedFormat
  | UnsupportedOperation
  | InvalidDimensions
  | InvalidTransform
  | ResourceLimitExceeded
  | TransformError
  | BackendUnavailable;
