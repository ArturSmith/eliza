import { useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { api, queryClient, useSession } from './api';
import { Field, ErrorMessage } from './forms';
import { Button } from './components/ui/button';
import { Dialog } from './components/ui/dialog';
import { t, useLanguage } from './i18n';

export function StoreDeletion({ name, version }: { name: string; version: number }) {
  useLanguage();
  const session = useSession().data;
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);
  const [error, setError] = useState<unknown>();
  if (session?.user.role !== 'Owner' || !session.user.permissions.includes('settings.manage'))
    return null;
  async function download() {
    setExporting(true);
    setError(undefined);
    try {
      const data = await api('/store-profile/deletion-export');
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `eliza-store-${session!.store.id}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExported(true);
    } catch (cause) {
      setError(cause);
    } finally {
      setExporting(false);
    }
  }
  async function remove() {
    setBusy(true);
    setError(undefined);
    try {
      await api('/store-profile/delete', {
        storeId: session!.store.id,
        name: confirmation,
        version,
        password,
      });
      queryClient.clear();
      // Reload discards in-memory state and cached queries from the removed store.
      window.location.replace('/login?storeDeleted=1');
    } catch (cause) {
      setError(cause);
      setBusy(false);
    }
  }
  return (
    <section id="store-deletion" className="store-settings-section panel store-deletion">
      <header>
        <h2>{t('Delete store')}</h2>
        <p className="muted">
          {t('Permanently delete this store and its data. Only the owner can do this.')}
        </p>
      </header>
      <p>
        {t(
          'Products, stock, sales, purchases, finances, employees, devices, loyalty points and publications will be deleted. All store sessions will end. Other stores and customer app accounts will remain.',
        )}
      </p>
      <p className="muted">
        {t(
          'Download a copy before deleting. This file can be imported into a new empty store. Passwords and active sessions are not included.',
        )}
      </p>
      <div className="store-deletion-actions">
        <Button
          type="button"
          variant="outline"
          disabled={exporting || busy}
          onClick={() => void download()}
        >
          <Download size={18} />
          {exporting ? t('Preparing export…') : t('Download store data')}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={exporting || busy}
          onClick={() => {
            setError(undefined);
            setConfirmation('');
            setPassword('');
            setOpen(true);
          }}
        >
          <Trash2 size={18} />
          {t('Delete store')}
        </Button>
      </div>
      {exported && (
        <p className="muted" role="status">
          {t('Store data downloaded. Keep this file in a safe place.')}
        </p>
      )}
      {!open && <ErrorMessage error={error} />}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) {
            setOpen(value);
            setPassword('');
            setError(undefined);
          }
        }}
        title={t('Permanently delete store?')}
        description={t(
          'This cannot be undone. Your owner account and every employee account in this store will also be deleted.',
        )}
      >
        <form
          className="store-deletion-confirmation"
          onSubmit={(event) => {
            event.preventDefault();
            void remove();
          }}
        >
          <fieldset disabled={busy}>
            <Field label={t('Type the store name to confirm')} hint={name}>
              <input
                autoComplete="off"
                required
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </Field>
            <Field label={t('Your password')}>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <ErrorMessage error={error} />
            <div className="store-deletion-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  setPassword('');
                  setError(undefined);
                }}
              >
                {t('Cancel')}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={confirmation !== name || !password || exporting}
              >
                {busy ? t('Deleting store…') : t('Permanently delete store')}
              </Button>
            </div>
          </fieldset>
        </form>
      </Dialog>
    </section>
  );
}
