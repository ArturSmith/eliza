import { LocationMap } from './location-map';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MapPin, LocateFixed, Plus, Pencil, Trash2 } from 'lucide-react';
import type { Device } from '@eliza/contracts';
import { api, queryClient, refresh, useDevices, useSession } from './api';
import { getDevicePosition } from './device-position';
import { t, useLanguage } from './i18n';
import { Button } from './components/ui/button';
import { Dialog } from './components/ui/dialog';
import { ErrorMessage, Field } from './forms';
import './device-entry.css';
type Place = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radius: number;
  version: number;
};
type StoreLocationPolicy = { required: boolean; version: number };
export const useStoreLocationPolicy = () =>
  useQuery({
    queryKey: ['store-location-policy'],
    queryFn: () => api<StoreLocationPolicy>('/device-locations/policy'),
  });
export function DeviceLocationFields({
  device,
  onChange,
}: {
  device: Device;
  onChange: (device: Device) => void;
}) {
  const policy = useStoreLocationPolicy();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  async function capture() {
    setBusy(true);
    setError(undefined);
    try {
      const p = await getDevicePosition(true);
      if (active.current)
        onChange({ ...device, originLatitude: p.latitude, originLongitude: p.longitude });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  if (policy.isPending) return <p className="muted">{t('Loading…')}</p>;
  if (policy.error) return <ErrorMessage error={policy.error} />;
  if (policy.data?.required)
    return (
      <section className="device-location-settings">
        <h3>{t('Shop-wide location restriction')}</h3>
        <p className="muted">
          {t(
            'This device follows the shop’s allowed locations. Individual device rules are not used while the shop-wide restriction is enabled.',
          )}
        </p>
      </section>
    );
  return (
    <section className="device-location-settings">
      <h3>{t('Location access')}</h3>
      <Field label={t('Allowed area')}>
        <select
          value={device.locationMode}
          onChange={(e) =>
            onChange({ ...device, locationMode: e.target.value as Device['locationMode'] })
          }
        >
          <option value="none">{t('No location restriction')}</option>
          <option value="origin">{t('First connection location')}</option>
          <option value="places">{t('Allowed store locations')}</option>
        </select>
      </Field>
      {device.locationMode === 'origin' && (
        <>
          <Field label={t('Radius, metres')}>
            <input
              type="number"
              required
              min={50}
              max={5000}
              step={1}
              value={device.locationRadius}
              onChange={(e) => onChange({ ...device, locationRadius: Number(e.target.value) })}
            />
          </Field>
          <p className="muted">
            {device.originLatitude === null
              ? t('No location saved yet.')
              : `${t('Saved location')}: ${device.originLatitude.toFixed(5)}, ${device.originLongitude!.toFixed(5)}`}
          </p>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void capture()}>
            <LocateFixed size={18} />
            {busy ? t('Checking device location…') : t('Use current location')}
          </Button>
          <p className="muted">
            {t(
              'This uses the location of the browser you are using now, even when editing another device.',
            )}
          </p>
          <LocationMap
            point={
              device.originLatitude !== null && device.originLongitude !== null
                ? { latitude: device.originLatitude, longitude: device.originLongitude }
                : undefined
            }
            radius={device.locationRadius}
            disabled={busy}
            onChange={(p) =>
              onChange({ ...device, originLatitude: p.latitude, originLongitude: p.longitude })
            }
          />
        </>
      )}
      {device.locationMode === 'places' && (
        <p className="muted">
          {t('This device can work at any allowed store location listed below.')}
        </p>
      )}
      <ErrorMessage error={error} />
    </section>
  );
}
export function DeviceLocations() {
  useLanguage();
  const session = useSession().data;
  const devices = useDevices();
  const thisDevice = devices.data?.find((d) => d.id === session?.device.id);
  const deviceCentre =
    thisDevice?.originLatitude != null && thisDevice.originLongitude != null
      ? { latitude: thisDevice.originLatitude, longitude: thisDevice.originLongitude }
      : undefined;
  const policy = useStoreLocationPolicy();
  const changePolicy = useMutation({
    mutationFn: async (required: boolean) => {
      const headers: Record<string, string> = required
        ? { 'X-Eliza-Location': JSON.stringify(await getDevicePosition(true)) }
        : {};
      return api<StoreLocationPolicy>(
        '/device-locations/policy',
        { required, version: policy.data!.version },
        'PATCH',
        headers,
      );
    },
    onSuccess: (value) => {
      queryClient.setQueryData(['store-location-policy'], value);
      void refresh();
    },
  });
  const list = useQuery({
    queryKey: ['device-locations'],
    queryFn: () => api<Place[]>('/device-locations'),
  });
  const [draft, setDraft] = useState<Partial<Place> | null>(null);
  const [remove, setRemove] = useState<Place | null>(null);
  const [captureError, setCaptureError] = useState<unknown>();
  const [locating, setLocating] = useState(false);
  const save = useMutation({
    mutationFn: (place: Partial<Place>) =>
      api(
        `/device-locations${place.id ? '/' + place.id : ''}`,
        {
          name: place.name,
          latitude: place.latitude,
          longitude: place.longitude,
          radius: place.radius,
          ...(place.id ? { version: place.version } : {}),
        },
        place.id ? 'PATCH' : 'POST',
      ),
    onSuccess: () => {
      setDraft(null);
      void refresh();
    },
  });
  const deletion = useMutation({
    mutationFn: (id: string) => api('/device-locations/' + id, undefined, 'DELETE'),
    onSuccess: () => {
      setRemove(null);
      void refresh();
    },
  });
  async function capture() {
    setLocating(true);
    setCaptureError(undefined);
    try {
      const p = await getDevicePosition(true);
      setDraft((d) => (d ? { ...d, latitude: p.latitude, longitude: p.longitude } : d));
    } catch (e) {
      setCaptureError(e);
    } finally {
      setLocating(false);
    }
  }
  return (
    <section className="panel device-allowed-places">
      <div className="panel-heading">
        <div>
          <h2>{t('Allowed store locations')}</h2>
          <p className="muted">
            {t(
              'Set the shop’s latitude, longitude and allowed radius below. Enable the shop-wide restriction to apply it to all employee workspaces and new devices.',
            )}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => {
            save.reset();
            setCaptureError(undefined);
            setDraft({ name: '', radius: 250 });
          }}
        >
          <Plus size={18} />
          {t('Add location')}
        </Button>
      </div>
      <div className="device-store-policy">
        <div>
          <h3>{t('Shop-wide location restriction')}</h3>
          <p className="muted">
            {policy.isPending
              ? t('Loading…')
              : policy.data?.required
                ? t(
                    'Enabled for everyone: managers, cashiers and every new device. Individual device rules are replaced by the shop rule.',
                  )
                : t('Disabled. Access currently follows individual device rules.')}
          </p>
        </div>
        {policy.data && (
          <Button
            variant={policy.data.required ? 'outline' : 'default'}
            disabled={changePolicy.isPending || (!policy.data.required && !list.data?.length)}
            onClick={() => changePolicy.mutate(!policy.data!.required)}
          >
            {t(
              changePolicy.isPending
                ? 'Saving…'
                : policy.data.required
                  ? 'Disable shop restriction'
                  : 'Restrict all shop access',
            )}
          </Button>
        )}
        <ErrorMessage error={policy.error ?? changePolicy.error} />
      </div>
      <p className="muted">
        {t(
          policy.data?.required
            ? 'Changes to allowed places apply to every device immediately, including this browser. Keep at least one accessible place.'
            : 'To enable this rule, add an allowed place and be inside its radius. Afterwards sign-in and work in this shop require an accurate location, including in a new browser.',
        )}
      </p>
      <ErrorMessage error={list.error} />
      {list.isPending ? (
        <p>{t('Loading…')}</p>
      ) : !list.data?.length ? (
        <p className="muted">{t('No allowed locations added yet.')}</p>
      ) : (
        <div className="device-place-list">
          {list.data.map((p) => (
            <article key={p.id}>
              <MapPin size={22} />
              <div>
                <strong>{p.name}</strong>
                <small>
                  {p.latitude.toFixed(5)}, {p.longitude.toFixed(5)} · {p.radius} {t('metres')}
                </small>
              </div>
              <Button
                variant="ghost"
                aria-label={`${t('Edit')} ${p.name}`}
                onClick={() => {
                  save.reset();
                  setCaptureError(undefined);
                  setDraft(p);
                }}
              >
                <Pencil size={18} />
              </Button>
              <Button
                variant="ghost"
                aria-label={`${t('Remove')} ${p.name}`}
                onClick={() => {
                  deletion.reset();
                  setRemove(p);
                }}
              >
                <Trash2 size={18} />
              </Button>
            </article>
          ))}
        </div>
      )}
      <Dialog
        open={draft !== null}
        onOpenChange={(open) => {
          if (!open && !save.isPending && !locating) setDraft(null);
        }}
        title={t(draft?.id ? 'Edit location' : 'Add location')}
        wide
        description={t('Choose the centre and radius of an area where devices may be used.')}
      >
        {draft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(draft);
            }}
          >
            <fieldset className="device-location-fieldset" disabled={save.isPending || locating}>
              <Field label={t('Location name')}>
                <input
                  required
                  maxLength={120}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </Field>
              <Button type="button" variant="outline" onClick={() => void capture()}>
                <LocateFixed size={18} />
                {locating ? t('Checking device location…') : t('Use current location')}
              </Button>
              <LocationMap
                point={
                  draft.latitude !== undefined && draft.longitude !== undefined
                    ? { latitude: draft.latitude, longitude: draft.longitude }
                    : undefined
                }
                initialCentre={list.data?.[0] ?? deviceCentre}
                radius={draft.radius ?? 250}
                disabled={save.isPending || locating}
                onChange={(p) => setDraft((d) => (d ? { ...d, ...p } : d))}
              />
              <div className="device-coordinate-grid">
                <Field label={t('Latitude')}>
                  <input
                    type="number"
                    required
                    step="any"
                    min={-90}
                    max={90}
                    value={draft.latitude ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        latitude: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                  />
                </Field>
                <Field label={t('Longitude')}>
                  <input
                    type="number"
                    required
                    step="any"
                    min={-180}
                    max={180}
                    value={draft.longitude ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        longitude: e.target.value === '' ? undefined : Number(e.target.value),
                      })
                    }
                  />
                </Field>
              </div>
              <Field label={t('Radius, metres')}>
                <input
                  type="number"
                  required
                  min={50}
                  max={5000}
                  step={1}
                  value={draft.radius}
                  onChange={(e) => setDraft({ ...draft, radius: Number(e.target.value) })}
                />
              </Field>
              <p className="muted">
                {t(
                  'For precise location, enable location services and browser permission. The entire accuracy radius must fit inside the allowed area.',
                )}
              </p>
              <ErrorMessage error={captureError ?? save.error} />
              <div className="form-actions">
                <Button type="button" variant="outline" onClick={() => setDraft(null)}>
                  {t('Cancel')}
                </Button>
                <Button disabled={save.isPending || locating}>{t('Save')}</Button>
              </div>
            </fieldset>
          </form>
        )}
      </Dialog>
      <Dialog
        open={!!remove}
        onOpenChange={(open) => !open && !deletion.isPending && setRemove(null)}
        title={t('Remove location?')}
        description={remove?.name ?? ''}
      >
        <p>{t('Devices using allowed store locations will no longer be allowed here.')}</p>
        <ErrorMessage error={deletion.error} />
        <div className="form-actions">
          <Button variant="outline" disabled={deletion.isPending} onClick={() => setRemove(null)}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={deletion.isPending}
            onClick={() => remove && deletion.mutate(remove.id)}
          >
            {t('Remove')}
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
