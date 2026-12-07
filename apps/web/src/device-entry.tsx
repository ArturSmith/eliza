import { useEffect, useState, type ReactNode, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Monitor,
  ShoppingCart,
  Tags,
  ScanLine,
  ArrowLeft,
  ArrowRight,
  MapPin,
  LocateFixed,
} from 'lucide-react';
import type { Device } from '@eliza/contracts';
import { api, queryClient } from './api';
import { BrandLogo } from './brand';
import { Field, ErrorMessage } from './forms';
import { Button } from './components/ui/button';
import { t, useLanguage, setLanguage, type Language } from './i18n';
import { getDevicePosition } from './device-position';
import './device-entry.css';
export type DeviceEnvironment = {
  type: Device['type'];
  registered: boolean;
  locationRequired: boolean;
  blocked?: boolean;
};
const environments = [
  {
    type: 'management',
    title: 'Management',
    description: 'Products, purchases, employees and finances.',
    icon: Monitor,
  },
  {
    type: 'pos',
    title: 'Checkout',
    description: 'Sales, payments and cashier shifts.',
    icon: ShoppingCart,
  },
  {
    type: 'price_tags',
    title: 'Price Tags',
    description: 'Scan products and print shelf labels.',
    icon: Tags,
  },
  {
    type: 'price_check',
    title: 'Price checker',
    description: 'Check product prices by barcode.',
    icon: ScanLine,
  },
] as const;
function Language() {
  const language = useLanguage();
  return (
    <select
      className="device-entry-language"
      aria-label={t('Language')}
      value={language}
      onChange={(e) => setLanguage(e.target.value as Language)}
    >
      <option value="en">English</option>
      <option value="ru">Русский</option>
    </select>
  );
}
export function DeviceEntry({ canRegister = false }: { canRegister?: boolean }) {
  useLanguage();
  const [selected, setSelected] = useState<Device['type']>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>();
  const chosen = environments.find((e) => e.type === selected);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const values = new FormData(event.currentTarget);
    try {
      const result = await api<{ path: string }>('/auth/login', {
        email: values.get('email'),
        password: values.get('password'),
        environment: selected,
      });
      queryClient.clear();
      window.location.assign(result.path);
    } catch (cause) {
      setError(cause);
      setBusy(false);
    }
  }
  return (
    <main className="device-entry">
      <header>
        <BrandLogo />
        <Language />
      </header>
      <section className="device-entry-content">
        {chosen ? (
          <>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setSelected(undefined);
                setError(undefined);
              }}
            >
              <ArrowLeft size={18} />
              {t('Choose another workspace')}
            </Button>
            <div className="icon-tile">
              <chosen.icon size={30} />
            </div>
            <h1>{t(chosen.title)}</h1>
            <p className="muted">
              {t(
                'A manager signs in once to connect this device. Its workspace will be remembered.',
              )}
            </p>
            <form onSubmit={submit}>
              <fieldset disabled={busy}>
                <Field label={t('Email address')}>
                  <input name="email" type="email" autoComplete="username" required />
                </Field>
                <Field label={t('Password')}>
                  <input name="password" type="password" autoComplete="current-password" required />
                </Field>
                <p className="notice">
                  <MapPin size={18} />
                  {t(
                    'Allow location access when asked. A shop-wide location rule applies to this connection too. Otherwise the device uses its first location (250 m).',
                  )}
                </p>
                {selected === 'pos' && (
                  <p className="muted">
                    {t('After connection, cashiers use their own PIN to open the register.')}
                  </p>
                )}
                <ErrorMessage error={error} />
                <Button className="full" disabled={busy}>
                  {busy ? t('Connecting device…') : t('Connect device')}
                  <ArrowRight size={18} />
                </Button>
              </fieldset>
            </form>
          </>
        ) : (
          <>
            <div className="eyebrow">{t('FIRST CONNECTION')}</div>
            <h1>{t('Choose this device’s workspace')}</h1>
            <p className="muted">
              {t(
                'Choose how this browser will be used. We will open this workspace on future visits.',
              )}
            </p>
            <div className="device-environment-grid">
              {environments.map((item) => (
                <button type="button" key={item.type} onClick={() => setSelected(item.type)}>
                  <span className="icon-tile">
                    <item.icon size={28} />
                  </span>
                  <strong>{t(item.title)}</strong>
                  <span>{t(item.description)}</span>
                  <ArrowRight size={20} />
                </button>
              ))}
            </div>
            {canRegister && (
              <a className="text-link" href="/register">
                {t('Create a store account')}
              </a>
            )}
          </>
        )}
      </section>
    </main>
  );
}
export function DeviceLocationBoundary({
  required,
  children,
}: {
  required: boolean;
  children: ReactNode;
}) {
  useLanguage();
  const [blocked, setBlocked] = useState<unknown>();
  const query = useQuery({
    queryKey: ['device-location-check'],
    enabled: required,
    retry: false,
    queryFn: async () => {
      const position = await getDevicePosition(true);
      const result = await api('/auth/location-check', undefined, 'GET', {
        'X-Eliza-Location': JSON.stringify(position),
      });
      setBlocked(undefined);
      return result;
    },
    refetchInterval: (q) => (q.state.error ? false : 30000),
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (!required) return;
    const listener = (event: Event) => {
      setBlocked((event as CustomEvent).detail);
    };
    window.addEventListener('eliza:location-blocked', listener);
    return () => window.removeEventListener('eliza:location-blocked', listener);
  }, [required]);
  if (!required) return <>{children}</>;
  if (query.error || blocked)
    return (
      <main className="device-entry device-location-blocked">
        <header>
          <BrandLogo />
          <Language />
        </header>
        <section className="device-entry-content">
          <div className="icon-tile">
            <MapPin size={30} />
          </div>
          <h1>{t('Device location check')}</h1>
          <ErrorMessage error={query.error ?? blocked} />
          <p className="muted">
            {t(
              'Return to an allowed place or ask a manager to review the shop’s location settings.',
            )}
          </p>
          <Button disabled={query.isFetching} onClick={() => void query.refetch()}>
            <LocateFixed size={18} />
            {t('Check location again')}
          </Button>
        </section>
      </main>
    );
  if (!query.data) return <div className="loading">{t('Checking device location…')}</div>;
  return <>{children}</>;
}
