import {
  loginRequestSchema,
  signupRequestSchema,
  type ApiErrorDetail,
  type LoginRequest,
  type SignupRequest,
} from '@virallens/shared';

export type SignupField = 'name' | 'email' | 'password';
export type LoginField = 'email' | 'password';

export type ValidationResult<TData, TField extends string> =
  { success: true; data: TData } | { success: false; fieldErrors: Partial<Record<TField, string>> };

function mapZodIssues<TField extends string>(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): Partial<Record<TField, string>> {
  const fieldErrors: Partial<Record<TField, string>> = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && !fieldErrors[field as TField]) {
      fieldErrors[field as TField] = issue.message;
    }
  }
  return fieldErrors;
}

/**
 * Validates signup form values against the shared Zod schema.
 * Empty/whitespace-only names are omitted so optional name remains truly optional.
 */
export function validateSignupInput(raw: {
  name?: string;
  email: string;
  password: string;
}): ValidationResult<SignupRequest, SignupField> {
  const trimmedName = raw.name?.trim();
  const candidate = {
    email: raw.email,
    password: raw.password,
    ...(trimmedName ? { name: trimmedName } : {}),
  };

  const parsed = signupRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      success: false,
      fieldErrors: mapZodIssues<SignupField>(parsed.error.issues),
    };
  }

  return {
    success: true,
    data: parsed.data,
  };
}

/**
 * Validates login form values against the shared Zod schema.
 */
export function validateLoginInput(raw: {
  email: string;
  password: string;
}): ValidationResult<LoginRequest, LoginField> {
  const parsed = loginRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      success: false,
      fieldErrors: mapZodIssues<LoginField>(parsed.error.issues),
    };
  }

  return {
    success: true,
    data: parsed.data,
  };
}

/**
 * Extracts field-level error messages from a standardized API validation error response.
 */
export function extractFieldErrorsFromApiDetails<TField extends string>(
  details: ReadonlyArray<ApiErrorDetail> | undefined,
  allowedFields: ReadonlySet<TField>,
): Partial<Record<TField, string>> {
  const fieldErrors: Partial<Record<TField, string>> = {};
  if (!details) {
    return fieldErrors;
  }

  for (const detail of details) {
    if (detail.field && allowedFields.has(detail.field as TField)) {
      const key = detail.field as TField;
      if (!fieldErrors[key]) {
        fieldErrors[key] = detail.message;
      }
    }
  }

  return fieldErrors;
}

/**
 * Restricts post-auth redirects to safe same-origin relative paths.
 */
export function sanitizeRedirectPath(
  nextPath: string | null | undefined,
  fallback = '/dashboard',
): string {
  if (!nextPath) {
    return fallback;
  }
  const trimmed = nextPath.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  return trimmed;
}
