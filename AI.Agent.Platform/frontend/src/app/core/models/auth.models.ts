export type UserRole = 'Customer' | 'Admin' | 'Staff';

export interface DevTokenRequest {
  userName: string;
  role: 'Customer' | 'Admin';
  tenantId: string;
}

export interface AuthUser {
  id: string;
  name: string;
  roles: string[];
  tenantId: string;
}

export interface TokenResponse {
  accessToken: string;
  expiresAt: string;
  user: AuthUser;
}

/** RFC 7807 problem details returned by the API on errors. */
export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  traceId?: string;
  errors?: Record<string, string[]>;
}
