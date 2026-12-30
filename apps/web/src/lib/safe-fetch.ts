export type AuthErrorAction =
  | "login"
  | "signup"
  | "forgot"
  | "reset"
  | "admin-login";

export interface SafeJsonResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  isJson: boolean;
}

/**
 * Error subclass reserved strictly for sanitized, user-safe messages.
 * Unexpected runtime errors (SyntaxError, TypeError, etc.) are never wrapped here.
 */
export class ApiClientError extends Error {
  public readonly status: number;

  constructor(message: string, status: number = 0) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
  }
}

const TECHNICAL_ERROR_PATTERN =
  /unexpected\s+(?:end\s+of\s+json|token)|json\.parse|syntaxerror|typeerror|referenceerror|econnrefused|enotfound|etimedout|socket\s+hang\s+up|fetch\s+failed|failed\s+to\s+fetch|load\s+failed|prisma|\bP\d{4}\b|<!doctype|<html\b|stack\s+trace|\bat\s+\S+\s+\(/i;

export function isSafeUserMessage(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 240) return false;
  return !TECHNICAL_ERROR_PATTERN.test(trimmed);
}

/**
 * Safely reads and parses a fetch Response without throwing SyntaxError on
 * empty bodies, HTML error pages, redirects, or truncated JSON payloads.
 */
export async function readApiJson<T = Record<string, unknown>>(
  response: Response
): Promise<SafeJsonResult<T>> {
  let rawText = "";
  try {
    rawText = await response.text();
  } catch (err) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[safe-fetch] Failed to read response body:", err);
    }
    return {
      ok: response.ok,
      status: response.status,
      data: null,
      isJson: false,
    };
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: response.ok,
      status: response.status,
      data: null,
      isJson: false,
    };
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    return {
      ok: response.ok,
      status: response.status,
      data: parsed as T,
      isJson: true,
    };
  } catch (err) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[safe-fetch] Received non-JSON response:", response.status, err);
    }
    return {
      ok: response.ok,
      status: response.status,
      data: null,
      isJson: false,
    };
  }
}

export function getAuthUnavailableFallback(action: AuthErrorAction): string {
  switch (action) {
    case "signup":
      return "We're having trouble creating your account right now. Please try again shortly.";
    case "forgot":
      return "We're having trouble sending reset instructions right now. Please try again shortly.";
    case "reset":
      return "We're having trouble updating your password right now. Please try again shortly.";
    case "admin-login":
    case "login":
    default:
      return "We're having trouble signing you in right now. Please try again shortly.";
  }
}

/**
 * Maps an auth HTTP status and optional server error payload to a polite,
 * non-enumerating message suitable for end users.
 */
export function getUserFriendlyAuthError(
  status: number,
  serverError: unknown,
  action: AuthErrorAction = "login"
): string {
  if (isSafeUserMessage(serverError)) {
    return serverError.trim();
  }

  if (status === 401) {
    if (action === "admin-login") {
      return "Incorrect administrator email or password. Please check your details and try again.";
    }
    if (action === "reset") {
      return "Your password reset session has expired or is invalid. Please request a new link.";
    }
    return "Incorrect email or password. Please check your details and try again.";
  }

  if (status === 403) {
    return "Your request could not be verified. Please refresh the page and try again.";
  }

  if (status === 423) {
    return "Too many failed login attempts. Your account is temporarily locked for 30 minutes.";
  }

  if (status === 429) {
    return "Too many attempts. Please wait a minute and try again.";
  }

  if (status === 400 || status === 404 || status === 422) {
    switch (action) {
      case "signup":
        return "Unable to create account. Please check your details and try again.";
      case "forgot":
        return "Please enter a valid email address and try again.";
      case "reset":
        return "Unable to update password. Please check your entries and try again.";
      case "admin-login":
      case "login":
      default:
        return "Please check your email and password and try again.";
    }
  }

  return getAuthUnavailableFallback(action);
}

/**
 * Converts a caught error into a safe UI message. Never leaks raw SyntaxError,
 * TypeError, or unexpected runtime error strings to end users.
 */
export function toUserFriendlyCatchError(
  err: unknown,
  fallback: string
): string {
  if (err instanceof ApiClientError && isSafeUserMessage(err.message)) {
    return err.message.trim();
  }

  if (process.env.NODE_ENV !== "production") {
    console.error("[auth] Unexpected client request error:", err);
  }

  if (err instanceof Error) {
    if (err.name === "AbortError") {
      return "The request timed out. Please try again.";
    }
    if (
      err instanceof TypeError &&
      /failed to fetch|load failed|networkerror|fetch failed/i.test(err.message)
    ) {
      return "Unable to reach the server. Please check your internet connection and try again.";
    }
  }

  return fallback;
}
