import { useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { useAppData } from '../../state/AppDataProvider';
import { filterByAnalyticsLens, type AnalyticsLens } from '../../domain/finance';
import { exportBounds, MAX_EXPORT_ROWS, presetExportRange, selectExportTransactions, type ExportFormat, type ExportPreset } from '../../domain/financialExport';
import { exportFinancialReport } from '../../services/financialExport';
import { BottomSheet, Input } from '../ui';

const presets: { value: Exclude<ExportPreset, 'custom'>; label: string }[] = [
  { value: 'month', label: 'This month' }, { value: 'last', label: 'Last month' },
  { value: '3m', label: '3 months' }, { value: '6m', label: '6 months' },
  { value: '12m', label: '12 months' }, { value: 'year', label: 'This year' },
  { value: 'all', label: 'All time' },
];
const lensLabels: Record<AnalyticsLens, string> = { actual: 'All spending', normalized: 'Without extras', extras: 'Extras only' };
const fieldClass = 'min-h-11 rounded-xl border border-outline-variant/30 px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30';

export function FinancialExportSheet({ onClose, initialLens }: { onClose: () => void; initialLens: AnalyticsLens }) {
  const { state } = useAppData();
  const [range, setRange] = useState(() => presetExportRange('year', state.transactions));
  const [preset, setPreset] = useState<ExportPreset>('year');
  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const [lens, setLens] = useState(initialLens);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const valid = Boolean(exportBounds(range));
  const raw = useMemo(() => selectExportTransactions(state.transactions, range), [state.transactions, range]);
  const analysisCount = useMemo(() => filterByAnalyticsLens(raw, lens).length, [raw, lens]);
  const canExport = valid && raw.length > 0 && raw.length <= MAX_EXPORT_ROWS && !busy;
  const close = () => { if (!active.current) onClose(); };
  const run = async () => {
    if (!canExport || active.current) return;
    active.current = true;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await exportFinancialReport(state, range, lens, format);
      setMessage(result === 'saved' ? 'File saved. You can open or share it from Files.' : result === 'cancelled' ? 'Export cancelled. No file was written by Aura.' : 'Download requested. Check your browser downloads.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not export the report.');
    } finally { active.current = false; setBusy(false); }
  };
  return <BottomSheet isOpen title="Export report" subtitle="Create a detailed financial file on your device." onClose={close}
    contentClassName="pb-28" footer={<button type="button" disabled={!canExport} onClick={() => void run()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-bold text-on-primary disabled:opacity-50"><Download className="h-4 w-4" aria-hidden="true" />{busy ? 'Preparing or saving…' : format === 'xlsx' ? 'Export Excel' : 'Export CSV'}</button>}>
    <div className="space-y-4">
      <fieldset disabled={busy} className="space-y-2">
        <legend className="text-sm font-bold text-on-surface">Date range</legend>
        <div className="grid grid-cols-3 gap-1.5">
          {presets.map(p => <button type="button" key={p.value} aria-pressed={preset === p.value} onClick={() => { setPreset(p.value); setRange(presetExportRange(p.value, state.transactions)); setMessage(''); }} className={fieldClass + (preset === p.value ? ' bg-primary/10 text-primary border-primary/50' : ' text-on-surface-variant')}>{p.label}</button>)}
          <button type="button" aria-pressed={preset === 'custom'} onClick={() => { setPreset('custom'); setMessage(''); setError(''); }} className={fieldClass + (preset === 'custom' ? ' bg-primary/10 text-primary border-primary/50' : ' text-on-surface-variant')}>Custom</button>
        </div>
        {preset === 'custom' ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input type="date" label="Start date" value={range.start} onChange={e => { setRange({ ...range, start: e.target.value }); setMessage(''); setError(''); }} />
          <Input type="date" label="End date" value={range.end} onChange={e => { setRange({ ...range, end: e.target.value }); setMessage(''); setError(''); }} />
        </div> : <p className="text-xs text-on-surface-variant">{range.start} — {range.end}</p>}
        {!valid && <p role="alert" className="text-xs text-tertiary">Choose valid dates in order (maximum 100 years).</p>}
      </fieldset>
      <fieldset disabled={busy} className="space-y-2">
        <legend className="text-sm font-bold text-on-surface">File format</legend>
        {([{ value: 'xlsx', label: 'Excel workbook', detail: '9 sheets · RAW and financial analysis', Icon: FileSpreadsheet }, { value: 'csv', label: 'CSV data', detail: 'All RAW transactions · one table', Icon: FileText }] as const).map(f =>
          <label key={f.value} className={'flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-3 ' + (format === f.value ? 'border-primary/50 bg-primary/5' : 'border-outline-variant/30')}>
            <f.Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-on-surface">{f.label}</span><span className="block text-xs text-on-surface-variant">{f.detail}</span></span>
            <input type="radio" name="financial-export-format" checked={format === f.value} onChange={() => { setFormat(f.value); setMessage(''); }} />
          </label>)}
      </fieldset>
      {format === 'xlsx' && <div>
        <button type="button" disabled={busy} aria-expanded={advanced} className="min-h-11 text-sm font-bold text-primary" onClick={() => setAdvanced(!advanced)}>Advanced options · {lensLabels[lens]} {advanced ? '−' : '+'}</button>
        {advanced && <label className="block space-y-1 text-sm font-semibold text-on-surface">Analysis lens
          <select disabled={busy} value={lens} onChange={e => setLens(e.target.value as AnalyticsLens)} className={fieldClass + ' block w-full bg-surface-container-lowest'}>
            <option value="actual">All spending</option><option value="normalized">Without extras</option><option value="extras">Extras only</option>
          </select>
        </label>}
        <p className="text-xs text-on-surface-variant">RAW always includes every transaction in the selected dates, regardless of the analysis lens.</p>
      </div>}
      <div className="rounded-2xl bg-surface-container-low p-3">
        <p className="text-xs font-bold uppercase text-on-surface-variant">Export preview</p>
        <p className="text-lg font-extrabold text-on-surface">{raw.length.toLocaleString()} RAW transactions</p>
        {format === 'xlsx' && <p className="text-xs text-on-surface-variant">{analysisCount.toLocaleString()} in analysis · 9 sheets</p>}
        {valid && raw.length === 0 && <p className="text-xs text-on-surface-variant">No transactions in this period.</p>}
        {raw.length > MAX_EXPORT_ROWS && <p role="alert" className="text-xs text-tertiary">Select a smaller period (maximum {MAX_EXPORT_ROWS.toLocaleString()} transactions).</p>}
      </div>
      <p className="text-xs leading-relaxed text-on-surface-variant">Generated locally. Files are not encrypted; titles and notes may contain personal information. Receipt files and attachment URLs are excluded.</p>
      {message && <p role="status" className="text-sm font-semibold text-on-surface">{message}</p>}
      {error && <p role="alert" className="text-sm font-semibold text-tertiary">{error}</p>}
    </div>
  </BottomSheet>;
}
