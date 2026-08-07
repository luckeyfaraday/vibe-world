/**
 * Typed persistence failures. Callers surface these to the player; they must
 * never be swallowed as generic errors.
 */

export type PersistErrorCode =
  | "quota_exceeded"
  | "upgrade_blocked"
  | "schema_version"
  | "not_found"
  | "invalid"
  | "unavailable";

export class PersistError extends Error {
  readonly code: PersistErrorCode;
  override readonly cause?: unknown;

  constructor(code: PersistErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "PersistError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

export class PersistQuotaExceededError extends PersistError {
  constructor(message = "IndexedDB quota exceeded", cause?: unknown) {
    super("quota_exceeded", message, cause);
    this.name = "PersistQuotaExceededError";
  }
}

export class PersistUpgradeBlockedError extends PersistError {
  constructor(message = "IndexedDB upgrade blocked by another connection", cause?: unknown) {
    super("upgrade_blocked", message, cause);
    this.name = "PersistUpgradeBlockedError";
  }
}

export class PersistSchemaVersionError extends PersistError {
  readonly foundVersion: number;
  readonly supportedVersion: number;

  constructor(foundVersion: number, supportedVersion: number, message?: string) {
    super(
      "schema_version",
      message
        ?? `Unsupported save schema version ${foundVersion} (supported ≤ ${supportedVersion})`,
    );
    this.name = "PersistSchemaVersionError";
    this.foundVersion = foundVersion;
    this.supportedVersion = supportedVersion;
  }
}

/** Map a raw IndexedDB / DOM failure to a typed PersistError when possible. */
export function classifyIdbError(error: unknown): PersistError {
  if (error instanceof PersistError) return error;

  const name = error && typeof error === "object" && "name" in error
    ? String((error as { name: unknown }).name)
    : "";
  const message = error instanceof Error ? error.message : String(error ?? "unknown IndexedDB error");

  if (name === "QuotaExceededError" || /quota/i.test(message)) {
    return new PersistQuotaExceededError(message, error);
  }
  if (name === "VersionError" || /blocked/i.test(message) || /upgrade/i.test(name + message)) {
    return new PersistUpgradeBlockedError(message, error);
  }
  return new PersistError("unavailable", message, error);
}
