import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Building2,
  ClipboardList,
  Hammer,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { selectClassName } from '@/components/ui/input';
import { useSession } from '@/lib/session';
import { useTheme } from '@/lib/useTheme';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { label: 'Status', icon: LayoutDashboard, to: '/', phase: null },
  { label: 'Organization', icon: Building2, to: '/organization', phase: null },
  { label: 'Maintenance requests', icon: ClipboardList, to: null, phase: 'Phase 4' },
  { label: 'Work orders', icon: Hammer, to: null, phase: 'Phase 5' },
  { label: 'Assets', icon: Package, to: null, phase: 'Phase 6' },
] as const;

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Primary" className="flex flex-col gap-1">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const content = (
          <>
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.phase ? (
              <span className="rounded-sm bg-surface-hover px-1.5 py-0.5 text-[0.625rem] font-medium text-text-secondary">
                {item.phase}
              </span>
            ) : null}
          </>
        );
        const base = 'flex min-h-10 items-center gap-2.5 rounded-md px-3 text-sm';
        if (!item.to) {
          return (
            <span
              key={item.label}
              className={cn(base, 'cursor-not-allowed text-text-secondary opacity-60')}
              aria-disabled="true"
              title={`Available in ${item.phase}`}
            >
              {content}
            </span>
          );
        }
        return (
          <NavLink
            key={item.label}
            to={item.to}
            end={item.to === '/'}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                base,
                isActive
                  ? 'bg-primary/10 font-medium text-primary'
                  : 'text-text-secondary hover:bg-surface-hover hover:text-foreground',
              )
            }
          >
            {content}
          </NavLink>
        );
      })}
    </nav>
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

function UserArea() {
  const { status, user, signOut } = useSession();
  const navigate = useNavigate();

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

  return (
    <div className="flex min-w-0 items-center gap-1">
      <span
        className="hidden max-w-48 truncate text-sm text-text-secondary lg:block"
        title={user.email}
      >
        {user.name || user.email}
      </span>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          void signOut()
            .catch(() => undefined)
            .finally(() => navigate('/login', { replace: true }));
        }}
      >
        <LogOut aria-hidden />
        <span className="hidden sm:inline">Sign out</span>
        <span className="sr-only sm:hidden">Sign out</span>
      </Button>
    </div>
  );
}

/**
 * Application frame. Desktop: left rail. Mobile: header + drawer panel.
 * Future modules render as disabled roadmap items — nothing is clickable
 * until its phase ships.
 */
export function AppShell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { resolved, cycle, preference } = useTheme();
  const { currentOrg } = useSession();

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
          <Link to="/" className="flex min-w-0 items-center gap-2.5" aria-label="FixFlow home">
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
          <div className="border-t border-border px-4 py-3 md:hidden">
            <NavList
              onNavigate={() => {
                setMenuOpen(false);
              }}
            />
          </div>
        ) : null}
      </header>

      <div className="mx-auto flex w-full max-w-7xl">
        <aside className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-60 shrink-0 border-r border-border p-4 md:block">
          <NavList />
          <p className="mt-6 px-3 text-xs leading-relaxed text-text-muted">
            {currentOrg
              ? `Signed in to ${currentOrg.name} (${currentOrg.role.replace(/_/g, ' ')}).`
              : 'Authenticated modules arrive from Phase 2 onward.'}
          </p>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
