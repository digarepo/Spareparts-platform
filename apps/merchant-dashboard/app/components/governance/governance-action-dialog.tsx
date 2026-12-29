/**
 * Provides the standard confirmation surface for platform governance actions.
 *
 * @remarks
 * - **Scope:** merchant-dashboard governance-action confirmation and outcome presentation.
 * - **Authority:** the caller owns permission checks, mutation execution, and outcome normalization.
 * - **Invariants:** actions are explicit, scope and required permission are visible, high-risk actions can require exact typed confirmation, cancel/close remains available, and no backend error payload is rendered directly.
 */

import { Fragment, useEffect, useId, useState, type ReactNode } from 'react';
import { AlertTriangle, CircleCheck, Loader2, ShieldAlert } from 'lucide-react';

import { MerchantButton, CopyableId } from '@/components/page';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@spareparts/ui/components/ui/alert-dialog';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { cn } from '@spareparts/ui/lib/utils';

/** One explicit scope-of-effect field shown before confirmation. */
export interface GovernanceActionScopeItem {
  /** Visible field label. */
  label: string;
  /** Safe caller-normalized field value. */
  value: ReactNode;
  /** Uses monospace presentation for identifiers and machine references. */
  mono?: boolean;
}

/** Typed confirmation requirements for high-risk governance actions. */
export interface GovernanceActionTypedConfirmation {
  /** Exact text the operator must type after trimming surrounding whitespace. */
  expectedText: string;
  /** Optional visible input label. */
  label?: string;
  /** Optional explanation of why typed confirmation is required. */
  description?: string;
  /** Optional input placeholder. */
  placeholder?: string;
}

/** Caller-normalized outcome for a governance action request. */
export interface GovernanceActionOutcome {
  /** Whether the request completed successfully or failed. */
  status: 'success' | 'error';
  /** Safe outcome title. */
  title?: string;
  /** Safe caller-normalized outcome explanation; never a raw backend payload. */
  description?: string;
  /** Audit event reference returned by the backend when available. */
  auditReference?: string | null;
  /** Correlation reference returned by the backend when available. */
  correlationId?: string | null;
  /** Request reference returned by the backend when available. */
  requestId?: string | null;
}

/** Properties for the explicit scope-of-effect summary. */
export interface GovernanceActionScopeProps {
  /** Ordered safe scope fields. */
  items: readonly GovernanceActionScopeItem[];
  /** Exact permission required to execute the action. */
  requiredPermission: string;
  /** Optional additional classes. */
  className?: string;
}

/**
 * Renders the explicit scope and authority required for a governance action.
 *
 * @param props - Component props.
 * @param props.items - Ordered safe scope fields.
 * @param props.requiredPermission - Exact permission required to execute the action.
 * @param props.className - Optional additional classes.
 * @returns A semantic scope-of-effect summary.
 */
const PERMISSION_LABELS: Record<string, string> = {
  'act:catalog': 'catalog management',
  'act:inventory': 'inventory management',
  'act:orders': 'order management',
  'act:fulfillment': 'fulfillment',
  'act:payments': 'payment management',
  'act:settings': 'store settings',
  'act:staff': 'staff management',
};

function describePermission(code: string): string {
  return PERMISSION_LABELS[code] ?? 'the matching store access';
}

export function GovernanceActionScope({
  items,
  requiredPermission,
  className,
}: GovernanceActionScopeProps) {
  return (
    <section
      aria-label="Scope of effect"
      className={cn('rounded-lg border bg-muted/40 p-3', className)}
      data-slot="governance-action-scope"
    >
      <div className="mb-3 flex flex-col gap-1">
        <h3 className="text-xs font-semibold">Scope of effect</h3>
        <p className="text-xs text-muted-foreground">
          Requires {describePermission(requiredPermission)} access.
        </p>
      </div>
      <dl className="grid grid-cols-[minmax(6.5rem,34%)_minmax(0,1fr)] gap-x-3 gap-y-2">
        {items.map((item) => (
          <Fragment key={item.label}>
            <dt className="min-w-0 pt-0.5 text-xs font-medium tracking-wide break-words text-muted-foreground uppercase">
              {item.label}
            </dt>
            <dd className={cn('min-w-0 text-xs break-words', item.mono && 'font-mono')}>
              {item.value}
            </dd>
          </Fragment>
        ))}
      </dl>
    </section>
  );
}

/** Properties for the governance outcome notice. */
export interface GovernanceActionOutcomeNoticeProps {
  /** Caller-normalized request outcome. */
  outcome: GovernanceActionOutcome;
  /** Optional additional classes. */
  className?: string;
}

/**
 * Renders a clear success or failure outcome with safe traceability references.
 *
 * @param props - Component props.
 * @param props.outcome - Caller-normalized request outcome.
 * @param props.className - Optional additional classes.
 * @returns A polite success status or assertive failure notice.
 */
export function GovernanceActionOutcomeNotice({
  outcome,
  className,
}: GovernanceActionOutcomeNoticeProps) {
  const successful = outcome.status === 'success';
  const Icon = successful ? CircleCheck : AlertTriangle;
  const references = [
    ['Record reference', outcome.auditReference],
    ['Reference', outcome.correlationId],
    ['Request ID', outcome.requestId],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()));

  return (
    <aside
      aria-live={successful ? 'polite' : undefined}
      className={cn(
        'rounded-lg border px-3 py-3',
        successful
          ? 'border-primary/25 bg-primary/10 text-primary'
          : 'border-destructive/25 bg-destructive/10 text-destructive',
        className,
      )}
      data-slot="governance-action-outcome"
      role={successful ? 'status' : 'alert'}
    >
      <div className="flex items-start gap-3">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-semibold">
            {outcome.title ?? (successful ? 'Action completed' : 'Action failed')}
          </p>
          <p className="text-xs opacity-90">
            {outcome.description ??
              (successful
                ? 'The governance action completed. Use the references below for audit traceability.'
                : 'The governance action did not complete. No further effect should be assumed from this response.')}
          </p>
          {references.length > 0 ? (
            <dl className="space-y-1 pt-1">
              {references.map(([label, value]) => (
                <div className="grid gap-0.5 text-xs" key={label}>
                  <dt className="text-xs font-medium tracking-wide uppercase opacity-80">
                    {label}
                  </dt>
                  <dd className="opacity-90">
                    <CopyableId value={value} label={label} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-xs font-medium opacity-90">
              No audit, correlation, or request reference was returned.
            </p>
          )}
        </div>
      </div>
    </aside>
  );
}

/** Properties for the controlled typed-confirmation input. */
export interface GovernanceTypedConfirmationInputProps {
  /** Typed confirmation requirements. */
  config: GovernanceActionTypedConfirmation;
  /** Current typed value. */
  value: string;
  /** Called when the typed value changes. */
  onChange: (value: string) => void;
  /** Whether input is temporarily unavailable. */
  disabled?: boolean;
}

/**
 * Renders the exact typed-confirmation input used for high-risk actions.
 *
 * @param props - Component props.
 * @param props.config - Typed confirmation requirements.
 * @param props.value - Current typed value.
 * @param props.onChange - Called when the typed value changes.
 * @param props.disabled - Whether input is temporarily unavailable.
 * @returns A labeled exact-confirmation input.
 */
export function GovernanceTypedConfirmationInput({
  config,
  value,
  onChange,
  disabled,
}: GovernanceTypedConfirmationInputProps) {
  const inputId = useId();
  const instructionId = `${inputId}-instruction`;
  const descriptionId = `${inputId}-description`;

  return (
    <Field className="grid gap-2" data-slot="governance-typed-confirmation">
      <FieldLabel className="text-xs font-medium" htmlFor={inputId}>
        {config.label ?? 'Typed confirmation'}
      </FieldLabel>
      <FieldDescription id={instructionId}>
        Type <code className="font-mono text-foreground">{config.expectedText}</code> exactly to
        enable this action.
      </FieldDescription>
      {config.description ? (
        <FieldDescription id={descriptionId}>{config.description}</FieldDescription>
      ) : null}
      <Input
        aria-describedby={config.description ? `${instructionId} ${descriptionId}` : instructionId}
        autoComplete="off"
        className="h-11 font-mono sm:h-7"
        disabled={disabled}
        id={inputId}
        onChange={(event) => onChange(event.target.value)}
        placeholder={config.placeholder ?? config.expectedText}
        value={value}
      />
    </Field>
  );
}

/** Properties for the standard governance-action confirmation dialog. */
export interface GovernanceActionDialogProps {
  /** Controlled dialog visibility. */
  open: boolean;
  /** Called when the dialog requests a visibility change. */
  onOpenChange: (open: boolean) => void;
  /** Safe action title. */
  title: string;
  /** Safe explanation of the action and its consequence. */
  description: ReactNode;
  /** Visible confirmation action label. */
  actionLabel: string;
  /** Label displayed while the caller-owned request is pending. */
  pendingLabel?: string;
  /** Uses destructive action treatment. */
  destructive?: boolean;
  /** Exact permission required to execute the action. */
  requiredPermission: string;
  /** Ordered explicit scope-of-effect fields. */
  scopeItems: readonly GovernanceActionScopeItem[];
  /** Optional exact typed confirmation requirements for high-risk actions. */
  typedConfirmation?: GovernanceActionTypedConfirmation;
  /** Caller-normalized request outcome. */
  outcome?: GovernanceActionOutcome | null;
  /** Whether the caller-owned request is pending. */
  isSubmitting?: boolean;
  /** Caller-owned action callback. The dialog does not execute or mutate data itself. */
  onConfirm: () => void;
  /** Caller-owned additional disabled state, such as a required governance reason. */
  confirmDisabled?: boolean;
  /** Optional safe supplementary content such as warnings or consequence details. */
  children?: ReactNode;
  /** Cancel label before completion. */
  cancelLabel?: string;
  /** Close label after successful completion. */
  closeLabel?: string;
  layout?: 'stacked' | 'columns';
}

/**
 * Renders the standard explicit, scoped, auditable governance-action confirmation dialog.
 *
 * @param props - Component props.
 * @param props.open - Controlled dialog visibility.
 * @param props.onOpenChange - Called when the dialog requests a visibility change.
 * @param props.title - Safe action title.
 * @param props.description - Safe explanation of the action and its consequence.
 * @param props.actionLabel - Visible confirmation action label.
 * @param props.pendingLabel - Label displayed while the caller-owned request is pending.
 * @param props.destructive - Uses destructive action treatment.
 * @param props.requiredPermission - Exact permission required to execute the action.
 * @param props.scopeItems - Ordered explicit scope-of-effect fields.
 * @param props.typedConfirmation - Optional exact typed confirmation requirements.
 * @param props.outcome - Caller-normalized request outcome.
 * @param props.isSubmitting - Whether the caller-owned request is pending.
 * @param props.onConfirm - Caller-owned action callback.
 * @param props.confirmDisabled - Caller-owned additional disabled state.
 * @param props.children - Optional safe supplementary content.
 * @param props.cancelLabel - Cancel label before completion.
 * @param props.closeLabel - Close label after successful completion.
 * @returns A shadcn/Radix alert dialog for governance confirmation.
 *
 * @remarks
 * This component is deliberately presentation-oriented. Permission evaluation, API mutation,
 * backend error sanitization, and audit-reference extraction remain caller responsibilities. Typed
 * confirmation compares the trimmed input exactly and case-sensitively with `expectedText`.
 */
export function GovernanceActionDialog({
  open,
  onOpenChange,
  title,
  description,
  actionLabel,
  pendingLabel = 'Working…',
  destructive = false,
  requiredPermission,
  scopeItems,
  typedConfirmation,
  outcome,
  isSubmitting = false,
  onConfirm,
  confirmDisabled = false,
  children,
  cancelLabel = 'Cancel',
  closeLabel = 'Close',
  layout = 'stacked',
}: GovernanceActionDialogProps) {
  const [typedValue, setTypedValue] = useState('');
  const completed = outcome?.status === 'success';
  const typedMatches = !typedConfirmation || typedValue.trim() === typedConfirmation.expectedText;
  const actionUnavailable = isSubmitting || !typedMatches || confirmDisabled;

  useEffect(() => {
    if (open) setTypedValue('');
  }, [open, outcome]);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        className={cn(
          'flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg flex-col overflow-hidden',
          layout === 'columns' && 'data-[size=default]:sm:max-w-3xl',
        )}
      >
        <AlertDialogHeader>
          <AlertDialogMedia>
            <ShieldAlert aria-hidden="true" />
          </AlertDialogMedia>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-3 pb-1">
            <div
              className={cn(
                'grid items-start gap-4',
                layout === 'columns' && 'sm:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]',
              )}
            >
              <GovernanceActionScope items={scopeItems} requiredPermission={requiredPermission} />
              {children ? <div className="min-w-0">{children}</div> : null}
            </div>
            {outcome ? <GovernanceActionOutcomeNotice outcome={outcome} /> : null}
            {!completed && typedConfirmation ? (
              <GovernanceTypedConfirmationInput
                config={typedConfirmation}
                disabled={isSubmitting}
                onChange={setTypedValue}
                value={typedValue}
              />
            ) : null}
          </div>
        </div>

        <AlertDialogFooter className="shrink-0">
          <AlertDialogCancel className="min-h-11 sm:min-h-7" type="button">
            {completed ? closeLabel : cancelLabel}
          </AlertDialogCancel>
          {!completed ? (
            <MerchantButton
              disabled={actionUnavailable}
              onClick={onConfirm}
              type="button"
              variant={destructive ? 'destructive' : 'default'}
            >
              {isSubmitting ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {isSubmitting ? pendingLabel : actionLabel}
            </MerchantButton>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
