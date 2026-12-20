import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  CalendarRange,
  ChevronDown,
  Check,
  Filter,
  Search,
  X,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { CategoryBadge } from '../components/ui/CategoryBadge';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';
import { useApp } from '../context/AppContext';
import { Button, Input, Select, SegmentedControl } from '../components/ui';
import { Transaction } from '../types';
import * as Finance from '../domain/finance';
import { haptics } from '../utils/haptics';
import { TransactionHistoryList } from '../components/history/TransactionHistoryList';
import { ImportWizardDialog } from '../components/import/ImportWizardDialog';
import { BatchToolbar } from '../components/history/BatchToolbar';
import { slidePageTransition } from '../utils/motion';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { TransactionDetailSheet } from '../components/transactions/TransactionDetailSheet';
import { useLocation, useNavigate } from 'react-router-dom';
import { formatCurrency } from '../utils/formatters';
import { createHistoryMatcher, validAmountRange, visibleSelection, getCategoryReviewGroups, type HistoryRefinements } from '../domain/financialAwareness';

type PeriodPreset = 'current-month' | 'last-month' | '3-months' | 'all' | 'custom' | 'today' | '7-days' | '30-days';
type SortOption = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';
type TransactionTypeFilter = 'all' | 'income' | 'expense';

function formatDateInputValue(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function getCurrentMonthRange() {
  const now = new Date();
  return {
    start: new Date(now.getFullYear(), now.getMonth(), 1),
    end: new Date(now.getFullYear(), now.getMonth() + 1, 0),
  };
}

function getLastMonthRange() {
  const now = new Date();
  return {
    start: new Date(now.getFullYear(), now.getMonth() - 1, 1),
    end: new Date(now.getFullYear(), now.getMonth(), 0),
  };
}

function getLastThreeMonthsRange() {
  const now = new Date();
  return {
    start: new Date(now.getFullYear(), now.getMonth() - 2, 1),
    end: new Date(now.getFullYear(), now.getMonth() + 1, 0),
  };
}

function getAllTimeRange(transactions: Transaction[]) {
  if (transactions.length === 0) {
    return getCurrentMonthRange();
  }

  const sorted = Finance.sortTransactions(transactions, 'date', 'asc');
  return {
    start: new Date(sorted[0].date),
    end: new Date(sorted[sorted.length - 1].date),
  };
}

function isSameDay(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function formatShortDate(date: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function FilterSheet({
  isOpen,
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, isOpen, onClose);

  // Render outside the animated page so fixed positioning is viewport-relative.
  const sheet = (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[170] flex items-end justify-center bg-black/45 p-3 backdrop-blur-sm sm:items-center sm:p-6"
        >
          <motion.button
            type="button"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 cursor-default"
            onClick={onClose}
            aria-label={`Close ${title}`}
          />
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            className="relative z-10 flex min-w-0 w-full max-w-lg max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-3xl border border-outline-variant/10 bg-surface-container-lowest shadow-2xl sm:max-h-[min(80dvh,48rem)]"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 px-4 pb-3 pt-4 sm:px-5">
              <div className="min-w-0 break-words">
                <p className="text-micro font-bold text-primary">History controls</p>
                <h3 className="font-headline text-xl font-extrabold text-on-surface">{title}</h3>
                {subtitle && <p className="mt-1 text-xs leading-relaxed text-on-surface-variant">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high"
                aria-label={`Close ${title}`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3 sm:px-5">
              {children}
            </div>
            <div className="shrink-0 border-t border-outline-variant/20 bg-surface-container-lowest px-4 pb-3 pt-3 sm:px-5">
              {footer}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body);
}

export const HistoryPage = () => {
  const { toast } = useToast();
  const {
    transactions,
    setTransactions,
    deleteTransaction: ctxDeleteTransaction,
    categories: activeCategories,
    changeCategoriesVerified,
    undoCategoriesVerified,
  } = useApp();
  const currentMonthRange = useMemo(() => getCurrentMonthRange(), []);
  const lastMonthRange = useMemo(() => getLastMonthRange(), []);
  const lastThreeMonthsRange = useMemo(() => getLastThreeMonthsRange(), []);
  const location = useLocation();
  const navigate = useNavigate();
  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);

  const [search, setSearch] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [attachment, setAttachment] = useState<HistoryRefinements['attachment']>('all');
  const [reviewOpen, setReviewOpen] = useState(false);
  const [categoryBusy, setCategoryBusy] = useState(false);
  const categoryBusyRef = useRef(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>(() => {
    const cat = searchParams.get('category');
    return cat ? [cat] : [];
  });
  const [transactionTypeFilter, setTransactionTypeFilter] = useState<TransactionTypeFilter>(() => {
    const t = searchParams.get('type');
    return (t === 'income' || t === 'expense') ? t : 'all';
  });
  const [sortKey, setSortKey] = useState<Finance.TransactionSortKey>('date');
  const [sortDirection, setSortDirection] = useState<Finance.SortDirection>('desc');
  const [startDate, setStartDate] = useState(() => {
    const startStr = searchParams.get('startDate');
    return startStr || formatDateInputValue(currentMonthRange.start);
  });
  const [endDate, setEndDate] = useState(() => {
    const endStr = searchParams.get('endDate');
    return endStr || formatDateInputValue(currentMonthRange.end);
  });
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>(() => {
    const presetStr = searchParams.get('preset') as PeriodPreset | null;
    if (searchParams.has('startDate') && searchParams.has('endDate')) {
      return presetStr || 'custom';
    }
    return 'current-month';
  });
  const [lens, setLens] = useState<Finance.AnalyticsLens>(() => {
    const l = searchParams.get('lens');
    return (l === 'normalized' || l === 'actual' || l === 'extras') ? l : 'actual';
  });
  const [isFiltersSheetOpen, setIsFiltersSheetOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailTransaction, setDetailTransaction] = useState<Transaction | null>(null);
  const [isImportWizardOpen, setIsImportWizardOpen] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchCategory, setBatchCategory] = useState(() => activeCategories[0] ?? '');

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    // A report/import link defines a fresh view; stale local refinements must not hide it.
    setSearch(''); setMinAmount(''); setMaxAmount(''); setPaymentMethod(''); setAttachment('all');
    setReviewOpen(false); setSelectedIds(new Set()); setSelectionMode(false);
    const category = params.get('category');
    setSelectedCategories(category ? [category] : []);
    
    const startStr = params.get('startDate');
    const endStr = params.get('endDate');
    const presetStr = params.get('preset') as PeriodPreset | null;
    if (startStr && endStr) {
      setStartDate(startStr);
      setEndDate(endStr);
      setPeriodPreset(presetStr || 'custom');
    }
    
    const lensStr = params.get('lens');
    if (lensStr === 'normalized' || lensStr === 'actual' || lensStr === 'extras') {
      setLens(lensStr);
    }

    const typeStr = params.get('type');
    if (typeStr === 'income' || typeStr === 'expense') {
      setTransactionTypeFilter(typeStr);
    } else {
      setTransactionTypeFilter('all');
    }

    if (params.get('import') === '1') setIsImportWizardOpen(true);
  }, [location.search]);

  const deleteTransaction = (id: string) => {
    const deleted = transactions.find((transaction) => transaction.id === id);
    ctxDeleteTransaction(id);
    setDeleteId(null);
    haptics.warning();
    toast('Transaction deleted', 'info', 5000, deleted ? {
      label: 'Undo',
      onClick: () => {
        setTransactions([deleted, ...transactions]);
        haptics.success();
      },
    } : undefined);
  };

  const rangeStart = useMemo(() => new Date(`${startDate}T00:00:00`), [startDate]);
  const rangeEnd = useMemo(() => new Date(`${endDate}T23:59:59.999`), [endDate]);

  const filteredTransactions = useMemo(() => {
    const lensTransactions = Finance.filterByAnalyticsLens(transactions, lens);
    const periodTransactions = Finance.filterByDateRange(lensTransactions, rangeStart, rangeEnd);

    const matchesRefinements = createHistoryMatcher({ query: search, min: minAmount, max: maxAmount, paymentMethod, attachment });
    const searchFilteredTransactions = periodTransactions.filter(t => {
      const matchesSearch = matchesRefinements(t);
      const matchesFilter = selectedCategories.length === 0 || selectedCategories.includes(t.category);
      const matchesType = transactionTypeFilter === 'all' || t.type === transactionTypeFilter;

      return matchesSearch && matchesFilter && matchesType;
    });

    return Finance.sortTransactions(searchFilteredTransactions, sortKey, sortDirection);
  }, [transactions, lens, rangeStart, rangeEnd, search, selectedCategories, transactionTypeFilter, sortKey, sortDirection, minAmount, maxAmount, paymentMethod, attachment]);

  const visibleIds = useMemo(() => new Set(visibleSelection(selectedIds, filteredTransactions)), [selectedIds, filteredTransactions]);
  useEffect(() => {
    setSelectedIds(current => {
      const next = new Set(visibleSelection(current, filteredTransactions));
      return next.size === current.size ? current : next;
    });
  }, [filteredTransactions]);
  const reviewGroups = useMemo(() => getCategoryReviewGroups(filteredTransactions, transactions, activeCategories), [filteredTransactions, transactions, activeCategories]);
  const uncategorizedCount = transactions.filter(tx => tx.category === 'Uncategorized' && !tx.sourceRecurringId).length;
  const paymentMethods = useMemo(() => [...new Set(transactions.map(tx => tx.paymentMethod).filter(Boolean))].sort(), [transactions]);
  const filteredTotals = useMemo(() => Finance.calculateTotals(filteredTransactions), [filteredTransactions]);
  const amountRangeValid = validAmountRange(minAmount, maxAmount);

  const categories = useMemo(
    () => {
      const lensTransactions = Finance.filterByAnalyticsLens(transactions, lens);
      return Array.from(new Set(lensTransactions.map(t => t.category))).sort((left, right) => left.localeCompare(right));
    },
    [transactions, lens],
  );

  const selectableCategories = useMemo(
    () => activeCategories.filter((category) => category !== 'Uncategorized'),
    [activeCategories],
  );

  useEffect(() => {
    if (!selectableCategories.includes(batchCategory)) setBatchCategory(selectableCategories[0] ?? '');
  }, [batchCategory, selectableCategories]);

  const toggleSelection = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyCategoryChange = async (ids: string[], category: string, expectedCategory?: string) => {
    if (categoryBusyRef.current || ids.length === 0 || !selectableCategories.includes(category)) return;
    categoryBusyRef.current = true;
    setCategoryBusy(true);
    try {
      const token = await changeCategoriesVerified(ids, category, expectedCategory);
      const changedCount = token.previousCategories.length;
      setSelectedIds(new Set());
      setSelectionMode(false);
      toast(`${changedCount} transaction${changedCount === 1 ? '' : 's'} updated.`, 'success', 10000, {
        label: 'Undo',
        onClick: async () => {
          try {
            await undoCategoriesVerified(token);
            toast('Category changes undone.', 'info');
          } catch {
            toast('Category changes could not be undone safely.', 'error');
          }
        },
      });
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Categories could not be changed.', 'error');
    } finally {
      categoryBusyRef.current = false;
      setCategoryBusy(false);
    }
  };
  const changeSelectedCategory = () => applyCategoryChange([...visibleIds], batchCategory);

  const allTimeRange = useMemo(() => getAllTimeRange(transactions), [transactions]);

  const periodLabel = useMemo(() => {
    if (periodPreset === 'today') return 'Today';
    if (periodPreset === '7-days') return 'Last 7 days';
    if (periodPreset === '30-days') return 'Last 30 days';
    if (periodPreset === 'current-month') return 'This month';
    if (periodPreset === 'last-month') return 'Last month';
    if (periodPreset === '3-months') return 'Last 3 months';
    if (periodPreset === 'all') return 'All time';
    return `${formatShortDate(startDate)} - ${formatShortDate(endDate)}`;
  }, [periodPreset, startDate, endDate]);

  const categoriesLabel = useMemo(() => {
    if (selectedCategories.length === 0) return 'All categories';
    if (selectedCategories.length === 1) return selectedCategories[0];
    return `${selectedCategories.length} categories`;
  }, [selectedCategories]);

  const sortOption = useMemo<SortOption>(() => {
    if (sortKey === 'date' && sortDirection === 'desc') return 'date-desc';
    if (sortKey === 'date' && sortDirection === 'asc') return 'date-asc';
    if (sortKey === 'amount' && sortDirection === 'desc') return 'amount-desc';
    return 'amount-asc';
  }, [sortDirection, sortKey]);

  const sortLabel = useMemo(() => {
    switch (sortOption) {
      case 'date-desc':
        return 'Newest';
      case 'date-asc':
        return 'Oldest';
      case 'amount-desc':
        return 'Highest amount';
      case 'amount-asc':
        return 'Lowest amount';
      default:
        return 'Newest';
    }
  }, [sortOption]);

  const hasNonDefaultFilters = (
    search.trim().length > 0 || minAmount !== '' || maxAmount !== '' || paymentMethod !== '' || attachment !== 'all' ||
    transactionTypeFilter !== 'all' ||
    selectedCategories.length > 0 ||
    sortKey !== 'date' ||
    sortDirection !== 'desc' ||
    periodPreset !== 'current-month' ||
    lens !== 'actual'
  );

  const toggleCategory = (category: string) => {
    setSelectedCategories((current) => (
      current.includes(category)
        ? current.filter((item) => item !== category)
        : [...current, category]
    ));
  };

  const applyPeriodPreset = (preset: PeriodPreset) => {
    const now = new Date();
    const relativeDays = preset === 'today' ? 0 : preset === '7-days' ? 6 : preset === '30-days' ? 29 : null;
    const nextRange = relativeDays !== null ? {
      start: new Date(now.getFullYear(), now.getMonth(), now.getDate() - relativeDays), end: now,
    } : (
      preset === 'current-month' ? currentMonthRange :
      preset === 'last-month' ? lastMonthRange :
      preset === '3-months' ? lastThreeMonthsRange :
      preset === 'all' ? allTimeRange :
      { start: new Date(`${startDate}T00:00:00`), end: new Date(`${endDate}T00:00:00`) }
    );

    setPeriodPreset(preset);
    setStartDate(formatDateInputValue(nextRange.start));
    setEndDate(formatDateInputValue(nextRange.end));
  };

  const applySortOption = (option: SortOption) => {
    switch (option) {
      case 'date-desc':
        setSortKey('date');
        setSortDirection('desc');
        break;
      case 'date-asc':
        setSortKey('date');
        setSortDirection('asc');
        break;
      case 'amount-desc':
        setSortKey('amount');
        setSortDirection('desc');
        break;
      case 'amount-asc':
        setSortKey('amount');
        setSortDirection('asc');
        break;
    }
  };

  const resetFilters = () => {
    setSelectedIds(new Set());
    setSearch('');
    setMinAmount(''); setMaxAmount(''); setPaymentMethod(''); setAttachment('all'); setReviewOpen(false);
    setTransactionTypeFilter('all');
    setSelectedCategories([]);
    setSortKey('date');
    setSortDirection('desc');
    setPeriodPreset('current-month');
    setStartDate(formatDateInputValue(currentMonthRange.start));
    setEndDate(formatDateInputValue(currentMonthRange.end));
    setLens('actual');
  };

  useEffect(() => {
    if (periodPreset !== 'custom') return;

    const matchesCurrentMonth = (
      isSameDay(rangeStart, currentMonthRange.start) &&
      isSameDay(rangeEnd, currentMonthRange.end)
    );
    const matchesLastMonth = (
      isSameDay(rangeStart, lastMonthRange.start) &&
      isSameDay(rangeEnd, lastMonthRange.end)
    );
    const matchesLastThreeMonths = (
      isSameDay(rangeStart, lastThreeMonthsRange.start) &&
      isSameDay(rangeEnd, lastThreeMonthsRange.end)
    );
    const matchesAllTime = (
      isSameDay(rangeStart, allTimeRange.start) &&
      isSameDay(rangeEnd, allTimeRange.end)
    );

    if (matchesCurrentMonth) setPeriodPreset('current-month');
    else if (matchesLastMonth) setPeriodPreset('last-month');
    else if (matchesLastThreeMonths) setPeriodPreset('3-months');
    else if (matchesAllTime) setPeriodPreset('all');
  }, [periodPreset, rangeStart, rangeEnd, currentMonthRange, lastMonthRange, lastThreeMonthsRange, allTimeRange]);

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> = [];

    if (search.trim().length > 0) {
      chips.push({
        key: 'search',
        label: `Search: ${search.trim()}`,
        onRemove: () => setSearch(''),
      });
    }

    if (minAmount || maxAmount) chips.push({ key: 'amount', label: `Amount: ${minAmount || '0'} – ${maxAmount || 'any'}`, onRemove: () => { setMinAmount(''); setMaxAmount(''); } });
    if (paymentMethod) chips.push({ key: 'method', label: paymentMethod, onRemove: () => setPaymentMethod('') });
    if (attachment !== 'all') chips.push({ key: 'attachment', label: attachment === 'with' ? 'With receipt reference' : 'Without receipt reference', onRemove: () => setAttachment('all') });
    if (selectedCategories.length > 0) {
      chips.push({
        key: 'categories',
        label: categoriesLabel,
        onRemove: () => setSelectedCategories([]),
      });
    }

    if (transactionTypeFilter !== 'all') {
      chips.push({
        key: 'type',
        label: transactionTypeFilter === 'income' ? 'Income' : 'Expenses',
        onRemove: () => setTransactionTypeFilter('all'),
      });
    }

    if (periodPreset !== 'current-month') {
      chips.push({
        key: 'period',
        label: periodLabel,
        onRemove: () => applyPeriodPreset('current-month'),
      });
    }

    if (sortOption !== 'date-desc') {
      chips.push({
        key: 'sort',
        label: `Sort: ${sortLabel}`,
        onRemove: () => applySortOption('date-desc'),
      });
    }

    if (lens !== 'actual') {
      chips.push({
        key: 'lens',
        label: lens === 'extras' ? 'Extras only' : 'Net of extras',
        onRemove: () => setLens('actual'),
      });
    }

    return chips;
  }, [applyPeriodPreset, applySortOption, categoriesLabel, periodLabel, search, selectedCategories.length, sortLabel, sortOption, transactionTypeFilter, lens, setLens, minAmount, maxAmount, paymentMethod, attachment]);

  const resultsLabel = `${filteredTransactions.length} ${filteredTransactions.length === 1 ? 'entry' : 'entries'}`;
  const hasBaseTransactions = transactions.length > 0;

  return (
    <motion.div 
      {...slidePageTransition}
      className="space-y-4 pb-24"
    >
      <section data-tour-id="history-controls" className="flex flex-col gap-2">
        <div className="order-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
          <SegmentedControl
            ariaLabel="Transaction type filter"
            className="min-w-0 max-w-full basis-full sm:basis-auto sm:flex-1"
            optionClassName="min-w-0 px-3"
            value={transactionTypeFilter}
            onChange={setTransactionTypeFilter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'income', label: 'Income' },
              { value: 'expense', label: 'Expenses' },
            ]}
          />
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelectionMode((current) => !current);
                setSelectedIds(new Set());
              }}
            >
              {selectionMode ? 'Cancel selection' : 'Select'}
            </Button>
            {hasNonDefaultFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-outline-variant/10 bg-surface-container-lowest px-3 py-1.5 text-xs font-bold text-on-surface-variant shadow-sm transition-all hover:bg-error/10 hover:text-error"
              >
                <X className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        <div className="order-1 flex min-w-0 items-center gap-2">
          <div className="relative min-w-0 flex-1 group">
            <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none">
              <Search className="w-4 h-4 text-on-surface-variant/50" />
            </div>
            <input 
              className="h-11 w-full rounded-full border border-outline-variant/15 bg-surface-container-lowest pl-10 pr-3 text-sm text-on-surface transition-all placeholder:text-on-surface-variant/50 focus:ring-2 focus:ring-primary/20"
              placeholder="Search transactions"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            type="button"
            onClick={() => setIsFiltersSheetOpen(true)}
            className={cn(
              'inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold shadow-sm transition-all',
              selectedCategories.length > 0 || periodPreset !== 'current-month' || minAmount !== '' || maxAmount !== '' || paymentMethod !== '' || attachment !== 'all'
                ? 'border-primary bg-primary text-on-primary'
                : 'border-outline-variant/10 bg-surface-container-lowest text-on-surface',
            )}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>Filters</span>
            <ChevronDown className="h-3 w-3 opacity-70" />
          </button>
        </div>
        <div className="order-3 space-y-2 px-1">
          {activeChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {activeChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.onRemove}
                  className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-primary/10 bg-primary/5 px-3 py-1.5 text-[11px] font-bold text-primary transition-colors hover:bg-primary/10"
                >
                  <span className="min-w-0 break-all text-left">{chip.label}</span>
                  <X className="h-3 w-3 shrink-0" />
                </button>
              ))}
            </div>
          )}
          {hasNonDefaultFilters && (
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold text-on-surface-variant">{resultsLabel}</p>
              <p className="text-xs font-medium text-on-surface-variant">Sorted by {sortLabel.toLowerCase()}</p>
            </div>
          )}
          {hasNonDefaultFilters && <p className="text-xs text-on-surface-variant" aria-live="polite">
            {amountRangeValid ? `Filtered · income ${formatCurrency(filteredTotals.income)} · spent ${formatCurrency(filteredTotals.expenses)} · net ${formatCurrency(filteredTotals.net)}` : 'Enter a valid minimum and maximum amount.'}
          </p>}
        </div>
      </section>

      {uncategorizedCount > 0 && (
        <section aria-label="Category review" className="aura-card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0"><h2 className="text-sm font-bold text-on-surface">Review transactions</h2><p className="text-xs text-on-surface-variant">{uncategorizedCount} uncategorized manual or imported entries</p></div>
            <Button size="sm" variant="secondary" disabled={categoryBusy} onClick={() => {
              resetFilters(); setSelectedCategories(['Uncategorized']); applyPeriodPreset('all'); setReviewOpen(true); setSelectedIds(new Set()); setSelectionMode(false);
            }}>Review all</Button>
          </div>
          {reviewOpen && (
            <>
              <p className="text-xs text-on-surface-variant">Suggestions use matching local titles and consistent categories. Only visible, uncategorized non-recurring entries are included.</p>
              {reviewGroups.slice(0, 3).map(group => (
                <div key={JSON.stringify([group.title,group.category,group.ids])} className="flex flex-wrap items-center justify-between gap-2 border-t border-outline-variant/20 pt-3">
                  <div className="min-w-0 flex-1"><p className="break-words text-sm font-bold">{group.title} · {group.ids.length} {group.ids.length === 1 ? 'entry' : 'entries'}</p><p className="break-words text-xs text-on-surface-variant">Suggested: {group.category} · {group.matchingTransactions} matching entries</p></div>
                  <Button size="sm" variant="secondary" disabled={categoryBusy} aria-label={`Confirm ${group.category} for ${group.title}`} onClick={() => void applyCategoryChange(group.ids, group.category, 'Uncategorized')}>Confirm {group.category}</Button>
                </div>
              ))}
              {reviewGroups.length === 0 && <p className="text-xs text-on-surface-variant">No consistent suggestions for these entries. Select transactions to choose a category manually.</p>}
              {reviewGroups.length > 3 && <p className="text-xs text-on-surface-variant">{reviewGroups.length - 3} more suggestion groups after these.</p>}
              <Button size="sm" variant="ghost" onClick={() => setReviewOpen(false)}>Hide suggestions</Button>
            </>
          )}
        </section>
      )}

      <BatchToolbar
        selectionMode={selectionMode}
        selectedCount={visibleIds.size}
        busy={categoryBusy}
        visibleCount={filteredTransactions.length}
        categories={selectableCategories}
        batchCategory={batchCategory}
        onBatchCategoryChange={setBatchCategory}
        onChangeCategory={changeSelectedCategory}
        onSelectVisible={() => setSelectedIds(new Set(filteredTransactions.map((transaction) => transaction.id)))}
        onClear={() => setSelectedIds(new Set())}
        onExit={() => {
          setSelectionMode(false);
          setSelectedIds(new Set());
        }}
      />

      <div data-tour-id="history-list">
        <TransactionHistoryList
          transactions={filteredTransactions}
          hasBaseTransactions={hasBaseTransactions}
          onOpenDetails={setDetailTransaction}
          onEdit={(transaction) => navigate(`/edit/${transaction.id}`)}
          onDelete={setDeleteId}
          sortKey={sortKey}
          selectionMode={selectionMode}
          selectedIds={visibleIds}
          onToggleSelection={toggleSelection}
        />
      </div>

      <ConfirmDialog
        isOpen={deleteId !== null}
        title="Delete Transaction"
        message="Are you sure you want to delete this transaction? This action cannot be undone."
        confirmLabel="Delete"
        variant="danger"
        onConfirm={() => deleteId && deleteTransaction(deleteId)}
        onCancel={() => setDeleteId(null)}
      />

      <TransactionDetailSheet
        transaction={detailTransaction}
        onClose={() => setDetailTransaction(null)}
        onEdit={(transaction) => {
          setDetailTransaction(null);
          navigate(`/edit/${transaction.id}`);
        }}
        onDelete={(id) => {
          setDetailTransaction(null);
          setDeleteId(id);
        }}
      />

      <ImportWizardDialog
        isOpen={isImportWizardOpen}
        onClose={() => setIsImportWizardOpen(false)}
        onViewUncategorized={() => {
          setIsImportWizardOpen(false);
          setSelectedCategories(['Uncategorized']);
          applyPeriodPreset('all');
          const params = new URLSearchParams({
            category: 'Uncategorized',
            preset: 'all',
            startDate: formatDateInputValue(allTimeRange.start),
            endDate: formatDateInputValue(allTimeRange.end),
          });
          navigate(`/history?${params.toString()}`);
        }}
      />

      <FilterSheet
        isOpen={isFiltersSheetOpen}
        title="Filters"
        subtitle="Refine the history by category, period, amount or payment method."
        onClose={() => setIsFiltersSheetOpen(false)}
        footer={<div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={resetFilters}
              className="min-h-11 rounded-full px-4 py-2 text-xs font-bold text-on-surface-variant transition-colors hover:bg-surface-container-high">
              Reset filters
            </button>
            <button type="button" onClick={() => setIsFiltersSheetOpen(false)}
              className="min-h-11 rounded-full bg-primary px-5 py-2 text-xs font-bold text-on-primary transition-colors hover:bg-primary/90">
              Done
            </button>
          </div>}
      >
        <div className="space-y-4">
          <div>
            <div className="mb-3">
              <p className="text-micro font-bold text-on-surface-variant">Category</p>
              <p className="mt-1 text-xs text-on-surface-variant">Pick one or more categories, or leave all visible.</p>
            </div>
            <div className="mb-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategories([])}
                className={cn(
                  'rounded-full px-4 py-2 text-xs font-bold transition-all',
                  selectedCategories.length === 0
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface-container-high text-on-surface-variant',
                )}
              >
                All categories
              </button>
              {selectedCategories.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
                  className="rounded-full bg-surface-container-high px-4 py-2 text-xs font-bold text-on-surface-variant transition-all"
                >
                  Clear selection
                </button>
              )}
            </div>
            <div className="max-h-[32vh] overflow-y-auto rounded-2xl border border-outline-variant/10 bg-surface-container-low pr-1">
              {categories.map((category) => {
                const active = selectedCategories.includes(category);
                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => toggleCategory(category)}
                    className={cn(
                      'flex w-full items-center justify-between px-4 py-3 text-left transition-all',
                      active
                        ? 'bg-primary/10 text-on-surface'
                        : 'text-on-surface hover:bg-surface-container-high',
                    )}
                  >
                    <span className="flex items-center gap-3">
                        <CategoryBadge category={category} size="sm" />
                      <span className="text-sm font-bold">{category}</span>
                    </span>
                    <span className={cn(
                      'flex h-5 w-5 items-center justify-center rounded-full border',
                      active ? 'border-primary bg-primary text-on-primary' : 'border-outline-variant/20',
                    )}>
                      {active && <Check className="h-3 w-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="rounded-2xl bg-surface-container-low p-4">
            <div className="mb-3">
              <p className="text-micro font-bold text-on-surface-variant">Period</p>
              <p className="mt-1 text-xs text-on-surface-variant">Start from a quick preset, or switch to a custom date range.</p>
            </div>
            <div className="mb-4 flex flex-wrap gap-2">
              {[
                { key: 'today', label: 'Today' },
                { key: '7-days', label: 'Last 7 days' },
                { key: '30-days', label: 'Last 30 days' },
                { key: 'current-month', label: 'This month' },
                { key: 'last-month', label: 'Last month' },
                { key: '3-months', label: 'Last 3 months' },
                { key: 'all', label: 'All time' },
              ].map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => applyPeriodPreset(preset.key as PeriodPreset)}
                  className={cn(
                    'rounded-full px-4 py-2 text-xs font-bold transition-all',
                    periodPreset === preset.key
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-container-high text-on-surface-variant',
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="From"
                className="min-w-0 max-w-full"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPeriodPreset('custom');
                }}
              />
              <Input
                label="To"
                className="min-w-0 max-w-full"
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPeriodPreset('custom');
                }}
              />
            </div>
          </div>
          <div className="space-y-3 rounded-2xl bg-surface-container-low p-4">
            <p className="text-micro font-bold text-on-surface-variant">Amount and payment</p>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Minimum amount (€)" type="number" inputMode="decimal" min="0" step="0.01" value={minAmount} onChange={e => setMinAmount(e.target.value)} aria-invalid={!amountRangeValid}/>
              <Input label="Maximum amount (€)" type="number" inputMode="decimal" min="0" step="0.01" value={maxAmount} onChange={e => setMaxAmount(e.target.value)} aria-invalid={!amountRangeValid}/>
            </div>
            {!amountRangeValid && <p role="alert" className="text-xs text-tertiary">Use non-negative amounts with minimum no greater than maximum.</p>}
            <Select label="Payment method" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} options={[{value:'',label:'All methods'},...paymentMethods.map(value => ({value,label:value}))]}/>
            <Select label="Receipt reference" value={attachment} onChange={e => setAttachment(e.target.value as HistoryRefinements['attachment'])} options={[{value:'all',label:'All entries'},{value:'with',label:'With receipt reference'},{value:'without',label:'Without receipt reference'}]}/>
            <p className="text-xs text-on-surface-variant">A receipt reference does not guarantee that the stored file is readable.</p>
          </div>
          <div className="rounded-2xl bg-surface-container-low p-4">
            <div className="mb-3">
              <p className="text-micro font-bold text-on-surface-variant">Sort</p>
              <p className="mt-1 text-xs text-on-surface-variant">Choose how transactions are ordered.</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { key: 'date-desc' as const, label: 'Newest' },
                { key: 'date-asc' as const, label: 'Oldest' },
                { key: 'amount-desc' as const, label: 'Highest amount' },
                { key: 'amount-asc' as const, label: 'Lowest amount' },
              ].map((option) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={sortOption === option.key}
                  onClick={() => applySortOption(option.key)}
                  className={cn(
                    'min-h-10 rounded-xl px-3 py-2 text-xs font-bold transition-colors',
                    sortOption === option.key
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-container-high text-on-surface-variant',
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </FilterSheet>
    </motion.div>
  );
};
