import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, BellRing, ChevronDown, Info, Trash2, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  candidateToReviewForm,
  suggestPaymentCategory,
  validatePaymentCandidateReview,
  type PaymentCandidateReviewErrors,
  type PaymentCandidateReviewForm,
} from '../../domain/payment-detection';
import { useApp } from '../../context/AppContext';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { usePaymentDetection } from '../../state/PaymentDetectionProvider';
import { TransactionEditor } from '../transactions/TransactionEditor';
import { ConfirmDialog } from '../ConfirmDialog';
import { useToast } from '../Toast';

export function CandidateReview() {
  const navigate = useNavigate();
  const { user, categories, addCategory, transactions } = useApp();
  const {
    selectedCandidate,
    selectedCandidateDuplicateAssessment,
    busyCandidateId,
    selectCandidate,
    confirmCandidate,
    ignoreCandidate,
  } = usePaymentDetection();
  const { toast } = useToast();
  const [form, setForm] = useState<PaymentCandidateReviewForm | null>(null);
  const [errors, setErrors] = useState<PaymentCandidateReviewErrors>({});
  const [duplicateConfirmationOpen, setDuplicateConfirmationOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const infoId = useId();
  const categorySuggestion = useMemo(
    () => selectedCandidate
      ? suggestPaymentCategory(selectedCandidate, transactions, categories)
      : null,
    [categories, selectedCandidate, transactions],
  );

  const closeReview = () => selectCandidate(null);
  const closeReviewFromEscape = () => {
    const modalDialogs = Array.from(document.querySelectorAll<HTMLElement>(
      '[role="dialog"][aria-modal="true"]',
    ));
    if (modalDialogs.at(-1) !== dialogRef.current) return;
    closeReview();
  };
  useFocusTrap(dialogRef, Boolean(selectedCandidate), closeReviewFromEscape);

  useEffect(() => {
    setInfoOpen(false);
  }, [selectedCandidate?.id]);

  useEffect(() => {
    if (!selectedCandidate) {
      setForm(null);
      setErrors({});
      setDuplicateConfirmationOpen(false);
      return;
    }
    setForm(candidateToReviewForm(selectedCandidate, categories, transactions));
    setErrors({});
    setDuplicateConfirmationOpen(false);
  }, [categories, selectedCandidate]);

  const update = <K extends keyof PaymentCandidateReviewForm>(
    field: K,
    value: PaymentCandidateReviewForm[K],
  ) => {
    setForm((current) => current ? { ...current, [field]: value } : current);
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const saveCandidate = async () => {
    if (!selectedCandidate || !form) return;
    try {
      await confirmCandidate(selectedCandidate.id, form);
      toast('Transaction saved and payment candidate cleared.', 'success');
      navigate('/transactions');
    } catch {
      toast('Aura could not finish this payment review.', 'error');
    }
  };

  const duplicateWarningApplies = Boolean(
    selectedCandidate &&
    form &&
    selectedCandidateDuplicateAssessment.hasPossibleDuplicate &&
    Math.round(Number(form.amount) * 100) === selectedCandidate.amountMinorUnits &&
    form.date === candidateToReviewForm(
      selectedCandidate,
      categories,
      transactions,
    ).date,
  );

  const handleConfirm = async () => {
    if (!selectedCandidate || !form) return;
    const nextErrors = validatePaymentCandidateReview(form);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    if (duplicateWarningApplies) {
      setDuplicateConfirmationOpen(true);
      return;
    }
    await saveCandidate();
  };

  if (!selectedCandidate || !form) return null;
  const busy = busyCandidateId === selectedCandidate.id;
  const categoryHint = categorySuggestion && form.category === categorySuggestion.category
    ? `Suggested from ${categorySuggestion.matchingTransactions} previous ${categorySuggestion.matchingTransactions === 1 ? 'transaction' : 'transactions'} with this merchant.`
    : undefined;

  const review = (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="detected-transaction-review-title"
      className="fixed inset-0 z-[175] overflow-y-auto overscroll-contain bg-surface-container-lowest"
    >
      <header className="sticky top-0 z-30 border-b border-outline-variant/15 bg-surface-container-lowest px-4 py-2">
        <div className="mx-auto flex max-w-md items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="detected-transaction-review-title"
              className="font-headline text-lg font-bold text-on-surface"
            >
              Add transaction
            </h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-on-surface-variant">
              <BellRing aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span className="min-w-0 break-words">Detected · {selectedCandidate.sourceApp.displayName}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={closeReview}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            aria-label="Close detected transaction review"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="px-3 pt-1">
        <TransactionEditor
          preferenceUserId={user?.id}
          preferenceSection="entry.detected.more-options"
          amount={form.amount}
          setAmount={(value) => update('amount', value)}
          type="expense"
          setType={() => undefined}
          typeLocked
          presentation="detected"
          category={form.category}
          setCategory={(value) => update('category', value)}
          title={form.title}
          setTitle={(value) => update('title', value)}
          description=""
          setDescription={() => undefined}
          reportingClass={form.reportingClass}
          setReportingClass={(value) => update('reportingClass', value)}
          date={form.date}
          setDate={(value) => update('date', value)}
          paymentMethod={form.paymentMethod}
          setPaymentMethod={(value) => update('paymentMethod', value)}
          setAttachmentUrl={() => undefined}
          categories={categories}
          onAddCategory={addCategory}
          categorySelectionRequired
          categoryHint={categoryHint}
          onSubmit={handleConfirm}
          submitLabel="Save transaction"
          errors={errors}
          clearError={(field) => {
            setErrors((current) => ({ ...current, [field]: undefined }));
          }}
          allowNotesAndReceipt={false}
          busy={busy}
          context={(
            <div className="mb-2 space-y-2">
              {duplicateWarningApplies && (
                <div
                  className="flex items-start gap-3 rounded-2xl border border-tertiary/25 bg-tertiary/8 p-3.5"
                  role="status"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-tertiary" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-on-surface">
                      Possible duplicate
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-on-surface-variant">
                      The same amount may already be represented by another
                      detected payment or transaction. Aura will not merge it
                      automatically.
                    </p>
                    <ul className="mt-2 space-y-1 text-xs text-on-surface-variant">
                      {selectedCandidateDuplicateAssessment.relatedCandidates.map((related) => (
                        <li key={related.id}>
                          Detected by {related.sourceAppDisplayName}
                          {related.merchant ? ` · ${related.merchant}` : ''}
                        </li>
                      ))}
                      {selectedCandidateDuplicateAssessment.ledgerTransactions.map((transaction) => (
                        <li key={transaction.id}>
                          Existing transaction · {transaction.title}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              <div className="text-xs text-on-surface-variant">
                <button type="button" aria-expanded={infoOpen} aria-controls={infoId}
                  onClick={() => setInfoOpen(open => !open)}
                  className="flex min-h-12 w-full items-center gap-2 rounded-lg px-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                  <Info aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
                  <span className="flex-1">Review the detected details</span>
                  <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 ${infoOpen ? 'rotate-180' : ''}`} />
                </button>
                <p id={infoId} hidden={!infoOpen} className="px-1 pb-2 leading-relaxed">
                  Detected from a notification and processed locally. Saving creates a normal
                  transaction without notification text, card data, or a confidence score.
                  The pending candidate is removed only after Aura verifies the saved transaction.
                </p>
              </div>
            </div>
          )}
          secondaryAction={(
            <div className="mt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void ignoreCandidate(selectedCandidate.id)
                    .then(() => toast('Payment ignored.', 'success'))
                    .catch(() => toast('The payment could not be ignored.', 'error'));
                }}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg text-xs font-medium text-tertiary transition-colors hover:bg-tertiary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tertiary/30 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Ignore detected payment
              </button>
            </div>
          )}
        />
      </main>
      <ConfirmDialog
        isOpen={duplicateConfirmationOpen}
        title="Create a possible duplicate?"
        message="Aura found another detected payment or existing transaction with the same amount and compatible date. Check the details before keeping both."
        confirmLabel="Create anyway"
        cancelLabel="Review details"
        onCancel={() => setDuplicateConfirmationOpen(false)}
        onConfirm={() => {
          void saveCandidate();
        }}
      />
    </div>
  );

  return typeof document === 'undefined' ? review : createPortal(review, document.body);
}
