import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Menu, Moon, ShieldCheck, Sun, Wrench, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { selectClassName } from '@/components/ui/input';
import { NAV_SECTIONS, isNavItemVisible, roleLabel } from '@/lib/navigation';
import { ROUTES } from '@/lib/routes';
import { useSession } from '@/lib/session';
import { useTheme } from '@/lib/useTheme';
import { cn } from '@/lib/utils';

/**
 * Role-aware workspace navigation (Phase 3). Items are filtered by the
 * server-resolved tenant permissions from the session context; hiding a
 * link is never the security boundary — target pages re-check
 * permissions and the API enforces them. While the tenant context is
 * still resolving, restricted items stay visible (they lead only to
 * gated placeholder pages) so navigation does not jump after load.
 */
function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const { hasPermission, isTenantLoading } = useSession();

  return (
    <nav aria-label="Primary" className="flex flex-col gap-5">
      {NAV_SECTIONS.map((section) => {
        const items = section.items.filter(
          (item) => isTenantLoading || isNavItemVisible(item, hasPermission),
        );
        if (items.length === 0) return null;
        return (
          <div key={section.heading}>
            <h2 className="px-3 text-[0.6875rem] font-semibold tracking-wide text-text-muted uppercase">
              {section.heading}
            </h2>
            <ul className="mt-1.5 flex flex-col gap-0.5">
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === ROUTES.overview}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        cn(
                          'flex min-h-10 items-center gap-2.5 rounded-md px-3 text-sm transition-colors',
                          isActive
                            ? 'bg-primary/10 font-medium text-primary'
                            : 'text-text-secondary hover:bg-surface-hover hover:text-foreground',
                        )
                      }
                    >
                      <Icon className="size-4 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.phase ? (
                        <span className="rounded-sm bg-surface-hover px-1.5 py-0.5 text-[0.625rem] font-medium text-text-secondary">
                          {item.phase}
                        </span>
                      ) : null}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** Workspace identity shown atop the sidebar / in the mobile drawer. */
function WorkspaceIdentity() {
  const { status, currentOrg, tenant, isSuperAdmin } = useSession();

  if (status !== 'authed') return null;

  return (
    <div className="mb-5 min-w-0 px-3">
      {currentOrg ? (
        <>
          <p className="truncate text-sm font-semibold">{currentOrg.name}</p>
          <p className="truncate text-xs text-text-secondary">
            {roleLabel(currentOrg.role)}
            {tenant?.superAdminView ? ' · Platform view' : ''}
          </p>
        </>
      ) : isSuperAdmin ? (
        <>
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <ShieldCheck className="size-4 text-primary" aria-hidden />
            Platform workspace
          </p>
          <p className="text-xs text-text-secondary">Super Admin — no organization selected</p>
        </>
      ) : (
        <p className="text-sm text-text-secondary">No organization yet</p>
      )}
    </div>
  );
}

function OrgSwitcher() {
  const { organizations, currentOrgId, switchOrganization, status } = useSession();
  const [switching, setSwitching] = useState(false);

  if (status !== 'authed' || organizations.length === 0) return null;

  return (
    <label className="flex min-w-0 items-center gap-2 text-sm">
      <span className="sr-only">Active organization</span>
      <select
        aria-label="Active organization"
        className={cn(selectClassName, 'h-9 w-auto max-w-44 sm:max-w-56')}
        value={currentOrgId ?? ''}
        disabled={switching || organizations.length < 2}
        onChange={(event) => {
          const next = event.target.value;
          if (!next || next === currentOrgId) return;
          setSwitching(true);
          void switchOrganization(next)
            .catch(() => undefined)
            .finally(() => {
              setSwitching(false);
            });
        }}
      >
        {organizations.map((org) => (
          <option key={org.id} value={org.id}>
            {org.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function initialsFor(name: string, email: string): string {
  const source = name.trim() || email;
  const parts = source.split(/\s+/).filter(Boolean);
  const letters = (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '');
  return (letters || source[0] || '?').toUpperCase();
}

/**
 * Account menu: identity summary + role/platform context + sign-out.
 * Keyboard accessible (Escape closes and returns focus; activating an
 * item closes the menu). Sign-out always navigates to /login, matching
 * the Phase 2.1 teardown fix.
 */
function UserArea() {
  const { status, user, currentOrg, isSuperAdmin, signOut } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (status === 'loading') return null;

  if (status !== 'authed' || !user) {
    return (
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="sm" asChild>
          <Link to="/login">Sign in</Link>
        </Button>
        <Button variant="primary" size="sm" asChild className="hidden sm:inline-flex">
          <Link to="/register">Create account</Link>
        </Button>
      </div>
    );
  }

  const displayName = user.name || user.email;

  return (
    <div ref={rootRef} className="relative">
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${displayName}`}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[0.65rem] font-semibold text-primary"
        >
          {initialsFor(user.name, user.email)}
        </span>
        <span className="hidden max-w-40 truncate md:inline">{displayName}</span>
        <ChevronDown aria-hidden className="hidden size-3.5 sm:inline" />
      </Button>

      {open ? (
        <div
          role="menu"
          aria-label="Account"
          className="absolute top-full right-0 z-50 mt-2 w-64 min-w-0 rounded-lg border border-border bg-surface p-2 shadow-md"
        >
          <div className="min-w-0 px-2 py-1.5">
            <p className="truncate text-sm font-medium">{displayName}</p>
            <p className="truncate text-xs text-text-secondary" title={user.email}>
              {user.email}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {currentOrg ? (
                <Badge tone="neutral">
                  {currentOrg.name} · {roleLabel(currentOrg.role)}
                </Badge>
              ) : null}
              {isSuperAdmin ? <Badge tone="info">Super Admin</Badge> : null}
            </div>
          </div>
          <button
            type="button"
            role="menuitem"
            className="flex min-h-10 w-full items-center gap-2.5 rounded-md px-2 text-sm text-text-secondary hover:bg-surface-hover hover:text-foreground"
            onClick={() => {
              setOpen(false);
              void signOut()
                .catch(() => undefined)
                .finally(() => navigate('/login', { replace: true }));
            }}
          >
            <LogOut aria-hidden className="size-4" />
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Application frame (Phase 3): persistent sidebar navigation on desktop,
 * header + drawer on mobile. The organization switcher and account menu
 * stay in the header at every breakpoint so context switching is always
 * reachable; the sidebar carries grouped, permission-filtered nav and
 * workspace identity.
 */
export function AppShell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { resolved, cycle, preference } = useTheme();

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-border bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-2 px-4 sm:gap-3 sm:px-6">
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen((open) => !open);
            }}
          >
            {menuOpen ? <X aria-hidden /> : <Menu aria-hidden />}
          </Button>
          <Link
            to={ROUTES.overview}
            className="flex min-w-0 items-center gap-2.5"
            aria-label="FixFlow home"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Wrench className="size-4" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[0.9375rem] leading-tight font-semibold">
                FixFlow
              </span>
              <span className="hidden text-xs leading-tight text-text-muted sm:block">
                Maintenance, managed intelligently.
              </span>
            </span>
          </Link>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <OrgSwitcher />
            <UserArea />
            <Button
              variant="ghost"
              size="icon"
              onClick={cycle}
              aria-label={`Theme: ${preference}. Activate to change theme.`}
              title={`Theme: ${preference} (click to change)`}
            >
              {resolved === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}
            </Button>
          </div>
        </div>
        {menuOpen ? (
          <div className="max-h-[calc(100dvh-3.5rem)] overflow-y-auto border-t border-border px-4 py-3 md:hidden">
            <WorkspaceIdentity />
            <NavList
              onNavigate={() => {
                setMenuOpen(false);
              }}
            />
          </div>
        ) : null}
      </header>

      <div className="mx-auto flex w-full max-w-7xl">
        <aside className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-60 shrink-0 overflow-y-auto border-r border-border p-4 md:block">
          <WorkspaceIdentity />
          <NavList />
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
