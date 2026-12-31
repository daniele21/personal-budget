import React, { useState } from 'react';
import { Download, SlidersHorizontal } from 'lucide-react';
import { FinancialExportSheet } from '../components/reports/FinancialExportSheet';
import { ReportTabs, ReportView } from '../components/reports/ReportTabs';
import { AnalyticsLensControl, BottomSheet } from '../components/ui';
import { usePreferences } from '../state/PreferencesProvider';
import { ComparePage } from './ComparePage';
import { CategoryReportPage } from './CategoryReportPage';
import { InsightsPage } from './InsightsPage';
import { YearReviewPage } from './YearReviewPage';
import { useParams } from 'react-router-dom';

export function ReportsPage({ view }: { view: ReportView }) {
  const { reportsAnalyticsLens: analyticsLens, setReportsAnalyticsLens: setAnalyticsLens } = usePreferences();
  const [isViewOptionsOpen, setIsViewOptionsOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const { category } = useParams();
  const lensLabel = analyticsLens === 'actual'
    ? 'All spending'
    : analyticsLens === 'normalized'
      ? 'Without extras'
      : 'Extras only';

  return (
    <div className="space-y-4">
      <div data-tour-id="reports-navigation">
        <ReportTabs activeView={view} />
      </div>
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          data-tour-id="reports-options"
          aria-label={`View options, ${lensLabel}`}
          onClick={() => setIsViewOptionsOpen(true)}
          className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 rounded-2xl border border-outline-variant/20 bg-surface-container-lowest px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <span className="flex items-center gap-2 text-sm font-bold text-on-surface">
            <SlidersHorizontal className="h-4 w-4 text-primary" aria-hidden="true" />
            View options
          </span>
          <span className="text-xs font-semibold text-on-surface-variant">{lensLabel}</span>
        </button>
        <button type="button" aria-label="Export report" onClick={() => setIsExportOpen(true)} className="flex min-h-11 shrink-0 items-center gap-2 rounded-2xl border border-outline-variant/20 bg-surface-container-lowest px-3 text-sm font-bold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30">
          <Download className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Export</span>
        </button>
      </div>
      {isExportOpen && <FinancialExportSheet initialLens={analyticsLens} onClose={() => setIsExportOpen(false)} />}
      <div data-tour-id="reports-content">
        {view === 'overview' && <InsightsPage analyticsLens={analyticsLens} onAnalyticsLensChange={setAnalyticsLens} showLensControl={false} />}
        {view === 'categories' && category && (
          <CategoryReportPage analyticsLens={analyticsLens} onAnalyticsLensChange={setAnalyticsLens} />
        )}
        {view === 'categories' && !category && <ComparePage initialTab="spending" showViewSwitcher={false} analyticsLens={analyticsLens} onAnalyticsLensChange={setAnalyticsLens} showLensControl={false} />}
        {view === 'compare' && <ComparePage initialTab="compare" showViewSwitcher={false} analyticsLens={analyticsLens} onAnalyticsLensChange={setAnalyticsLens} showLensControl={false} />}
        {view === 'year' && <YearReviewPage analyticsLens={analyticsLens} onAnalyticsLensChange={setAnalyticsLens} showLensControl={false} />}
      </div>
      <BottomSheet
        isOpen={isViewOptionsOpen}
        title="View options"
        subtitle="Choose which transactions are included in Reports."
        onClose={() => setIsViewOptionsOpen(false)}
      >
        <div className="space-y-3 pt-1">
          <p className="text-xs font-bold uppercase tracking-wide text-on-surface-variant">Spending view</p>
          <AnalyticsLensControl
            value={analyticsLens}
            onChange={setAnalyticsLens}
            mode="full"
            className="w-full items-stretch"
          />
        </div>
      </BottomSheet>
    </div>
  );
}
