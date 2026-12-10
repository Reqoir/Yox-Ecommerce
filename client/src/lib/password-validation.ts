/**
 * @file password-validation.ts
 * @description Shared password strength rules and API error extraction matching backend auth validators.
 */

export const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).*$/;
export const PASSWORD_REQUIREMENT_MSG =
  'Password must be 8+ characters with an uppercase letter, lowercase letter, number, and special character';

export interface PasswordCriteria {
  minLength: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
}

export function getPasswordCriteria(password: string): PasswordCriteria {
  return {
    minLength: password.length >= 8 && password.length <= 128,
    hasUppercase: /[A-Z]/.test(password),
    hasLowercase: /[a-z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSpecial: /[^A-Za-z0-9]/.test(password),
  };
}

export function isStrongPassword(password: string): boolean {
  const c = getPasswordCriteria(password);
  return c.minLength && c.hasUppercase && c.hasLowercase && c.hasNumber && c.hasSpecial;
}

/**
 * Extracts a clean user-facing validation or API message from Axios errors.
 * Returns null on HTTP 429 so callers do not emit a duplicate toast alongside the Axios interceptor.
 */
export function extractAuthErrorMessage(error: any, fallback: string): string | null {
  if (error?.response?.status === 429) {
    return null;
  }
  const firstFieldError = error?.response?.data?.errors?.[0]?.message;
  if (typeof firstFieldError === 'string' && firstFieldError.trim()) {
    return firstFieldError;
  }
  const serverMessage = error?.response?.data?.message;
  if (typeof serverMessage === 'string' && serverMessage.trim()) {
    return serverMessage;
  }
  if (typeof error?.message === 'string' && error.message.trim()) {
    return error.message;
  }
  return fallback;
}
