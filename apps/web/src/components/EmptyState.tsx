import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
  className?: string;
}

/**
 * Deliberate empty / unavailable state (Phase 3 data-integrity rule):
 * distinguishes "nothing here yet" and "not yet available" from real
 * zero-valued operational data. Never used to dress up fake content.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  children,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-start gap-3 rounded-lg border border-dashed border-border bg-surface px-5 py-8',
        className,
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-md bg-surface-hover text-text-secondary">
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0">
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="mt-1 max-w-xl text-sm text-text-secondary">{description}</p>
      </div>
      {children}
    </div>
  );
}
