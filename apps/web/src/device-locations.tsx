import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MapPin, LocateFixed, Plus, Pencil, Trash2 } from 'lucide-react';
import type { Device } from '@eliza/contracts';
import { api, refresh } from './api';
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
export function DeviceLocationFields({
  device,
  onChange,
}: {
  device: Device;
  onChange: (device: Device) => void;
}) {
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
              'Add places here, then select Allowed store locations in a device’s access settings.',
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
      <p className="muted">
        {t(
          'New devices use their first location with a 250 m radius. Existing devices keep access until you enable a rule. Location permission and an accurate position are required.',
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
