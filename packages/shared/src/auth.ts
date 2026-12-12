import { z } from 'zod';
import { isoTimestampSchema, uuidSchema } from './common.js';

export const MAX_EMAIL_LENGTH = 320;
export const MAX_USER_NAME_LENGTH = 150;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

/**
 * Normalized email address validator matching the database column limit.
 */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Must be a valid email address')
  .max(MAX_EMAIL_LENGTH, `Email must be at most ${String(MAX_EMAIL_LENGTH)} characters`);
export type Email = z.infer<typeof emailSchema>;

/**
 * Optional display name for user profiles.
 */
export const userNameSchema = z
  .string()
  .trim()
  .min(1, 'Name cannot be empty')
  .max(MAX_USER_NAME_LENGTH, `Name must be at most ${String(MAX_USER_NAME_LENGTH)} characters`);

/**
 * Password policy for user registration.
 */
export const signupPasswordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${String(MIN_PASSWORD_LENGTH)} characters`)
  .max(MAX_PASSWORD_LENGTH, `Password must be at most ${String(MAX_PASSWORD_LENGTH)} characters`);

/**
 * Password validator for login requests (requires non-empty input within bounds).
 */
export const loginPasswordSchema = z
  .string()
  .min(1, 'Password is required')
  .max(MAX_PASSWORD_LENGTH, `Password must be at most ${String(MAX_PASSWORD_LENGTH)} characters`);

export const signupRequestSchema = z.object({
  name: userNameSchema.optional(),
  email: emailSchema,
  password: signupPasswordSchema,
});
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: loginPasswordSchema,
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/**
 * Public user representation returned by auth endpoints (never exposes password hashes).
 */
export const authUserSchema = z.object({
  id: uuidSchema,
  name: z.string().nullable(),
  email: emailSchema,
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const authResponseSchema = z.object({
  user: authUserSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const logoutResponseSchema = z.object({
  success: z.literal(true),
});
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;
