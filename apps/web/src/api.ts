import { getDevicePosition, recentDevicePosition } from './device-position';
import type { DocumentErrorDetails } from '@eliza/contracts';
import { QueryClient, useQuery } from '@tanstack/react-query';
import type {
  Session,
  Product,
  ProductSummary,
  Movement,
  AuditEvent,
  Device,
  Employee,
} from '@eliza/contracts';
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public details?: DocumentErrorDetails,
    public code?: string,
  ) {
    super(message);
  }
}
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 15_000 } },
});
export const productCatalogUpdateKey = 'eliza:products-updated';
export async function apiResponse(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  headers: Record<string, string> = {},
): Promise<Response> {
  async function request(location?: string): Promise<Response> {
    try {
      return await fetch(`/api${path}`, {
        method,
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Eliza-Request': '1',
          ...headers,
          ...(location ? { 'X-Eliza-Location': location } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
    }
  }
  const known = recentDevicePosition();
  let response = await request(
    headers['X-Eliza-Location'] ?? (known ? JSON.stringify(known) : undefined),
  );
  const errorData = (res: Response) =>
    res
      .clone()
      .json()
      .catch(() => ({ message: 'The server returned an unexpected response.' }));
  let data = response.ok ? undefined : await errorData(response);
  if (!response.ok && data.code === 'DEVICE_LOCATION_REQUIRED') {
    try {
      const position = await getDevicePosition(true);
      response = await request(JSON.stringify(position));
      data = response.ok ? undefined : await errorData(response);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 0) throw cause;
      const error = new ApiError(
        (cause as Error).message,
        403,
        undefined,
        'DEVICE_LOCATION_DENIED',
      );
      window.dispatchEvent(new CustomEvent('eliza:location-blocked', { detail: error }));
      throw error;
    }
  }
  if (!response.ok) {
    const error = new ApiError(
      data.message ?? 'Request failed.',
      response.status,
      data.details,
      data.code,
    );
    if (String(data.code ?? '').startsWith('DEVICE_LOCATION_'))
      window.dispatchEvent(new CustomEvent('eliza:location-blocked', { detail: error }));
    if (path.startsWith('/pos/') && [401, 403].includes(response.status) && path !== '/pos/enter')
      void queryClient.invalidateQueries({ queryKey: ['pos-context'] });
    if (response.status === 401 && path !== '/auth/session' && path !== '/auth/login')
      void queryClient.invalidateQueries({ queryKey: ['session'] });
    throw error;
  }
  return response;
}
export async function api<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  headers: Record<string, string> = {},
): Promise<T> {
  return (await apiResponse(path, body, method, headers))
    .json()
    .catch(() => ({ message: 'The server returned an unexpected response.' }));
}

export const useSession = () =>
  useQuery({ queryKey: ['session'], queryFn: () => api<Session>('/auth/session') });
export const productList = () => api<ProductSummary[]>('/products?photos=ref');
export const useProducts = () => useQuery({ queryKey: ['products'], queryFn: productList });
/** One product with all its photos. Null when this store has no such product. */
export const useProduct = (id?: string) =>
  useQuery({
    queryKey: ['products', id],
    enabled: !!id,
    queryFn: () =>
      api<Product>('/products/' + encodeURIComponent(id!)).catch((error: unknown) => {
        if (error instanceof ApiError && [400, 404].includes(error.status)) return null;
        throw error;
      }),
  });
export const useMovements = () =>
  useQuery({ queryKey: ['movements'], queryFn: () => api<Movement[]>('/inventory/movements') });
export const useAudit = () =>
  useQuery({ queryKey: ['audit'], queryFn: () => api<AuditEvent[]>('/audit') });
export const useDevices = () =>
  useQuery({ queryKey: ['devices'], queryFn: () => api<Device[]>('/devices') });
export const useEmployees = () =>
  useQuery({ queryKey: ['employees'], queryFn: () => api<Employee[]>('/employees') });
export const refresh = () => queryClient.invalidateQueries();
