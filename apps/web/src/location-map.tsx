import { useEffect, useId, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin } from 'lucide-react';
import { Button } from './components/ui/button';
import { t, useLanguage } from './i18n';
import { recentDevicePosition } from './device-position';
import './location-map.css';
export type MapPoint = { latitude: number; longitude: number };
function valid(point?: MapPoint): point is MapPoint {
  return (
    !!point &&
    Number.isFinite(point.latitude) &&
    Number.isFinite(point.longitude) &&
    Math.abs(point.latitude) <= 90 &&
    Math.abs(point.longitude) <= 180
  );
}
export function LocationMap({
  point,
  initialCentre,
  radius,
  disabled = false,
  onChange,
}: {
  point?: MapPoint;
  initialCentre?: MapPoint;
  radius: number;
  disabled?: boolean;
  onChange: (point: MapPoint) => void;
}) {
  useLanguage();
  const helpId = useId();
  const canvas = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layers = useRef<{
    library: typeof Leaflet;
    marker?: Leaflet.Marker;
    circle?: Leaflet.Circle;
  } | null>(null);
  const state = useRef({ point, initialCentre, radius, disabled, onChange });
  state.current = { point, initialCentre, radius, disabled, onChange };
  const pickedOnMap = useRef(false);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [failed, setFailed] = useState(false);
  function select(latitude: number, longitude: number) {
    if (state.current.disabled) return;
    pickedOnMap.current = true;
    const wrapped = ((((longitude + 180) % 360) + 360) % 360) - 180;
    state.current.onChange({
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(wrapped.toFixed(6)),
    });
  }
  useEffect(() => {
    let disposed = false;
    let resize: ResizeObserver | undefined;
    void import('leaflet')
      .then((L) => {
        if (disposed || !canvas.current) return;
        const current = state.current;
        const centre = valid(current.point)
          ? current.point
          : valid(current.initialCentre)
            ? current.initialCentre
            : recentDevicePosition();
        const instance = L.map(canvas.current, {
          zoomControl: false,
          scrollWheelZoom: false,
          worldCopyJump: true,
          minZoom: 2,
          maxZoom: 19,
        }).setView(centre ? [centre.latitude, centre.longitude] : [20, 0], centre ? 15 : 2);
        map.current = instance;
        layers.current = { library: L };
        L.control.zoom({ zoomInTitle: t('Zoom in'), zoomOutTitle: t('Zoom out') }).addTo(instance);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
          // Tile requests identify the site, even when the page defaults to no-referrer.
          referrerPolicy: 'strict-origin-when-cross-origin',
        })
          .on('tileerror', () => {
            if (!disposed) setUnavailable(true);
          })
          .on('tileload', () => {
            if (!disposed) setUnavailable(false);
          })
          .addTo(instance);
        instance.on('click', (event: Leaflet.LeafletMouseEvent) =>
          select(event.latlng.lat, event.latlng.lng),
        );
        resize = new ResizeObserver(() => instance.invalidateSize({ pan: false }));
        resize.observe(canvas.current);
        instance.invalidateSize({ pan: false });
        setReady(true);
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
      resize?.disconnect();
      map.current?.remove();
      map.current = null;
      layers.current = null;
    };
  }, []);
  useEffect(() => {
    const instance = map.current,
      values = layers.current;
    if (!ready || !instance || !values) return;
    if (!valid(point)) {
      values.marker?.remove();
      values.circle?.remove();
      values.marker = undefined;
      values.circle = undefined;
      return;
    }
    const L = values.library,
      centre: Leaflet.LatLngTuple = [point.latitude, point.longitude];
    const metres = Number.isFinite(radius) ? Math.max(50, Math.min(5000, radius)) : 250;
    if (!values.marker) {
      values.marker = L.marker(centre, {
        icon: L.divIcon({
          className: 'location-map-marker',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        }),
        draggable: !disabled,
        title: t('Drag to change location'),
        alt: t('Selected location'),
      }).addTo(instance);
      values.marker.on('dragend', () => {
        const p = values.marker!.getLatLng();
        select(p.lat, p.lng);
      });
    } else values.marker.setLatLng(centre);
    if (disabled) values.marker.dragging?.disable();
    else values.marker.dragging?.enable();
    if (!values.circle)
      values.circle = L.circle(centre, {
        radius: metres,
        color: '#254f3c',
        weight: 2,
        fillColor: '#254f3c',
        fillOpacity: 0.15,
        interactive: false,
        className: 'location-map-radius',
      }).addTo(instance);
    else values.circle.setLatLng(centre).setRadius(metres);
    if (!pickedOnMap.current)
      instance.fitBounds(values.circle.getBounds(), {
        padding: [28, 28],
        maxZoom: 17,
        animate: false,
      });
    pickedOnMap.current = false;
  }, [ready, point?.latitude, point?.longitude, radius, disabled]);
  return (
    <div className="location-map-picker">
      <p className="muted" id={helpId}>
        {t(
          'Click the map or drag the marker to choose the allowed location. The circle shows the access radius.',
        )}
      </p>
      <div
        ref={canvas}
        className="location-map-canvas"
        role="region"
        aria-label={t('Choose location on map')}
        aria-describedby={helpId}
        aria-disabled={disabled}
        inert={disabled}
      />
      {(failed || unavailable) && (
        <p className="muted" role="status">
          {t(
            'The map could not be loaded. You can still enter coordinates manually or use your current location.',
          )}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={!ready || disabled}
        onClick={() => {
          const p = map.current?.getCenter();
          if (p) select(p.lat, p.lng);
        }}
      >
        <MapPin size={18} />
        {t('Use map centre')}
      </Button>
    </div>
  );
}
