import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiErrorBody, ApiFailure, ApiSuccess, ErrorCode } from '@fixflow/shared';

const STATUS_BY_CODE: Record<ErrorCode, ContentfulStatusCode> = {
  bad_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  tenant_forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  validation_error: 422,
  rate_limited: 429,
  auth_not_configured: 503,
  storage_unavailable: 503,
  database_unavailable: 503,
  mailer_unavailable: 503,
  internal_error: 500,
};

/** Domain error carried to the central onError handler. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: ContentfulStatusCode;
  readonly details?: ApiErrorBody['details'];

  constructor(
    code: ErrorCode,
    message: string,
    detailsOrStatus?: ApiErrorBody['details'] | ContentfulStatusCode,
  ) {
    super(message);
    this.code = code;
    this.status = typeof detailsOrStatus === 'number' ? detailsOrStatus : STATUS_BY_CODE[code];
    if (Array.isArray(detailsOrStatus)) {
      this.details = detailsOrStatus;
    }
    this.name = 'AppError';
  }
}

export function successBody<T>(data: T, requestId?: string): ApiSuccess<T> {
  return requestId !== undefined ? { data, meta: { requestId } } : { data };
}

export function failureBody(
  code: ErrorCode,
  message: string,
  requestId?: string,
  details?: ApiErrorBody['details'],
): ApiFailure {
  const error: ApiErrorBody =
    details !== undefined ? { code, message, details } : { code, message };
  return requestId !== undefined ? { error, meta: { requestId } } : { error };
}
