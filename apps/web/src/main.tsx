import { DeviceEntry, DeviceLocationBoundary, type DeviceEnvironment } from './device-entry';
import { PhoneScannerProvider } from './phone-scanner';
import { PhoneScannerPage } from './phone-scanner-mobile';
import { QuickReceiptPage, QuickShortcutEditor } from './quick-receipts';
import { ShopNewsPage } from './shop-news';
import { LoyaltyPage } from './loyalty';
import { InventoryPage, InventoryAdjustmentPage } from './inventory-workspace';
import { ProductDetailsPage } from './product-details';
import { ReplenishmentPage } from './replenishment';
import { ShoppingListsPage } from './shopping-lists';
import { t, useLanguage } from './i18n';
import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  Outlet,
  Navigate,
  useLocation,
} from '@tanstack/react-router';
import { api, queryClient } from './api';
import {
  Shell,
  Overview,
  ProductsPage,
  InventoryHistoryPage,
  AuditPage,
  DevicesPage,
} from './pages';
import { applyTheme, initialTheme } from './theme';
import './theme.css';
import './styles.css';
import './pos.css';
applyTheme(initialTheme());
const PosPage = lazy(() => import('./pos').then((module) => ({ default: module.PosPage })));
function CheckoutRoute() {
  useLanguage();
  const environment = useQuery({
    queryKey: ['checkout-device-environment'],
    queryFn: () => api<{ type: string }>('/auth/device-environment'),
  });
  if (environment.isPending) return <div className="loading">{t('Opening register…')}</div>;
  if (environment.data?.type === 'management')
    return (
      <div className="connection-error">
        <p>{t('Assign this device to Checkout in Devices before opening the register.')}</p>
        <a href="/devices">{t('Devices')}</a>
      </div>
    );
  return (
    <Suspense fallback={<div className="loading">{t('Opening register…')}</div>}>
      <PosPage />
    </Suspense>
  );
}
import { StoreSettingsPage } from './store-settings';
import { StockCountsPage } from './stock-counts';
import {
  PurchasingEntry,
  SuppliersRedirect,
  SupplierDetailsPage,
  SupplierEditorPage,
  SupplierOfferPage,
  NewPurchasePage,
  PurchaseHistoryPage,
  PurchaseDetailsPage,
} from './purchasing-workspace';
import { AiAgentPage } from './ai-agent';
import { DigitalPurchasesPage } from './digital-purchases';
import { TeamManagementPage } from './team';
import { OwnerDashboardPage } from './owner-dashboard';
import { AccountingPage } from './accounting';
import { AuthEntryPage } from './auth-pages';
import { StoreLayoutPage } from './store-layout';
import { ActionCenterPage } from './action-center';
import { PriceTagsPage } from './price-tags';
import { PriceCheckPage } from './price-check';
import { PromotionsPage } from './promotions';
import { ManagementAccessPage } from './management-access';
import { ShiftsPage } from './reports';
import { ReceiptDetailPage } from './refunds';
function LegacyDocumentsRedirect() {
  React.useEffect(() => {
    const oldId = new URLSearchParams(window.location.search).get('id');
    window.location.replace('/ai' + (oldId ? '?document=' + encodeURIComponent(oldId) : ''));
  }, []);
  return null;
}
function Root() {
  useLanguage();
  const location = useLocation();
  const publicAuth =
    location.pathname === '/register' ||
    location.pathname === '/login' ||
    location.pathname === '/phone-scanner';
  const environment = useQuery({
    queryKey: ['device-environment'],
    queryFn: () => api<DeviceEnvironment>('/auth/device-environment'),
    enabled: location.pathname !== '/phone-scanner',
    refetchInterval: 30000,
  });
  const setup = useQuery({
    queryKey: ['setup'],
    queryFn: () => api<{ needsSetup: boolean; registrationEnabled: boolean }>('/auth/status'),
    enabled:
      !!environment.data &&
      !environment.data.registered &&
      location.pathname !== '/register' &&
      location.pathname !== '/phone-scanner',
  });

  React.useEffect(() => {
    if (
      location.pathname === '/register' ||
      location.pathname === '/phone-scanner' ||
      location.pathname === '/management-access'
    )
      return;
    if (location.pathname.startsWith('/pos/')) return;
    if (environment.data?.type === 'pos' && location.pathname !== '/pos')
      window.location.replace('/pos');
    if (environment.data?.type === 'price_tags' && location.pathname !== '/price-tags')
      window.location.replace('/price-tags');
    if (environment.data?.type === 'price_check' && location.pathname !== '/price-check')
      window.location.replace('/price-check');
  }, [environment.data?.type, location.pathname, publicAuth]);
  const exempt = location.pathname === '/register' || location.pathname === '/phone-scanner';
  if (!exempt && environment.isPending) return <div className="loading">{t('Loading…')}</div>;
  if (!exempt && environment.error)
    return (
      <div className="connection-error">
        <p>{t('Cannot reach the server. Check your connection and try again.')}</p>
        <button onClick={() => void environment.refetch()}>{t('Try again')}</button>
      </div>
    );
  if (!exempt && environment.data && !environment.data.registered) {
    if (setup.isPending) return <div className="loading">{t('Loading…')}</div>;
    if (setup.data && !setup.data.needsSetup)
      return <DeviceEntry canRegister={setup.data.registrationEnabled} />;
  }
  return (
    <DeviceLocationBoundary required={!exempt && !!environment.data?.locationRequired}>
      {publicAuth ||
      location.pathname === '/pos' ||
      location.pathname.startsWith('/pos/') ||
      location.pathname === '/price-tags' ||
      location.pathname === '/price-check' ||
      location.pathname === '/management-access' ? (
        <Outlet />
      ) : (
        <PhoneScannerProvider>
          <Shell />
        </PhoneScannerProvider>
      )}
    </DeviceLocationBoundary>
  );
}
const root = createRootRoute({
  component: Root,
  notFoundComponent: () => (
    <div className="empty">
      <h2>{t('Page not found')}</h2>
      <a href="/">{t('Return to overview')}</a>
    </div>
  ),
});
const routes = [
  createRoute({ getParentRoute: () => root, path: '/phone-scanner', component: PhoneScannerPage }),
  createRoute({ getParentRoute: () => root, path: '/loyalty', component: LoyaltyPage }),
  createRoute({ getParentRoute: () => root, path: '/shop-news', component: ShopNewsPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/register',
    component: () => <AuthEntryPage register />,
  }),
  createRoute({ getParentRoute: () => root, path: '/login', component: AuthEntryPage }),
  createRoute({ getParentRoute: () => root, path: '/replenishment', component: ReplenishmentPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/shopping-lists',
    component: ShoppingListsPage,
  }),
  createRoute({ getParentRoute: () => root, path: '/stock-counts', component: StockCountsPage }),
  createRoute({ getParentRoute: () => root, path: '/suppliers', component: SuppliersRedirect }),
  createRoute({ getParentRoute: () => root, path: '/purchases', component: PurchasingEntry }),
  createRoute({
    getParentRoute: () => root,
    path: '/purchases/quick-receive/new',
    component: () => <QuickShortcutEditor create />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/purchases/quick-receive/$id/edit',
    component: QuickShortcutEditor,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/purchases/quick-receive/$id',
    component: QuickReceiptPage,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/purchases/history',
    component: PurchaseHistoryPage,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/purchases/new',
    component: NewPurchasePage,
    validateSearch: (search: Record<string, unknown>): { document?: boolean } =>
      search.document ? { document: true } : {},
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/purchases/$id',
    component: PurchaseDetailsPage,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/suppliers/new',
    component: () => <SupplierEditorPage create />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/suppliers/$id',
    component: SupplierDetailsPage,
    validateSearch: (search: Record<string, unknown>): { tab?: 'history' } =>
      search.tab === 'history' ? { tab: 'history' } : {},
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/suppliers/$id/edit',
    component: SupplierEditorPage,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/suppliers/$id/order',
    component: NewPurchasePage,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/suppliers/$id/products/new',
    component: () => <SupplierOfferPage />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/suppliers/$id/products/$offerId/edit',
    component: () => <SupplierOfferPage edit />,
  }),
  ...(['edit', 'receive', 'payment', 'close', 'cancel', 'whatsapp'] as const).map((action) =>
    createRoute({
      getParentRoute: () => root,
      path: `/purchases/$id/${action}`,
      component: () => <PurchaseDetailsPage action={action} />,
    }),
  ),
  createRoute({
    getParentRoute: () => root,
    path: '/documents',
    component: LegacyDocumentsRedirect,
  }),
  createRoute({ getParentRoute: () => root, path: '/ai', component: AiAgentPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/digital-purchases',
    component: DigitalPurchasesPage,
  }),
  createRoute({ getParentRoute: () => root, path: '/pos', component: CheckoutRoute }),
  createRoute({
    getParentRoute: () => root,
    path: '/pos/receipts/$id',
    component: () => <ReceiptDetailPage checkout />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/pos/receipts/$id/refund',
    component: () => <ReceiptDetailPage checkout refund />,
  }),
  createRoute({ getParentRoute: () => root, path: '/price-tags', component: PriceTagsPage }),
  createRoute({ getParentRoute: () => root, path: '/price-check', component: PriceCheckPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/management-access',
    component: ManagementAccessPage,
  }),
  createRoute({ getParentRoute: () => root, path: '/analytics', component: OwnerDashboardPage }),
  createRoute({ getParentRoute: () => root, path: '/accounting', component: AccountingPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/accounting/expenses',
    component: () => <AccountingPage section="expenses" />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/accounting/sales',
    component: () => <AccountingPage section="sales" />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/accounting/receipts/$id',
    component: () => <ReceiptDetailPage checkout={false} />,
  }),
  createRoute({ getParentRoute: () => root, path: '/action-center', component: ActionCenterPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/sales',
    component: () => <Navigate to="/accounting/sales" replace />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/sales/receipts/$id',
    component: () => <ReceiptDetailPage checkout={false} />,
  }),
  createRoute({ getParentRoute: () => root, path: '/shifts', component: ShiftsPage }),
  createRoute({ getParentRoute: () => root, path: '/', component: Overview }),
  createRoute({ getParentRoute: () => root, path: '/products', component: ProductsPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/products/new',
    component: () => <ProductDetailsPage create />,
  }),
  createRoute({ getParentRoute: () => root, path: '/products/$id', component: ProductDetailsPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/products/$id/edit',
    component: () => <ProductDetailsPage edit />,
  }),
  createRoute({ getParentRoute: () => root, path: '/promotions', component: PromotionsPage }),
  createRoute({ getParentRoute: () => root, path: '/inventory', component: InventoryPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/inventory/add',
    component: () => <InventoryAdjustmentPage direction="add" />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/inventory/remove',
    component: () => <InventoryAdjustmentPage direction="remove" />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/inventory/history',
    component: InventoryHistoryPage,
  }),
  createRoute({ getParentRoute: () => root, path: '/audit', component: AuditPage }),
  createRoute({ getParentRoute: () => root, path: '/team', component: TeamManagementPage }),
  createRoute({ getParentRoute: () => root, path: '/devices', component: DevicesPage }),
  createRoute({ getParentRoute: () => root, path: '/settings', component: StoreSettingsPage }),
  createRoute({ getParentRoute: () => root, path: '/store-layout', component: StoreLayoutPage }),
  createRoute({
    getParentRoute: () => root,
    path: '/expenses',
    component: () => <Navigate to="/accounting/expenses" replace />,
  }),
];
const router = createRouter({ routeTree: root.addChildren(routes) });
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
);
