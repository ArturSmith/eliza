import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiResponse } from './api';

type Props = {
  /** A list row refers to its photo; a product that was just created still carries it. */
  product?: { id: string; photo?: string; image?: string };
  fallback: ReactNode;
  /** Checkout signs in with a PIN, so it asks at its own address. */
  source?: '/products' | '/pos/products';
};

/**
 * The cover photo of a product, loaded once the product comes near the screen.
 * It is requested like any other data, not with a plain image address, because
 * the server may require the device location that only those requests carry.
 */
export function ProductPhoto({ product, fallback, source = '/products' }: Props) {
  const placeholder = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [url, setUrl] = useState('');
  const id = product?.id;
  const version = product?.photo;
  const file = useQuery({
    queryKey: ['product-photo', source, id, version],
    queryFn: async () => (await apiResponse(`${source}/${id}/photo?v=${version}`)).blob(),
    enabled: near && !!version,
    // This version of the photo never changes, so a general refresh skips it.
    staleTime: 'static',
    retry: 1,
  }).data;
  useEffect(() => {
    if (near || !version || !placeholder.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: '400px' },
    );
    observer.observe(placeholder.current);
    return () => observer.disconnect();
  }, [near, version]);
  useEffect(() => {
    if (!file) {
      setUrl('');
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  const shown = version ? url : product?.image;
  if (shown) return <img src={shown} alt="" />;
  return version ? (
    <span ref={placeholder} className="product-photo-placeholder">
      {fallback}
    </span>
  ) : (
    fallback
  );
}
