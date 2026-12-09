import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Product, Supplier } from '@eliza/contracts';
import { documentPurchasePreview } from './document-purchase-preview';
import { documentInvoiceData } from './document-invoice-data';
import { api, useProducts } from './api';
import { DraftForm } from './purchasing';
import { ErrorMessage } from './forms';
import { t } from './i18n';
import type { DocumentRecord } from './scanned-documents';
import './document-invoice.css';

export function DocumentInvoiceEditor({ record }: { record: DocumentRecord }) {
  const products = useProducts();
  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api<Supplier[]>('/suppliers'),
  });
  if (products.error || suppliers.error)
    return <ErrorMessage error={products.error ?? suppliers.error} />;
  if (!products.data || !suppliers.data) return <p>{t('Loading…')}</p>;
  return (
    <InvoiceForm
      key={record.id + ':' + record.version}
      record={record}
      products={products.data}
      suppliers={suppliers.data}
    />
  );
}
function InvoiceForm({
  record,
  products,
  suppliers,
}: {
  record: DocumentRecord;
  products: Product[];
  suppliers: Supplier[];
}) {
  // Query invalidation must not replace edits already made in the chat.
  const [initialDocument] = useState(() => documentInvoiceData(record.edited, products, suppliers));
  const [created, setCreated] = useState('');
  const preview = documentPurchasePreview(record.edited);
  if (created)
    return (
      <section className="panel ai-invoice-created" role="status">
        <h2>{t('Invoice created')}</h2>
        <p>
          {t(
            'The invoice is saved as a draft. Confirm delivery separately to update stock and record payment.',
          )}
        </p>
        <a className="button button-primary" href={'/purchases/' + created}>
          {t('Open invoice')}
        </a>
      </section>
    );
  return (
    <section className="ai-purchase-editor" aria-label={t('Editable invoice')}>
      <h2>{t('Review invoice')}</h2>
      <p className="muted">
        {t(
          'Review the extracted details below. Missing information stays blank; fill it in before creating the invoice.',
        )}
      </p>
      {preview.supplierName && (
        <p>
          {t('Supplier on document')}: <strong>{preview.supplierName}</strong>
        </p>
      )}
      {record.edited.currency && (
        <p className="muted">
          {t('Document currency')}: {record.edited.currency}
        </p>
      )}
      {record.validation.warnings.map((warning, index) => (
        <p className="notice" key={index}>
          {warning}
        </p>
      ))}
      {preview.tooManyRows ? (
        <p className="notice">
          {t(
            'This document has more than 100 product rows. Split it before preparing a purchase order.',
          )}
        </p>
      ) : (
        <>
          {preview.rows.some((row) => row.derivedCost) && (
            <p className="notice">
              {t(
                'Some unit costs were estimated from line total divided by quantity. Check tax and costs against the original document before saving.',
              )}
            </p>
          )}
          <DraftForm fromDocument invoice initialDocument={initialDocument} done={setCreated} />
        </>
      )}
    </section>
  );
}
