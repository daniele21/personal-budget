import React, { useEffect, useRef, useState } from 'react';
import { Camera, Pencil, X } from 'lucide-react';
import { motion } from 'motion/react';
import { APP_CONFIG } from '../../constants';
import type { TransactionReportingClass } from '../../types';
import { AccordionSection, Button, Card, SegmentedControl } from '../ui';
import { CategoryPicker } from '../CategoryPicker';
import { NumericKeypadModal } from '../NumericKeypadModal';
import { ReportingTreatmentToggle } from '../ExtraFlagToggle';
import { ReportingTreatmentInfo } from '../ReportingTreatmentInfo';
import { useToast } from '../Toast';
import { getLocalDateInputValue } from '../../utils/dates';

export interface TransactionEditorErrors {
  amount?: string;
  title?: string;
  category?: string;
  date?: string;
  paymentMethod?: string;
}

interface TransactionEditorProps {
  amount: string;
  setAmount: (value: string) => void;
  type: 'expense' | 'income';
  setType: (value: 'expense' | 'income') => void;
  category: string;
  setCategory: (value: string) => void;
  title: string;
  setTitle: (value: string) => void;
  description: string;
  setDescription: (value: string) => void;
  reportingClass?: TransactionReportingClass;
  setReportingClass: (value: TransactionReportingClass | undefined) => void;
  date: string;
  setDate: (value: string) => void;
  paymentMethod: string;
  setPaymentMethod: (value: string) => void;
  attachmentUrl?: string;
  setAttachmentUrl: (value: string | undefined) => void;
  categories: string[];
  onAddCategory?: (name: string) => void;
  onSubmit: () => void | Promise<void>;
  submitLabel: string;
  errors?: TransactionEditorErrors;
  clearError?: (field: keyof TransactionEditorErrors) => void;
  initialMoreOptionsOpen?: boolean;
  allowNotesAndReceipt?: boolean;
  typeLocked?: boolean;
  busy?: boolean;
  submitDisabled?: boolean;
  saveError?: string | null;
  recentCategories?: string[];
  titleSuggestions?: string[];
  context?: React.ReactNode;
  recurringNotice?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  stickyBottomClassName?: string;
  hideReportingTreatment?: boolean;
  categorySelectionRequired?: boolean;
  categoryHint?: string;
}

export function TransactionEditor({
  amount,
  setAmount,
  type,
  setType,
  category,
  setCategory,
  title,
  setTitle,
  description,
  setDescription,
  reportingClass,
  setReportingClass,
  date,
  setDate,
  paymentMethod,
  setPaymentMethod,
  attachmentUrl,
  setAttachmentUrl,
  categories,
  onAddCategory,
  onSubmit,
  submitLabel,
  errors = {},
  clearError,
  initialMoreOptionsOpen = false,
  allowNotesAndReceipt = true,
  typeLocked = false,
  busy = false,
  submitDisabled = false,
  saveError,
  recentCategories = [],
  titleSuggestions = [],
  context,
  recurringNotice,
  secondaryAction,
  stickyBottomClassName = 'bottom-0',
  hideReportingTreatment = false,
  categorySelectionRequired = false,
  categoryHint,
}: TransactionEditorProps) {
  const { toast } = useToast();
  const [isKeypadOpen, setIsKeypadOpen] = useState(false);
  const [isMoreOptionsOpen, setIsMoreOptionsOpen] = useState(
    initialMoreOptionsOpen,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [titleFocused, setTitleFocused] = useState(false);
  const [viewport, setViewport] = useState({ height: typeof window === 'undefined' ? 800 : window.innerHeight, inset: 0 });

  useEffect(() => {
    const visual = window.visualViewport;
    const update = () => {
      const height = visual?.height ?? window.innerHeight;
      const inset = Math.max(0, window.innerHeight - height - (visual?.offsetTop ?? 0));
      setViewport({ height, inset });
    };
    update();
    window.addEventListener('resize', update);
    visual?.addEventListener('resize', update);
    visual?.addEventListener('scroll', update);
    return () => {
      window.removeEventListener('resize', update);
      visual?.removeEventListener('resize', update);
      visual?.removeEventListener('scroll', update);
    };
  }, []);
  const compact = titleFocused && viewport.height < 600;
  const today = date === getLocalDateInputValue();
  const optionsSummary = [
    paymentMethod,
    ...(allowNotesAndReceipt && description.trim() ? ['Notes'] : []),
    ...(allowNotesAndReceipt && attachmentUrl ? ['Receipt'] : []),
  ].join(' · ');

  useEffect(() => {
    if (initialMoreOptionsOpen) setIsMoreOptionsOpen(true);
  }, [initialMoreOptionsOpen]);

  useEffect(() => {
    if (errors.title) titleInputRef.current?.focus();
  }, [errors.title]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast('File is too large. Please select an image under 2MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => setAttachmentUrl(reader.result as string);
    reader.readAsDataURL(file);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 4 }}
      className="mx-auto max-w-md pb-4"
      style={{ paddingBottom: viewport.inset ? viewport.inset + 16 : undefined }}
    >
      <form
        noValidate
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !submitDisabled) void onSubmit();
        }}
        className="space-y-3"
        data-entry-density={compact ? 'focused' : 'normal'}
      >
        {context}

        <Card
          as="section"
          aria-label={`${type === 'expense' ? 'Expense' : 'Income'} amount entry`}
          data-tour-id="add-entry"
          data-transaction-type={type}
          className="space-y-1 p-3 shadow-none"
        >
          <SegmentedControl
            value={type}
            onChange={setType}
            disabled={typeLocked || busy}
            ariaLabel={typeLocked
              ? 'Transaction type, detected payments are expenses'
              : 'Transaction type'}
            tone={type === 'income' ? 'positive' : 'primary'}
            className="w-full border-0 bg-surface-container-low"
            optionClassName="min-h-12"
            options={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
            ]}
          />
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <div className="min-w-[7rem] flex-1">
              <p className="px-1 text-xs font-medium text-on-surface-variant">Amount</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => setIsKeypadOpen(true)}
                className="flex min-h-12 max-w-full items-baseline gap-1 rounded-xl px-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                aria-label={`Edit amount, currently ${APP_CONFIG.currency}${amount}`}
                aria-invalid={Boolean(errors.amount)}
              >
                <span className={`shrink-0 font-headline text-lg font-bold ${type === 'income' ? 'text-secondary' : 'text-primary'}`}>{APP_CONFIG.currency}</span>
                <span className={`min-w-0 break-all font-headline font-extrabold tabular-nums ${compact ? 'text-2xl' : 'text-3xl'} ${type === 'income' ? 'text-secondary' : 'text-primary'}`}>{amount}</span>
                <Pencil aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-on-surface-variant" />
              </button>
              {errors.amount && <p role="alert" className="text-xs font-medium text-tertiary">{errors.amount}</p>}
            </div>
            <div className="ml-auto flex max-w-full flex-col items-end">
              <div className="relative rounded-xl px-2 focus-within:ring-2 focus-within:ring-primary/30">
                <label htmlFor="transaction-date" className="pointer-events-none absolute right-3 top-1 text-right text-micro font-medium text-on-surface-variant">{today ? <><span aria-hidden="true">Today</span><span className="sr-only">Date</span></> : 'Date'}</label>
                <input
                  disabled={busy}
                  id="transaction-date"
                  aria-label="Date"
                  required
                  type="date"
                  aria-invalid={Boolean(errors.date)}
                  className="min-h-12 min-w-0 max-w-[9rem] cursor-pointer border-0 bg-transparent px-0 pb-1 pt-4 text-right text-xs font-bold text-primary focus:ring-0"
                  onClick={(event) => {
                    try { event.currentTarget.showPicker?.(); } catch { /* Keep native date input fallback. */ }
                  }}
                  value={date}
                  onChange={(event) => {
                    setDate(event.target.value);
                    clearError?.('date');
                  }}
                />
              </div>
              {errors.date && <p role="alert" className="max-w-36 text-xs font-medium text-tertiary">{errors.date}</p>}
              {!hideReportingTreatment && (
                <div data-tour-id="reporting-treatment" className="flex items-center justify-end">
                  <ReportingTreatmentToggle value={reportingClass} type={type} onChange={setReportingClass} compact disabled={busy} />
                  <ReportingTreatmentInfo compact />
                </div>
              )}
            </div>
          </div>

          <NumericKeypadModal
            isOpen={isKeypadOpen}
            onClose={() => setIsKeypadOpen(false)}
            onConfirm={(value) => {
              setAmount(value);
              clearError?.('amount');
            }}
            initialValue={amount}
          />
        </Card>

        {recurringNotice}

        <div className="space-y-3">
          <div data-tour-id="add-details" className="space-y-2">
            <div className="space-y-1">
              <label htmlFor="transaction-title" className="block text-xs font-semibold text-on-surface-variant">
                Transaction title <span aria-hidden="true" className="text-primary">*</span>
              </label>
              <input
                ref={titleInputRef}
                disabled={busy}
                id="transaction-title"
                aria-label="Transaction title"
                required
                enterKeyHint="done"
                aria-invalid={Boolean(errors.title)}
                aria-describedby={errors.title ? 'transaction-title-error' : undefined}
                onFocus={() => setTitleFocused(true)}
                onBlur={() => setTitleFocused(false)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
                className={`min-h-12 w-full rounded-xl border bg-surface-container-lowest px-3 text-base font-semibold text-on-surface outline-none placeholder:font-normal placeholder:text-on-surface-variant focus:ring-2 ${errors.title ? 'border-tertiary focus:ring-tertiary/20' : 'border-outline-variant/40 focus:border-primary focus:ring-primary/20'}`}
                placeholder="e.g. Weekly groceries"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  clearError?.('title');
                }}
              />
              {errors.title && (
                <p id="transaction-title-error" role="alert" className="text-xs font-medium text-tertiary">{errors.title}</p>
              )}
            </div>
            {titleSuggestions.length > 0 && (
              <div role="group" aria-label="Recent titles" className="flex flex-wrap gap-1.5 px-1">
                <p className="w-full text-xs font-medium text-on-surface-variant">Suggested titles</p>
                {titleSuggestions.map((suggestion) => (
                  <button key={suggestion} type="button" disabled={busy}
                    onClick={() => { setTitle(suggestion); clearError?.('title'); }}
                    className="min-h-12 max-w-full rounded-xl border border-outline-variant/25 bg-surface-container-lowest px-3 text-xs font-medium text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30">
                    <span className="block truncate">{suggestion}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="overflow-hidden rounded-xl border border-outline-variant/25 bg-surface-container-lowest">
              <CategoryPicker
                disabled={busy}
                categories={categories}
                value={category}
                density="compact"
                onChange={(value) => {
                  setCategory(value);
                  clearError?.('category');
                }}
                onAddCategory={onAddCategory}
                requiredSelection={categorySelectionRequired}
              />
            </div>
            {!compact && recentCategories.length > 0 && (
              <div role="group" aria-label="Recent categories" className="flex flex-wrap gap-1.5 px-1">
                <p className="w-full text-xs font-medium text-on-surface-variant">Recent categories</p>
                {recentCategories.map((suggestion) => (
                  <button key={suggestion} type="button" disabled={busy} aria-pressed={category === suggestion}
                    onClick={() => { setCategory(suggestion); clearError?.('category'); }}
                    className={`min-h-12 max-w-full rounded-xl border px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${category === suggestion ? 'border-primary/30 bg-primary/10 text-primary' : 'border-outline-variant/25 bg-surface-container-lowest text-on-surface'}`}>
                    <span className="block truncate">{suggestion}</span>
                  </button>
                ))}
              </div>
            )}
            {errors.category && (
              <p role="alert" className="px-1 text-xs font-medium text-tertiary">
                {errors.category}
              </p>
            )}
            {!errors.category && categorySelectionRequired && categoryHint && (
              <p className="px-1 text-xs font-bold text-on-surface-variant">
                {categoryHint}
              </p>
            )}
          </div>

          <div data-tour-id="add-more-options">
            <AccordionSection
              title="More options"
              description={optionsSummary}
              open={isMoreOptionsOpen}
              onOpenChange={setIsMoreOptionsOpen}
              statusColor="primary"
              className={`rounded-xl border-outline-variant/20 shadow-none transition-colors ${
                isMoreOptionsOpen ? 'bg-primary/5' : 'bg-surface-container-lowest'
              }`}
            >
              <div className="space-y-4">
                <div className="flex flex-col gap-1 rounded-xl bg-surface-container-low p-3">
                  <label htmlFor="transaction-payment-method" className="text-micro font-bold text-on-surface-variant">Payment method</label>
                  <select
                    id="transaction-payment-method"
                    aria-invalid={Boolean(errors.paymentMethod)}
                    className="w-full appearance-none border-0 bg-transparent p-0 font-headline text-xs font-bold text-primary focus:ring-0"
                    value={paymentMethod}
                    onChange={(event) => {
                      setPaymentMethod(event.target.value);
                      clearError?.('paymentMethod');
                    }}
                  >
                    <option value="Credit Card">Credit Card</option>
                    <option value="Debit Card">Debit Card</option>
                    <option value="Cash">Cash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>
                {errors.paymentMethod && (
                  <p role="alert" className="text-xs font-medium text-tertiary">
                    {errors.paymentMethod}
                  </p>
                )}

                {allowNotesAndReceipt && (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor="transaction-notes" className="text-micro font-bold text-on-surface-variant">Notes</label>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-bold text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                      >
                        <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{attachmentUrl ? 'Change receipt' : 'Add receipt'}</span>
                      </button>
                      <input
                        type="file"
                        ref={fileInputRef}
                        className="hidden"
                        accept="image/*"
                        onChange={handleFileChange}
                      />
                    </div>

                    <textarea
                      id="transaction-notes"
                      className="min-h-20 w-full resize-none rounded-xl border-0 bg-surface-container-low p-3 text-sm text-on-surface placeholder:text-on-surface-variant/55 focus:ring-2 focus:ring-primary/25"
                      placeholder="Optional details"
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                    />

                    {attachmentUrl && (
                      <div className="flex items-center gap-3 rounded-xl bg-surface-container-low p-2">
                        <img src={attachmentUrl} alt="Attached receipt preview" className="h-10 w-10 rounded-lg object-cover" />
                        <span className="min-w-0 flex-1 truncate text-xs font-bold text-on-surface">Receipt attached</span>
                        <button
                          type="button"
                          onClick={() => setAttachmentUrl(undefined)}
                          aria-label="Remove attached receipt"
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-on-surface-variant transition-colors hover:bg-tertiary-container hover:text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tertiary/30"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </AccordionSection>
          </div>
        </div>

        {secondaryAction}

        <div className={`sticky ${stickyBottomClassName} z-20 -mx-1 rounded-xl bg-surface/95 p-1 safe-area-bottom`} style={viewport.inset ? { bottom: viewport.inset } : undefined}>
          {saveError && <p role="alert" className="px-2 py-2 text-sm text-tertiary">{saveError}</p>}
          <Button type="submit" fullWidth disabled={busy || submitDisabled} className="min-h-12 rounded-2xl text-sm">
            {busy ? 'Saving securely…' : submitLabel}
          </Button>
        </div>
      </form>
    </motion.div>
  );
}
