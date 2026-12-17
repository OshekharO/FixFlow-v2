/**
 * Shared API envelope types (docs/API_DESIGN.md §2).
 * Every success response is { data, meta? }; every error is { error, meta? }.
 */

export type ErrorCode =
  | 'bad_request'
  | 'unauthenticated'
  | 'forbidden'
  | 'tenant_forbidden'
  | 'not_found'
  | 'conflict'
  | 'payload_too_large'
  | 'validation_error'
  | 'rate_limited'
  | 'auth_not_configured'
  | 'storage_unavailable'
  | 'database_unavailable'
  | 'mailer_unavailable'
  | 'internal_error';

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  details?: Array<{ path: string; message: string }>;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface ApiMeta {
  requestId?: string;
  pagination?: PaginationMeta;
}

export interface ApiSuccess<T> {
  data: T;
  meta?: ApiMeta;
}

export interface ApiFailure {
  error: ApiErrorBody;
  meta?: ApiMeta;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export function isApiFailure<T>(res: ApiResponse<T>): res is ApiFailure {
  return 'error' in res;
}
