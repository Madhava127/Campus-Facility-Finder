export class AppError extends Error {
  constructor(
    message: string,
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AppError";
  }
}

type ErrorLike = {
  message?: unknown;
  code?: unknown;
};

const POSTGRES_ERROR_MESSAGES: Record<string, string> = {
  "23505": "A matching record already exists.",
  "23503": "This action conflicts with related campus records.",
  "23514": "The submitted values did not pass validation.",
  "42501": "You do not have permission to perform this action.",
  PGRST116: "The requested record was not found or is not accessible.",
};

export function getErrorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;

  if (typeof error === "object" && error !== null) {
    const record = error as ErrorLike;
    if (typeof record.code === "string" && record.code in POSTGRES_ERROR_MESSAGES) {
      return POSTGRES_ERROR_MESSAGES[record.code];
    }
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message;
    }
  }

  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  if (typeof error === "string" && error.trim()) {
    return error;
  }

  return "An unexpected error occurred. Please try again.";
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

export function ensureAffectedRows<T>(
  rows: T[] | null | undefined,
  message = "You do not have permission to modify this record, or it no longer exists.",
): T[] {
  if (!rows || rows.length === 0) {
    throw new AppError(message, "PERMISSION_OR_NOT_FOUND");
  }
  return rows;
}
