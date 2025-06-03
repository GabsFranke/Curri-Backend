// File: backend/src/common/types/result.type.ts
export type Result<T, E extends Error = Error> =
  | { success: true; data: T }
  | { success: false; error: E };

// Helper functions to create success/error results
export const success = <T>(data: T): Result<T, never> => ({
  success: true,
  data,
});
export const failure = <E extends Error>(error: E): Result<never, E> => ({
  success: false,
  error,
});
