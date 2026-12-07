import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Banknote, Check, Truck } from 'lucide-react';
import { z } from 'zod';
import { money, toScaled, type PosContext } from '@eliza/contracts';
import { api, ApiError, refresh } from './api';
import { ErrorMessage } from './forms';
import { Button } from './components/ui/button';
import { formatMoney } from './receipts';
import { formatQuantity } from './quantity-format';
import { t, useLanguage } from './i18n';
import './quick-receipts.css';
type CashPurchase = {
  id: string;
  number: string;
  version: number;
  supplierName: string;
  supplierReference: string;
  total: string;
  lines: { productName: string; sku: string; unit: string; quantity: string; total: string }[];
};
type CashList = {
  purchases: CashPurchase[];
  more: boolean;
  page: number;
  shiftId: string;
  cash: string;
};
const pendingSchema = z.object({
  requestId: z.uuid(),
  shiftId: z.uuid(),
  purchaseId: z.uuid(),
  version: z.number().int().positive(),
  number: z.string(),
  supplierName: z.string(),
  amount: money,
});
type Pending = z.infer<typeof pendingSchema>;
export function PosPurchasePayments({
  context,
  onBack,
}: {
  context: PosContext;
  onBack: () => void;
}) {
  useLanguage();
  const [page, setPage] = useState(1);
  const key = `eliza:cash-purchase:${context.store!.id}:${context.device!.id}:${context.operator!.id}`;
  const [initial] = useState(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return {
        pending: raw ? pendingSchema.parse(JSON.parse(raw)) : undefined,
        error: undefined as unknown,
      };
    } catch {
      return {
        pending: undefined,
        error: new Error(
          'The saved delivery payment could not be read. Ask a manager to check purchase payment history before trying again.',
        ),
      };
    }
  });
  const [pending, setPending] = useState<Pending | undefined>(initial.pending);
  const [selected, setSelected] = useState<CashPurchase>();
  const [paid, setPaid] = useState<Pending>();
  const [error, setError] = useState<unknown>(initial.error);
  const list = useQuery({
    queryKey: [
      'pos-purchase-payments',
      context.store!.id,
      context.device!.id,
      context.operator!.id,
      context.shift?.id,
      page,
    ],
    queryFn: () => api<CashList>('/pos/purchase-payments?page=' + page),
  });
  const pay = useMutation({
    mutationFn: (b: Pending) =>
      api('/pos/purchase-payments/' + b.purchaseId, {
        requestId: b.requestId,
        shiftId: b.shiftId,
        version: b.version,
      }),
    onSuccess: (_, b) => {
      setPaid(b);
      setPending(undefined);
      setSelected(undefined);
      sessionStorage.removeItem(key);
      void refresh();
    },
    onError: (e) => {
      setError(e);
      if (e instanceof ApiError && [400, 404, 409].includes(e.status)) {
        setPending(undefined);
        setSelected(undefined);
        sessionStorage.removeItem(key);
        void list.refetch();
      }
    },
  });
  const currency = context.store!.currency;
  const display =
    pending ??
    (selected
      ? { number: selected.number, supplierName: selected.supplierName, amount: selected.total }
      : undefined);
  const frozen = !!pending || pay.isPending;
  function confirm() {
    setError(undefined);
    if (pending) {
      pay.mutate(pending);
      return;
    }
    if (!selected || !list.data) return;
    const next: Pending = {
      requestId: crypto.randomUUID(),
      shiftId: list.data.shiftId,
      purchaseId: selected.id,
      version: selected.version,
      number: selected.number,
      supplierName: selected.supplierName,
      amount: selected.total,
    };
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
      setPending(next);
      pay.mutate(next);
    } catch (e) {
      setError(e);
    }
  }
  return (
    <div className="pos-quick-receiving">
      <Button variant="ghost" disabled={frozen} onClick={onBack}>
        <ArrowLeft size={18} />
        {t('Back to checkout')}
      </Button>
      {paid ? (
        <section className="panel quick-receipt-form quick-success" role="status">
          <Check size={32} />
          <h1>{t('Delivery paid')}</h1>
          <p>
            {paid.number} · {paid.supplierName}
          </p>
          <strong>{formatMoney(paid.amount, currency)}</strong>
          <p className="muted">
            {t('Cash withdrawn from this shift. The purchase is marked paid.')}
          </p>
          <Button
            onClick={() => {
              setPaid(undefined);
              setError(undefined);
            }}
          >
            {t('Back to deliveries')}
          </Button>
        </section>
      ) : display ? (
        <section className="panel quick-receipt-form">
          <div className="quick-heading">
            <div>
              <span className="eyebrow">{t('Pay delivery from register')}</span>
              <h1>{display.number}</h1>
              <p className="quick-supplier">
                <Truck size={18} />
                {display.supplierName}
              </p>
            </div>
          </div>
          {selected && (
            <div className="cash-purchase-lines">
              {selected.lines.map((line, i) => (
                <div key={i}>
                  <span>
                    {line.productName}
                    <small>
                      {formatQuantity(line.quantity)} {t(line.unit)}
                    </small>
                  </span>
                  <strong>{formatMoney(line.total, currency)}</strong>
                </div>
              ))}
            </div>
          )}
          <div className="quick-receipt-summary">
            <div>
              <span>{t('Cash in this register')}</span>
              <strong>{list.data ? formatMoney(list.data.cash, currency) : '—'}</strong>
            </div>
            <div>
              <span>{t('Cash to hand to supplier')}</span>
              <strong>{formatMoney(display.amount, currency)}</strong>
            </div>
          </div>
          <p className="muted">
            {t(
              'Confirm only when handing cash to the supplier. This records the full delivery payment and reduces the shift cash balance.',
            )}
          </p>
          <ErrorMessage error={error} />
          <ErrorMessage error={list.error} />
          {pending && !pay.isPending && (
            <p role="status">
              {t('Payment is not confirmed. Retry the same payment to avoid paying twice.')}
            </p>
          )}
          <div className="quick-shortcut-actions">
            <Button
              variant="outline"
              disabled={frozen}
              onClick={() => {
                setSelected(undefined);
                setError(undefined);
              }}
            >
              {t('Cancel')}
            </Button>
            <Button
              disabled={
                pay.isPending ||
                !!initial.error ||
                (!pending &&
                  (!list.data || toScaled(display.amount, 2) > toScaled(list.data.cash, 2)))
              }
              onClick={confirm}
            >
              <Banknote size={18} />
              {t(
                pay.isPending
                  ? 'Recording payment…'
                  : pending
                    ? 'Retry delivery payment'
                    : 'Confirm cash payout',
              )}
            </Button>
          </div>
          {!pending && list.data && toScaled(display.amount, 2) > toScaled(list.data.cash, 2) && (
            <p className="error">{t('Not enough cash in this register to pay the delivery.')}</p>
          )}
        </section>
      ) : (
        <section className="panel quick-panel">
          <div className="quick-heading">
            <div>
              <h1>{t('Pay deliveries')}</h1>
              <p className="muted">
                {t(
                  'Only completed, unpaid deliveries with products approved by a manager are shown.',
                )}
              </p>
            </div>
            <Button variant="outline" onClick={() => void list.refetch()}>
              {t('Refresh')}
            </Button>
          </div>
          <ErrorMessage error={error ?? list.error} />
          {list.isPending && <p>{t('Loading…')}</p>}
          {list.data && (
            <p>
              {t('Cash in this register')}: <strong>{formatMoney(list.data.cash, currency)}</strong>
            </p>
          )}
          {list.data?.purchases.length === 0 && (
            <p className="muted">
              {t(
                'No deliveries available for cash payment. A manager can approve products in Quick receiving.',
              )}
            </p>
          )}
          <div className="quick-shortcut-grid">
            {list.data?.purchases.map((p) => (
              <article key={p.id} className="quick-shortcut">
                <div>
                  <h2>{p.number}</h2>
                  <p className="quick-supplier">
                    <Truck size={16} />
                    {p.supplierName}
                  </p>
                  {p.supplierReference && <small>{p.supplierReference}</small>}
                </div>
                <div className="cash-purchase-lines">
                  {p.lines.map((line, i) => (
                    <div key={i}>
                      <span>
                        {line.productName}
                        <small>
                          {formatQuantity(line.quantity)} {t(line.unit)}
                        </small>
                      </span>
                    </div>
                  ))}
                </div>
                <strong>{formatMoney(p.total, currency)}</strong>
                <Button
                  onClick={() => {
                    setSelected(p);
                    setError(undefined);
                  }}
                >
                  {t('Pay from register')}
                </Button>
              </article>
            ))}
          </div>
          <div className="quick-shortcut-actions">
            <Button variant="outline" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
              {t('Previous')}
            </Button>
            <Button
              variant="outline"
              disabled={!list.data?.more}
              onClick={() => setPage((p) => p + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
