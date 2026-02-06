/**
 * Utility for detecting quota/rate limit errors from various LLM providers
 */

export interface QuotaError {
  isQuotaError: boolean;
  provider: string;
  errorType: 'rate_limit' | 'quota_exceeded' | 'throttling' | 'unknown';
  message: string;
  retryAfter?: number; // Seconds to wait before retry
}

/**
 * Detects if an error is related to quota/rate limits
 */
export function detectQuotaError(error: unknown, provider: string): QuotaError {
  const errorMessage = getErrorMessage(error);
  const errorCode = getErrorCode(error);
  const statusCode = getStatusCode(error);

  // AWS Bedrock quota errors
  if (provider === 'bedrock') {
    // ThrottlingException
    if (
      errorCode === 'ThrottlingException' ||
      errorMessage.includes('ThrottlingException')
    ) {
      return {
        isQuotaError: true,
        provider,
        errorType: 'throttling',
        message: 'AWS Bedrock throttling limit exceeded',
        retryAfter: extractRetryAfter(error),
      };
    }

    // ServiceQuotaExceededException
    if (
      errorCode === 'ServiceQuotaExceededException' ||
      errorMessage.includes('ServiceQuotaExceededException')
    ) {
      return {
        isQuotaError: true,
        provider,
        errorType: 'quota_exceeded',
        message: 'AWS Bedrock service quota exceeded',
      };
    }

    // ModelNotReadyException (model quota)
    if (
      errorCode === 'ModelNotReadyException' ||
      errorMessage.includes('ModelNotReadyException')
    ) {
      return {
        isQuotaError: true,
        provider,
        errorType: 'quota_exceeded',
        message: 'AWS Bedrock model quota exceeded',
      };
    }

    // TooManyRequestsException
    if (
      errorCode === 'TooManyRequestsException' ||
      statusCode === 429 ||
      errorMessage.includes('TooManyRequestsException')
    ) {
      return {
        isQuotaError: true,
        provider,
        errorType: 'rate_limit',
        message: 'AWS Bedrock rate limit exceeded',
        retryAfter: extractRetryAfter(error),
      };
    }
  }

  // OpenAI quota errors
  if (provider === 'openai') {
    if (statusCode === 429 || errorMessage.includes('rate_limit_exceeded')) {
      return {
        isQuotaError: true,
        provider,
        errorType: 'rate_limit',
        message: 'OpenAI rate limit exceeded',
        retryAfter: extractRetryAfter(error),
      };
    }

    if (errorMessage.includes('insufficient_quota')) {
      return {
        isQuotaError: true,
        provider,
        errorType: 'quota_exceeded',
        message: 'OpenAI quota exceeded',
      };
    }
  }

  // Anthropic quota errors
  if (provider === 'anthropic') {
    if (statusCode === 429 || errorMessage.includes('rate_limit_error')) {
      return {
        isQuotaError: true,
        provider,
        errorType: 'rate_limit',
        message: 'Anthropic rate limit exceeded',
        retryAfter: extractRetryAfter(error),
      };
    }
  }

  // Google Gemini quota errors
  if (provider === 'gemini') {
    if (statusCode === 429 || errorMessage.includes('RESOURCE_EXHAUSTED')) {
      return {
        isQuotaError: true,
        provider,
        errorType: 'rate_limit',
        message: 'Google Gemini rate limit exceeded',
        retryAfter: extractRetryAfter(error),
      };
    }
  }

  // Generic 429 status code
  if (statusCode === 429) {
    return {
      isQuotaError: true,
      provider,
      errorType: 'rate_limit',
      message: `${provider} rate limit exceeded`,
      retryAfter: extractRetryAfter(error),
    };
  }

  return {
    isQuotaError: false,
    provider,
    errorType: 'unknown',
    message: errorMessage,
  };
}

/**
 * Extract error message from various error formats
 */
function getErrorMessage(error: unknown): string {
  if (!error) return 'Unknown error';
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && 'message' in error) {
    return String(error.message);
  }
  return JSON.stringify(error);
}

/**
 * Extract error code from various error formats
 */
function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;

  // AWS SDK error format
  if ('code' in error) return String(error.code);
  if ('Code' in error) return String(error.Code);

  // Langchain error format
  if (
    'error' in error &&
    typeof error.error === 'object' &&
    error.error !== null
  ) {
    const nestedError = error.error as Record<string, unknown>;
    if ('code' in nestedError) return String(nestedError.code);
  }

  return undefined;
}

/**
 * Extract HTTP status code from various error formats
 */
function getStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;

  // Direct status property
  if ('status' in error && typeof error.status === 'number') {
    return error.status;
  }

  // Response object
  if (
    'response' in error &&
    typeof error.response === 'object' &&
    error.response !== null
  ) {
    const response = error.response as Record<string, unknown>;
    if ('status' in response && typeof response.status === 'number') {
      return response.status;
    }
  }

  // AWS SDK format
  if (
    '$metadata' in error &&
    typeof error.$metadata === 'object' &&
    error.$metadata !== null
  ) {
    const metadata = error.$metadata as Record<string, unknown>;
    if (
      'httpStatusCode' in metadata &&
      typeof metadata.httpStatusCode === 'number'
    ) {
      return metadata.httpStatusCode;
    }
  }

  return undefined;
}

/**
 * Extract retry-after header value (in seconds)
 */
function extractRetryAfter(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;

  // Check response headers
  if (
    'response' in error &&
    typeof error.response === 'object' &&
    error.response !== null
  ) {
    const response = error.response as Record<string, unknown>;
    if (
      'headers' in response &&
      typeof response.headers === 'object' &&
      response.headers !== null
    ) {
      const headers = response.headers as Record<string, unknown>;
      const retryAfter = headers['retry-after'] || headers['Retry-After'];
      if (typeof retryAfter === 'string') {
        const seconds = parseInt(retryAfter, 10);
        if (!isNaN(seconds)) return seconds;
      }
      if (typeof retryAfter === 'number') return retryAfter;
    }
  }

  return undefined;
}
