import React, { useId } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSectionPreference, type SectionPreferenceId } from '../../hooks/useSectionPreference';
import { cn } from '../../lib/utils';

export function DashboardSummarySection({ userId, section, title, description, summary, icon, tone = 'neutral',
  defaultOpen, to, linkLabel, tourId, children }: {
  userId?: string;
  section: SectionPreferenceId;
  title: string;
  description: string;
  summary?: React.ReactNode;
  icon: React.ReactNode;
  tone?: 'neutral' | 'primary' | 'warning' | 'danger' | 'positive';
  defaultOpen: boolean;
  to: string;
  linkLabel: string;
  tourId?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useSectionPreference(userId, section, defaultOpen);
  const id = useId();
  return (
    <section aria-label={title} data-tour-id={tourId} className={cn('aura-summary-surface rounded-2xl', 'aura-card-tone-' + tone)}>
      <h3>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
          className="flex min-h-12 w-full items-center gap-2 rounded-xl px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
          <span className="aura-summary-accent shrink-0" aria-hidden="true">{icon}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-on-surface">{title}</span>
            <span className="block break-words text-xs font-medium text-on-surface-variant">{description}</span>
          </span>
          {summary && <span className="aura-summary-accent max-w-[42%] break-all text-right text-sm font-bold tabular-nums">{summary}</span>}
          <ChevronDown aria-hidden="true" className={cn('h-4 w-4 shrink-0 text-on-surface-variant', open && 'rotate-180')} />
        </button>
      </h3>
      <div id={id} hidden={!open}>
        {open && <div className="px-3 pb-2">
          <div className="space-y-1 border-t border-outline-variant/30 pt-1">{children}</div>
          <Link to={to} className="flex min-h-12 items-center justify-end gap-1 text-xs font-semibold text-primary">
            {linkLabel}<ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>}
      </div>
    </section>
  );
}
