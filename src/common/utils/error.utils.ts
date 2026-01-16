export const getErrorMessage = (error: unknown, context?: string): string => {
  let baseMessage = 'Unknown error occurred';
  if (error instanceof Error) {
    // This includes HttpException
    baseMessage = error.message;
  } else if (typeof error === 'string') {
    baseMessage = error;
  } else if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    baseMessage = error.message;
  }
  // Optionally, add more checks for specific error structures if needed

  return context ? `${context}: ${baseMessage}` : baseMessage;
};
