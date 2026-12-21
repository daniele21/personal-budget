import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { CalendarDays, Camera, ChevronDown, ChevronRight, History, Pencil, SlidersHorizontal, X } from 'lucide-react';
import { motion } from 'motion/react';
import { APP_CONFIG } from '../../constants';
import type { TransactionReportingClass } from '../../types';
import { Button, SegmentedControl } from '../ui';
import { CategoryPicker } from '../CategoryPicker';
import { NumericKeypadModal } from '../NumericKeypadModal';
import { ReportingTreatmentToggle } from '../ExtraFlagToggle';
import { ReportingTreatmentInfo } from '../ReportingTreatmentInfo';
import { useToast } from '../Toast';
import { useSectionPreference, type SectionPreferenceId } from '../../hooks/useSectionPreference';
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
  preferenceUserId?: string;
  preferenceSection?: SectionPreferenceId;
  allowNotesAndReceipt?: boolean;
  typeLocked?: boolean;
  presentation?: 'manual' | 'detected';
  busy?: boolean;
  submitDisabled?: boolean;
  saveError?: string | null;
  recentCategories?: string[];
  titleSuggestions?: string[];
  titleHint?: string;
  context?: React.ReactNode;
  recurringNotice?: React.ReactNode;
  secondaryAction?: React.ReactNode;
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
  preferenceUserId,
  preferenceSection = 'entry.more-options',
  allowNotesAndReceipt = true,
  typeLocked = false,
  presentation = 'manual',
  busy = false,
  submitDisabled = false,
  saveError,
  recentCategories = [],
  titleSuggestions = [],
  titleHint,
  context,
  recurringNotice,
  secondaryAction,
  hideReportingTreatment = false,
  categorySelectionRequired = false,
  categoryHint,
}: TransactionEditorProps) {
  const { toast } = useToast();
  const detected = presentation === 'detected';
  const [isKeypadOpen, setIsKeypadOpen] = useState(false);
  const [preferredMoreOptionsOpen, setIsMoreOptionsOpen] = useSectionPreference(
    preferenceUserId, preferenceSection, initialMoreOptionsOpen,
  );
  const isMoreOptionsOpen = Boolean(errors.paymentMethod) || preferredMoreOptionsOpen;
  const moreOptionsId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [titleFocused, setTitleFocused] = useState(false);
  const titleFieldRef = useRef<HTMLDivElement>(null);
  const suggestionListRef = useRef<HTMLDivElement>(null);
  const suggestionListId = useId();
  const [suggestionsRequested, setSuggestionsRequested] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const [composing, setComposing] = useState(false);
  const [caretAtEnd, setCaretAtEnd] = useState(true);
  const [suggestionPosition, setSuggestionPosition] = useState<{ side: 'above' | 'below'; height: number }>({ side: 'below', height: 156 });
  const autocomplete = titleHint !== undefined || titleSuggestions.length > 0;
  const matchingTitles = titleSuggestions.slice(0, 3);
  const suggestionsOpen = autocomplete && suggestionsRequested && !busy && !composing && matchingTitles.length > 0;
  const popupVisible = suggestionsOpen && suggestionPosition.height >= 48;
  const currentSuggestion = matchingTitles[activeSuggestion];
  const ghostTitle = (currentSuggestion ?? matchingTitles[0]) || '';
  const ghostSuffix = popupVisible && caretAtEnd && title.length > 0 && ghostTitle.toLocaleLowerCase().startsWith(title.toLocaleLowerCase())
    ? ghostTitle.slice(title.length) : '';

  const syncCaret = (input: HTMLInputElement) => {
    setCaretAtEnd(input.selectionStart === input.value.length &&
      input.selectionEnd === input.value.length && input.scrollLeft === 0);
  };
  const dismissSuggestions = () => {
    setSuggestionsRequested(false);
    setActiveSuggestion(-1);
  };
  const acceptTitle = (suggestion: string) => {
    setTitle(suggestion);
    clearError?.('title');
    dismissSuggestions();
  };
  const [viewport, setViewport] = useState({ height: typeof window === 'undefined' ? 800 : window.innerHeight, available: 0 });

  useEffect(() => {
    const visual = window.visualViewport;
    const update = () => {
      const height = visual?.height ?? window.innerHeight;
      const top = editorRef.current?.getBoundingClientRect().top ?? 0;
      const available = Math.max(0, Math.floor(height + (visual?.offsetTop ?? 0) - top));
      setViewport(previous => previous.height === height && previous.available === available
        ? previous : { height, available });
    };
    update();
    window.addEventListener('resize', update);
    visual?.addEventListener('resize', update);
    visual?.addEventListener('scroll', update);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (editorRef.current?.parentElement) observer?.observe(editorRef.current.parentElement);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      visual?.removeEventListener('resize', update);
      visual?.removeEventListener('scroll', update);
    };
  }, []);
  const compact = titleFocused && viewport.height < 600 && !errors.amount && !errors.date && !errors.paymentMethod;
  useEffect(() => {
    if (viewport.height >= 600 && document.activeElement !== titleInputRef.current) {
      setTitleFocused(false);
    }
  }, [viewport.height]);
  useEffect(() => {
    const body = bodyRef.current;
    const input = titleInputRef.current;
    if (compact && body && input && input === document.activeElement) {
      // Keep the focused title within the independent scroll area.
      const bounds = body.getBoundingClientRect();
      const field = input.getBoundingClientRect();
      if (field.top < bounds.top || field.bottom > bounds.bottom) {
        body.scrollTop += field.top - bounds.top - 12;
      }
    }
  }, [compact]);
  useLayoutEffect(() => {
    if (!suggestionsOpen) return;
    const field = titleFieldRef.current;
    const body = bodyRef.current;
    if (!field || !body) return;
    const update = () => {
      const anchor = field.getBoundingClientRect();
      const bounds = body.getBoundingClientRect();
      // The list lives inside the scroll surface, which ends before the footer.
      // A geometry-less test DOM has no layout; leave the logical options available.
      if (bounds.height === 0 && anchor.height === 0) return;
      const visual = window.visualViewport;
      const top = Math.max(bounds.top, visual?.offsetTop ?? 0);
      const bottom = Math.min(bounds.bottom, (visual?.offsetTop ?? 0) + (visual?.height ?? window.innerHeight));
      const above = Math.max(0, Math.floor(anchor.top - top - 4));
      const below = Math.max(0, Math.floor(bottom - anchor.bottom - 4));
      const desired = matchingTitles.length * 48 + 2;
      const side = below >= desired || below >= above ? 'below' : 'above';
      const height = anchor.bottom <= top || anchor.top >= bottom
        ? 0 : Math.min(desired, side === 'below' ? below : above);
      setSuggestionPosition(old => old.side === side && old.height === height ? old : { side, height });
    };
    update();
    body.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(field);
    observer?.observe(body);
    return () => {
      observer?.disconnect();
      body.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('scroll', update);
    };
  }, [suggestionsOpen, matchingTitles.length, compact, viewport.available]);

  useEffect(() => {
    if (!popupVisible || activeSuggestion < 0) return;
    const list = suggestionListRef.current;
    const option = list?.children[activeSuggestion] as HTMLElement | undefined;
    if (!list || !option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
    }
  }, [activeSuggestion, popupVisible]);

  const today = date === getLocalDateInputValue();
  const localDate = date ? new Date(date + 'T12:00:00') : null;
  const dateLabel = today ? 'Today' : localDate && Number.isFinite(localDate.getTime())
    ? new Intl.DateTimeFormat(undefined, {
      day: 'numeric', month: 'short',
      ...(localDate.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
    }).format(localDate) : 'Choose date';
  const typeLabel = type === 'expense' ? 'Expense' : 'Income';
  const treatmentLabel = reportingClass === 'extra' ? 'Extra' : reportingClass === 'reimbursement' ? 'Refund' : '';
  const optionsSummary = [
    paymentMethod,
    ...(allowNotesAndReceipt && description.trim() ? ['Notes'] : []),
    ...(allowNotesAndReceipt && attachmentUrl ? ['Receipt'] : []),
  ].join(' · ');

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
      ref={editorRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="mx-auto flex min-h-0 max-w-md flex-col"
      style={{ height: viewport.available || undefined }}
    >
      <form
        noValidate
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !submitDisabled) void onSubmit();
        }}
        className="flex min-h-0 flex-1 flex-col"
        data-entry-density={compact ? 'focused' : 'normal'}
        data-entry-presentation={presentation}
      >
        <div ref={bodyRef} data-entry-scroll className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-3 scroll-pb-3">
        {context}
        <section
          aria-label={`${typeLabel} amount entry`}
          data-tour-id="add-entry"
          data-transaction-type={type}
          className={detected ? "aura-detected-amount mb-3 rounded-xl px-3" : "aura-entry-hero mb-2 rounded-2xl px-3"}
        >
          {compact && (
            <div className="flex min-h-14 items-center justify-between gap-2 py-1">
              <div className="min-w-0">
                <p className="truncate text-[11px] font-medium text-on-surface-variant">
                  {typeLabel} · {dateLabel}{treatmentLabel && !hideReportingTreatment ? ` · ${treatmentLabel}` : ''}
                </p>
                <p className="break-all font-headline text-2xl font-extrabold leading-tight tabular-nums text-primary">
                  {APP_CONFIG.currency}{amount}
                </p>
              </div>
              <button type="button" className="min-h-12 shrink-0 rounded-lg px-2 text-sm font-semibold text-primary focus-visible:ring-2 focus-visible:ring-primary/40"
                onClick={() => { titleInputRef.current?.blur(); setTitleFocused(false); }}>
                Edit details <ChevronDown className="inline h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
          <div hidden={compact} className="pt-2">
            {!typeLocked && <SegmentedControl
              value={type}
              onChange={setType}
              disabled={busy}
              ariaLabel="Transaction type"
              tone={type === 'income' ? 'positive' : 'primary'}
              className="w-full border-0 bg-surface-container-high/65"
              optionClassName="min-h-12 text-sm font-semibold"
              options={[
                { value: 'expense', label: 'Expense' },
                { value: 'income', label: 'Income' },
              ]}
            />}
            <div className={`grid grid-cols-[minmax(0,1fr)_minmax(0,42%)] items-center gap-2 ${detected ? 'pb-2 pt-0' : 'py-2'} ${type === 'income' ? 'min-[440px]:grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
              <div className={`min-w-0 [container-type:inline-size] ${!hideReportingTreatment && type === 'expense' ? 'row-span-2' : !hideReportingTreatment ? 'min-[440px]:row-span-2' : ''}`}>
                <p className="text-xs font-medium text-on-surface-variant">{typeLocked ? typeLabel : 'Amount'}</p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setIsKeypadOpen(true)}
                  className={`flex min-h-12 max-w-full items-baseline gap-1 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${type === 'income' ? 'text-secondary' : 'text-primary'}`}
                  aria-label={`Edit amount, currently ${APP_CONFIG.currency}${amount}`}
                  aria-invalid={Boolean(errors.amount)}
                >
                  <span className="shrink-0 font-headline text-xl font-semibold">{APP_CONFIG.currency}</span>
                  <span data-entry-amount-digits className={`min-w-0 ${amount.length > 10 ? 'break-all' : 'whitespace-nowrap'} font-headline font-extrabold leading-none tracking-[-0.045em] tabular-nums ${amount.length > 10 ? 'text-lg' : amount.length > 7 ? 'text-[clamp(14px,12cqw,24px)]' : amount.length > 5 ? 'text-[clamp(16px,17cqw,32px)]' : 'text-[clamp(20px,23cqw,44px)]'}`}>{amount}</span>
                  <Pencil aria-hidden="true" className="h-3.5 w-3.5 shrink-0 self-center text-on-surface-variant" />
                </button>
              </div>
              <div className="flex min-w-0 justify-end">
                <div className="relative flex min-h-12 max-w-full items-center justify-end gap-1.5 rounded-lg px-1.5 focus-within:ring-2 focus-within:ring-primary/40">
                  <CalendarDays aria-hidden="true" className="h-4 w-4 shrink-0 text-on-surface-variant"/>
                  <span aria-hidden="true" className="min-w-0 truncate text-sm font-semibold text-on-surface">{dateLabel}</span>
                  <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-on-surface-variant"/>
                  <input
                    disabled={busy}
                    id="transaction-date"
                    aria-label="Date"
                    required
                    type="date"
                    aria-invalid={Boolean(errors.date)}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    onClick={(event) => {
                      try { event.currentTarget.showPicker?.(); } catch { /* Native input fallback. */ }
                    }}
                    value={date}
                    onChange={(event) => { setDate(event.target.value); clearError?.('date'); }}
                  />
                </div>
              </div>
              {!hideReportingTreatment && (
                <div data-tour-id="reporting-treatment" className={`flex min-w-0 items-center justify-end ${type === 'income' ? 'col-span-2 min-[440px]:col-span-1' : ''}`}>
                  <ReportingTreatmentToggle value={reportingClass} type={type} onChange={setReportingClass} compact disabled={busy} />
                  <ReportingTreatmentInfo compact />
                </div>
              )}
            </div>
          </div>
          {errors.amount && <p role="alert" className="pb-2 text-xs font-medium text-tertiary">{errors.amount}</p>}
          {errors.date && <p role="alert" className="pb-2 text-xs font-medium text-tertiary">{errors.date}</p>}
          <NumericKeypadModal
            isOpen={isKeypadOpen}
            onClose={() => setIsKeypadOpen(false)}
            onConfirm={(value) => {
              setAmount(value);
              clearError?.('amount');
            }}
            initialValue={amount}
          />
        </section>

        {recurringNotice}

        <div>
          <div data-tour-id="add-details" className={detected ? "mb-3 px-1" : "aura-summary-surface aura-card-tone-primary mb-2 rounded-2xl px-3 pb-1"}>
            <div className="border-b border-outline-variant/45 py-2 focus-within:border-primary/60">
              <label htmlFor="transaction-title" className="block text-xs font-semibold text-on-surface-variant">
                Transaction title <span aria-hidden="true" className="text-primary">*</span>
              </label>
              <div ref={titleFieldRef} className="relative">
                {ghostSuffix && (
                  <div aria-hidden="true" data-title-ghost className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre px-0 font-headline text-lg font-semibold leading-7 text-on-surface-variant/70">
                    <span className="invisible shrink-0 whitespace-pre">{title}</span><span className="shrink-0 whitespace-pre">{ghostSuffix}</span>
                  </div>
                )}
                <input
                  ref={titleInputRef}
                  disabled={busy}
                  id="transaction-title"
                  aria-label="Transaction title"
                  role={autocomplete ? 'combobox' : undefined}
                  aria-autocomplete={autocomplete ? 'list' : undefined}
                  aria-expanded={autocomplete ? popupVisible : undefined}
                  aria-controls={popupVisible ? suggestionListId : undefined}
                  aria-activedescendant={popupVisible && currentSuggestion ? `${suggestionListId}-${activeSuggestion}` : undefined}
                  required
                  autoComplete="off"
                  enterKeyHint="done"
                  aria-invalid={Boolean(errors.title)}
                  aria-describedby={errors.title ? 'transaction-title-error' : undefined}
                  onFocus={(event) => {
                    setTitleFocused(true);
                    setSuggestionsRequested(true);
                    syncCaret(event.currentTarget);
                  }}
                  onBlur={() => {
                    dismissSuggestions();
                    if (viewport.height >= 600) setTitleFocused(false);
                  }}
                  onSelect={(event) => syncCaret(event.currentTarget)}
                  onCompositionStart={() => setComposing(true)}
                  onCompositionEnd={(event) => { setComposing(false); syncCaret(event.currentTarget); }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || composing) return;
                    if (event.key === 'Escape' && suggestionsOpen) {
                      event.preventDefault();
                      event.stopPropagation();
                      dismissSuggestions();
                    } else if (popupVisible && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                      event.preventDefault();
                      const direction = event.key === 'ArrowDown' ? 1 : -1;
                      setActiveSuggestion(index => index < 0
                        ? (direction === 1 ? 0 : matchingTitles.length - 1)
                        : (index + direction + matchingTitles.length) % matchingTitles.length);
                    } else if (event.key === 'ArrowRight' && ghostSuffix &&
                        event.currentTarget.selectionStart === title.length && event.currentTarget.selectionEnd === title.length) {
                      event.preventDefault();
                      acceptTitle(ghostTitle);
                    } else if (event.key === 'Enter') {
                      event.preventDefault();
                      if (popupVisible && currentSuggestion) acceptTitle(currentSuggestion);
                      else {
                        dismissSuggestions();
                        event.currentTarget.blur();
                        setTitleFocused(false);
                      }
                    }
                  }}
                  className={`relative min-h-12 w-full rounded-lg border-0 bg-transparent px-0 font-headline ${detected ? 'text-base font-medium' : 'text-lg font-semibold'} leading-7 text-on-surface outline-none placeholder:font-normal placeholder:text-on-surface-variant focus-visible:ring-2 focus-visible:ring-primary/25`}
                  placeholder={titleHint || 'e.g. Weekly groceries'}
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    clearError?.('title');
                    setSuggestionsRequested(true);
                    setActiveSuggestion(-1);
                    syncCaret(event.currentTarget);
                  }}
                />
                {popupVisible && (
                  <div ref={suggestionListRef} id={suggestionListId} role="listbox" aria-label="Recent titles"
                    data-title-overlay data-placement={suggestionPosition.side}
                    className={`absolute inset-x-0 z-30 overflow-y-auto overscroll-contain rounded-xl border border-outline-variant/60 bg-surface-container-lowest shadow-lg ${suggestionPosition.side === 'above' ? 'bottom-full mb-1' : 'top-full mt-1'}`}
                    style={{ maxHeight: suggestionPosition.height }}
                  >
                    {matchingTitles.map((suggestion, index) => (
                      <button key={suggestion} id={`${suggestionListId}-${index}`} role="option" aria-selected={activeSuggestion === index}
                        type="button" tabIndex={-1}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => acceptTitle(suggestion)}
                        className={`flex min-h-12 w-full items-center gap-2 px-3 text-left text-sm font-medium text-on-surface ${activeSuggestion === index ? 'bg-primary/10' : 'hover:bg-primary/5'}`}>
                        <History className="h-4 w-4 shrink-0 text-on-surface-variant" aria-hidden="true"/>
                        <span className="min-w-0 flex-1 truncate">{suggestion}</span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-on-surface-variant" aria-hidden="true"/>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {errors.title && (
                <p id="transaction-title-error" role="alert" className="text-xs font-medium text-tertiary">{errors.title}</p>
              )}
            </div>
            <div className="pt-2">
              <CategoryPicker
                disabled={busy}
                categories={categories}
                value={category}
                density={detected ? "review" : "entry"}
                onChange={(value) => {
                  setCategory(value);
                  clearError?.('category');
                }}
                onAddCategory={onAddCategory}
                requiredSelection={categorySelectionRequired}
              />
            </div>
            {!compact && recentCategories.length > 0 && (
              <div role="group" aria-label="Recent categories" className="flex flex-wrap gap-x-2 pb-2">
                <p className="w-full text-xs font-medium text-on-surface-variant">Recent categories</p>
                {recentCategories.map((suggestion) => (
                  <button key={suggestion} type="button" disabled={busy} aria-pressed={category === suggestion}
                    onClick={() => { setCategory(suggestion); clearError?.('category'); }}
                    className="min-h-12 max-w-full rounded-lg text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30">
                    <span className={`block truncate rounded-full px-3 py-1.5 ${category === suggestion ? 'bg-primary/12 text-primary font-semibold' : 'bg-surface-container-high/65 text-on-surface-variant'}`}>{suggestion}</span>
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
              <p className="px-1 text-xs font-medium text-on-surface-variant">
                {categoryHint}
              </p>
            )}
          </div>

          <section data-tour-id="add-more-options" hidden={compact} className={detected ? "rounded-xl bg-surface-container-low px-3" : "aura-summary-surface aura-card-tone-neutral rounded-2xl px-3"}>
            <button type="button" aria-expanded={isMoreOptionsOpen} aria-controls={moreOptionsId}
              onClick={() => { if (!errors.paymentMethod) setIsMoreOptionsOpen(!preferredMoreOptionsOpen); }}
              aria-disabled={Boolean(errors.paymentMethod)}
              className="flex min-h-12 w-full items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30">
              <SlidersHorizontal className="h-5 w-5 shrink-0 text-on-surface-variant" aria-hidden="true"/>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-on-surface">More options</span>
                <span className="block truncate text-xs text-on-surface-variant">{optionsSummary}</span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-on-surface-variant ${isMoreOptionsOpen ? 'rotate-180' : ''}`} aria-hidden="true"/>
            </button>
            <div id={moreOptionsId} hidden={!isMoreOptionsOpen}>
            {isMoreOptionsOpen && (
              <div className="space-y-3 pb-3">
                <div className={detected ? "flex items-center justify-between gap-2 border-t border-outline-variant/30 py-2" : "flex flex-col gap-1 rounded-xl bg-surface-container-low p-3"}>
                  <label htmlFor="transaction-payment-method" className="text-micro font-bold text-on-surface-variant">Payment method</label>
                  <select
                    id="transaction-payment-method"
                    aria-invalid={Boolean(errors.paymentMethod)}
                    className={detected ? "min-h-12 min-w-0 max-w-[60%] rounded-lg border-0 bg-transparent px-1 text-sm font-medium text-primary focus-visible:ring-2 focus-visible:ring-primary/40" : "w-full appearance-none border-0 bg-transparent p-0 font-headline text-xs font-bold text-primary focus:ring-0"}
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
            )}
            </div>
          </section>
        </div>

        {secondaryAction}
        </div>

        <div data-entry-footer className="shrink-0 border-t border-outline-variant/45 bg-surface-container-lowest px-1 pt-3" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom, 0px))' }}>
          {saveError && <p role="alert" className="px-2 py-2 text-sm text-tertiary">{saveError}</p>}
          <Button type="submit" fullWidth disabled={busy || submitDisabled} className="min-h-12 rounded-xl border-0 bg-none bg-primary text-base shadow-none">
            {busy ? 'Saving securely…' : submitLabel}
          </Button>
        </div>
      </form>
    </motion.div>
  );
}
