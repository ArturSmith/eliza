import { useEffect, useRef, useState } from 'react';
import { Download, Upload, FileCheck2, CheckCircle2 } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { api, refresh, useSession } from './api';
import { ErrorMessage } from './forms';
import { Button } from './components/ui/button';
import { t, useLanguage } from './i18n';
import './store-transfer.css';
type Preview = {
  sourceName: string;
  targetName: string;
  targetStoreId: string;
  currency: string;
  exportedAt: string;
  products: number;
  suppliers: number;
  sales: number;
  purchases: number;
  employees: number;
  memberships: number;
  openShifts: number;
  totalRows: number;
  checksum: string;
};

export function StoreTransfer() {
  useLanguage();
  const session = useSession().data;
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLElement>(null);
  const previewRoot = useRef<HTMLDivElement>(null);
  const requestId = useRef(crypto.randomUUID());
  const [file, setFile] = useState<unknown>();
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState<'export' | 'preview' | 'import'>();
  const [error, setError] = useState<unknown>();
  const [done, setDone] = useState(
    () => new URLSearchParams(window.location.search).get('imported') === '1',
  );
  useEffect(() => {
    if (window.location.hash === '#store-data') root.current?.scrollIntoView({ block: 'start' });
  }, [session?.user.role]);
  useEffect(() => {
    if (preview) previewRoot.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [preview]);
  if (session?.user.role !== 'Owner' || !session.user.permissions.includes('settings.manage'))
    return null;
  async function download() {
    setBusy('export');
    setError(undefined);
    try {
      const data = await api('/store-transfer/export');
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `eliza-store-${session!.store.id}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(undefined);
    }
  }
  async function select(selected?: File) {
    setFile(undefined);
    setPreview(undefined);
    setError(undefined);
    setDone(false);
    window.history.replaceState(null, '', '/settings#store-data');
    if (!selected) return;
    setBusy('preview');
    try {
      if (selected.size > 50 * 1024 * 1024) throw new Error(t('Choose a store file up to 50 MB.'));
      let data: unknown;
      try {
        data = JSON.parse(await selected.text());
      } catch {
        throw new Error(t('Choose a valid Eliza store JSON file.'));
      }
      const result = await api<Preview>('/store-transfer/preview', data);
      setFile(data);
      setPreview(result);
      requestId.current = crypto.randomUUID();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(undefined);
      if (input.current) input.current.value = '';
    }
  }
  async function restore() {
    if (!preview || !file || busy) return;
    setBusy('import');
    setError(undefined);
    try {
      await api('/store-transfer/import', {
        requestId: requestId.current,
        targetStoreId: preview.targetStoreId,
        checksum: preview.checksum,
        file,
      });
      setFile(undefined);
      setPreview(undefined);
      setDone(true);
      window.history.replaceState(null, '', '/settings?imported=1#store-data');
      await refresh();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <section ref={root} id="store-data" className="store-settings-section panel store-transfer">
      <header>
        <h2>{t('Store data')}</h2>
        <p className="muted">
          {t('Download your store data at any time, or bring it into a new empty store.')}
        </p>
      </header>
      {done && (
        <div className="store-transfer-success" role="status">
          <CheckCircle2 size={26} />
          <div>
            <h3>{t('Store data imported')}</h3>
            <p>
              {t(
                'Your products and history are ready. Your owner login is unchanged. Set up staff access and reconnect devices when needed.',
              )}
            </p>
          </div>
          <Link className="button button-outline" to="/products">
            {t('Open products')}
          </Link>
        </div>
      )}
      {
        <>
          <div className="store-transfer-options">
            <div>
              <Download size={24} />
              <h3>{t('Download store data')}</h3>
              <p className="muted">
                {t(
                  'Products, stock batches, purchases, sales, finances and loyalty history in one file. Downloading changes nothing in this store.',
                )}
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={!!busy}
                onClick={() => void download()}
              >
                {busy === 'export' ? t('Preparing export…') : t('Download file')}
              </Button>
            </div>
            <div>
              <Upload size={24} />
              <h3>{t('Import into this store')}</h3>
              <p className="muted">
                {t(
                  'Choose an Eliza store file. We will check it and show what will be imported before you confirm. Available only in a new empty store.',
                )}
              </p>
              <input
                ref={input}
                type="file"
                accept=".json,application/json"
                className="store-transfer-file"
                aria-label={t('Eliza store file')}
                disabled={!!busy}
                onChange={(event) => void select(event.target.files?.[0])}
              />
              <Button
                type="button"
                variant="outline"
                disabled={!!busy}
                onClick={() => input.current?.click()}
              >
                {busy === 'preview' ? t('Checking file…') : t('Choose file')}
              </Button>
              <small className="muted">{t('JSON file, up to 50 MB')}</small>
            </div>
          </div>
          {preview && (
            <div
              ref={previewRoot}
              role="region"
              className="store-transfer-preview"
              aria-label={t('Import preview')}
            >
              <div className="store-transfer-preview-heading">
                <FileCheck2 size={24} />
                <h3>{t('Ready to import')}</h3>
              </div>
              <p>
                {t('From {source} into {target}', {
                  source: preview.sourceName,
                  target: preview.targetName,
                })}
              </p>
              <dl>
                {(
                  [
                    ['Products', preview.products],
                    ['Suppliers', preview.suppliers],
                    ['Sales', preview.sales],
                    ['Purchases', preview.purchases],
                    ['Employees', preview.employees],
                    ['Loyalty members', preview.memberships],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt>{t(label)}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="muted">
                {t(
                  'The new store name and owner login will stay. Currency and time zone will come from the file. Staff logins, PINs, QR access and device connections must be set up again.',
                )}
              </p>
              <p className="muted">
                {t('File currency: {currency}', { currency: preview.currency })}
              </p>
              {preview.openShifts > 0 && (
                <p className="notice">
                  {t(
                    'The file includes {count} open shifts. Review and close them in Shifts after importing.',
                    { count: preview.openShifts },
                  )}
                </p>
              )}
              <div className="store-deletion-actions">
                <Button type="button" disabled={!!busy} onClick={() => void restore()}>
                  {busy === 'import' ? t('Importing data…') : t('Import data')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!!busy}
                  onClick={() => {
                    setFile(undefined);
                    setPreview(undefined);
                  }}
                >
                  {t('Cancel')}
                </Button>
              </div>
            </div>
          )}
        </>
      }
      <ErrorMessage error={error} />
      <p className="store-transfer-note muted">
        {t(
          'Keep the file private: it contains business and staff data. Passwords, PINs and active sessions are not included.',
        )}
      </p>
    </section>
  );
}
