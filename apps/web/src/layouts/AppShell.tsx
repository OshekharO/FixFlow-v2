import { useState, type ReactNode } from 'react';
import {
  ClipboardList,
  Hammer,
  LayoutDashboard,
  Menu,
  Moon,
  Package,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/lib/useTheme';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { label: 'Status', icon: LayoutDashboard, active: true, phase: null },
  { label: 'Maintenance requests', icon: ClipboardList, active: false, phase: 'Phase 4' },
  { label: 'Work orders', icon: Hammer, active: false, phase: 'Phase 5' },
  { label: 'Assets', icon: Package, active: false, phase: 'Phase 6' },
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
        const classes = cn(
          'flex min-h-10 items-center gap-2.5 rounded-md px-3 text-sm',
          item.active
            ? 'bg-primary/10 font-medium text-primary'
            : 'text-text-secondary hover:bg-surface-hover hover:text-foreground',
        );
        return item.active ? (
          <a key={item.label} href="/" className={classes} aria-current="page" onClick={onNavigate}>
            {content}
          </a>
        ) : (
          <span
            key={item.label}
            className={cn(classes, 'cursor-not-allowed opacity-60')}
            aria-disabled="true"
            title={`Available in ${item.phase}`}
          >
            {content}
          </span>
        );
      })}
    </nav>
  );
}

/**
 * Application frame (Phase 1 shell; the full Phase 3 frame reuses it).
 * Desktop: left rail. Mobile: header + drawer panel. No business nav
 * targets exist yet, so later modules render as disabled roadmap items.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { resolved, cycle, preference } = useTheme();

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-border bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-3 px-4 sm:px-6">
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
          <a href="/" className="flex min-w-0 items-center gap-2.5" aria-label="FixFlow home">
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
          </a>
          <div className="ml-auto flex items-center gap-2">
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
            Phase 1 infrastructure shell. Authenticated modules arrive from Phase 2 onward.
          </p>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      </div>
    </div>
  );
}
