import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  switchOrganizationRequestSchema,
  switchOrganizationResponseSchema,
  tenantOrganizationResponseSchema,
  PLATFORM_ADMIN_PERMISSIONS,
  type CurrentUserResponse,
  type TenantOrganizationResponse,
} from '@fixflow/shared';
import { fetchData, mutateData, probeMe } from './api';
import { signOut as authSignOut } from './auth';

/**
 * Session + tenant selection context.
 *
 * Identity comes from the HttpOnly session cookie via GET /me (ADR-0014) —
 * never from web storage. The only persisted value is the selected
 * organization id (a non-secret preference) under `fixflow:org-id`; the
 * server re-validates membership on every tenant request and on switch.
 */

const ORG_STORAGE_KEY = 'fixflow:org-id';

export type SessionStatus = 'loading' | 'authed' | 'anon' | 'error';

export interface SessionContextValue {
  status: SessionStatus;
  user: CurrentUserResponse['user'] | null;
  organizations: CurrentUserResponse['organizations'];
  currentOrg: CurrentUserResponse['organizations'][number] | null;
  currentOrgId: string | null;
  tenant: TenantOrganizationResponse | null;
  /** True while the selected organization's tenant context is resolving. */
  isTenantLoading: boolean;
  permissions: readonly string[];
  isSuperAdmin: boolean;
  hasPermission: (permission: string) => boolean;
  switchOrganization: (organizationId: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

function readStoredOrgId(): string | null {
  try {
    return window.localStorage.getItem(ORG_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeOrgId(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(ORG_STORAGE_KEY, id);
    else window.localStorage.removeItem(ORG_STORAGE_KEY);
  } catch {
    // Storage may be unavailable (private mode); selection just won't persist.
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [storedOrgId, setStoredOrgId] = useState<string | null>(readStoredOrgId);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: probeMe,
    staleTime: 30_000,
  });

  const me = meQuery.data ?? null;
  const organizations = useMemo(() => me?.organizations ?? [], [me]);

  const currentOrg = useMemo(() => {
    const active = organizations.filter((org) => org.status === 'active');
    return active.find((org) => org.id === storedOrgId) ?? active[0] ?? organizations[0] ?? null;
  }, [organizations, storedOrgId]);

  const currentOrgId = currentOrg?.id ?? null;

  const tenantQuery = useQuery({
    queryKey: ['tenant', currentOrgId],
    queryFn: () =>
      fetchData('/api/v1/organization', tenantOrganizationResponseSchema, {
        organizationId: currentOrgId ?? undefined,
      }),
    enabled: Boolean(currentOrgId) && meQuery.data !== null && meQuery.data !== undefined,
    staleTime: 30_000,
  });

  const refreshSession = useCallback(async () => {
    await queryClient.invalidateQueries();
  }, [queryClient]);

  const switchOrganization = useCallback(
    async (organizationId: string) => {
      await mutateData('/api/v1/organizations/switch', switchOrganizationResponseSchema, {
        method: 'POST',
        body: switchOrganizationRequestSchema.parse({ organizationId }),
      });
      setStoredOrgId(organizationId);
      storeOrgId(organizationId);
      await queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const signOut = useCallback(async () => {
    try {
      await authSignOut();
    } finally {
      setStoredOrgId(null);
      storeOrgId(null);
      // Settle /me to anonymous directly instead of removing + invalidating
      // everything: removeQueries() on the active observer can leave the
      // awaited invalidation pending forever, stranding the UI signed-in
      // after a successful server sign-out (found in Phase 2.1 browser E2E).
      queryClient.setQueryData(['me'], null);
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
    }
  }, [queryClient]);

  // A super admin holds platform oversight permissions even without an
  // organization membership (and in addition to any tenant grants), so
  // platform sections stay reachable while tenant pages remain gated.
  const permissions = useMemo<readonly string[]>(() => {
    const effective = new Set<string>(tenantQuery.data?.permissions ?? []);
    if (me?.user.platformRole === 'super_admin') {
      for (const permission of PLATFORM_ADMIN_PERMISSIONS) effective.add(permission);
    }
    return [...effective];
  }, [me?.user.platformRole, tenantQuery.data?.permissions]);

  const value = useMemo<SessionContextValue>(() => {
    const tenant = tenantQuery.data ?? null;
    const status: SessionStatus = meQuery.isPending
      ? 'loading'
      : meQuery.isError
        ? 'error'
        : me
          ? 'authed'
          : 'anon';
    return {
      status,
      user: me?.user ?? null,
      organizations,
      currentOrg,
      currentOrgId,
      tenant,
      // Pending only counts when a tenant query is actually expected;
      // zero-organization users never have one in flight.
      isTenantLoading: Boolean(currentOrgId) && tenantQuery.isPending,
      permissions,
      isSuperAdmin: me?.user.platformRole === 'super_admin',
      hasPermission: (permission: string) => permissions.includes(permission),
      switchOrganization,
      signOut,
      refreshSession,
    };
  }, [
    meQuery.isPending,
    meQuery.isError,
    me,
    organizations,
    currentOrg,
    currentOrgId,
    permissions,
    tenantQuery.data,
    tenantQuery.isPending,
    switchOrganization,
    signOut,
    refreshSession,
  ]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
