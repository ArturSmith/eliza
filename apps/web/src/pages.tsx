import { DeviceLocations, DeviceLocationFields, useStoreLocationPolicy } from './device-locations';
import { PhoneScannerDeviceCard } from './phone-scanner';
import { productDisplayName } from '@eliza/contracts';
import { ProductCatalogCard } from './product-catalog-card';
import { formatQuantity } from './quantity-format';
import { isFeatureVisible } from './advanced-features';
import { canOpenPromotions } from './promotions-access';
import { PageOnboarding } from './onboarding/PageOnboarding';
import { BrandLogo } from './brand';
import { countText, t, useLanguage, getLocale } from './i18n';
import { useState, type ReactNode } from 'react';
import { Link, Outlet, useLocation } from '@tanstack/react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Activity,
  FileText,
  Newspaper,
  Sparkles,
  Clock3,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  ChevronRight,
  ClipboardCheck,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Monitor,
  Package,
  PackagePlus,
  Plus,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Store,
  Tags,
  Truck,
  Users,
  X,
  Trash2,
  AlertTriangle,
  Menu,
} from 'lucide-react';
import type { ProductSummary, Permission, Device, Session, Movement } from '@eliza/contracts';
import { toScaled } from '@eliza/contracts';
import {
  api,
  ApiError,
  queryClient,
  refresh,
  useSession,
  useProducts,
  useAudit,
  useDevices,
} from './api';
import { AuthForm, AdjustmentForm, ErrorMessage, Field } from './forms';
import { StoreOverview } from './store-overview';
import { Button } from './components/ui/button';
import { Dialog } from './components/ui/dialog';
import { CameraBarcodeScanner } from './camera-barcode-scanner';
import { ProductBarcode } from './product-barcode';
import { ThemeSwitcher } from './theme';
const navGroups = [
  {
    label: 'Workspace',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard, permission: 'catalog.read' },
      { to: '/ai', label: 'Eliza AI', icon: Sparkles, permission: 'catalog.read' },
    ],
  },
  {
    label: 'Sales',
    items: [
      { to: '/analytics', label: 'Analytics', icon: Activity, permission: 'analytics.view' },
      {
        to: '/action-center',
        label: 'Action Center',
        icon: ListChecks,
        permission: 'analytics.view',
      },
      { to: '/loyalty', label: 'Loyalty program', icon: Users, permission: 'loyalty.manage' },
      { to: '/shop-news', label: 'Shop news', icon: Newspaper, permission: 'promotions.manage' },
      { to: '/shifts', label: 'Shifts', icon: Clock3, permission: 'sales.read' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { to: '/accounting', label: 'Accounting', icon: ScrollText, permission: 'analytics.margin' },
    ],
  },
  {
    label: 'Stock & purchasing',
    items: [
      { to: '/products', label: 'Products', icon: Package, permission: 'catalog.read' },
      { to: '/promotions', label: 'Promotions', icon: Tags, permission: 'promotions.manage' },
      { to: '/inventory', label: 'Inventory', icon: Boxes, permission: 'inventory.read' },
      {
        to: '/stock-counts',
        label: 'Stock counts',
        icon: ClipboardCheck,
        permission: 'inventory.read',
      },
      {
        to: '/shopping-lists',
        label: 'Shopping lists',
        icon: ListChecks,
        permission: 'purchases.read',
      },
      {
        to: '/replenishment',
        label: 'Replenishment',
        icon: PackagePlus,
        permission: 'purchases.read',
      },
      {
        to: '/purchases',
        label: 'Suppliers & purchases',
        icon: Truck,
        permission: 'purchases.read',
      },
      {
        to: '/digital-purchases',
        label: 'Digital purchases',
        icon: FileText,
        permission: 'purchases.read',
      },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/team', label: 'Team', icon: Users, permission: 'team.read' },
      { to: '/devices', label: 'Devices', icon: Monitor, permission: 'devices.manage' },
      { to: '/audit', label: 'Activity log', icon: ScrollText, permission: 'audit.read' },
      { to: '/settings', label: 'Store settings', icon: Settings, permission: 'settings.manage' },
      { to: '/store-layout', label: 'Store layout', icon: Store, permission: 'settings.manage' },
    ],
  },
] as const;
const nav = navGroups.flatMap((group) => [...group.items]);
function money(value: string | number | null, currency = 'NOK') {
  if (value === null) return '—';
  return new Intl.NumberFormat(getLocale(), { style: 'currency', currency }).format(Number(value));
}
function date(
  value: string,
  zone = queryClient.getQueryData<Session>(['session'])?.store.timezone ?? 'UTC',
) {
  return new Intl.DateTimeFormat(getLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: zone,
  }).format(new Date(value));
}
function calendarDate(value: string) {
  return new Intl.DateTimeFormat(getLocale(), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(value + 'T12:00:00Z'));
}
function useCan(permission: Permission) {
  return useSession().data?.user.permissions.includes(permission) ?? false;
}
function Badge({
  children,
  tone = 'green',
}: {
  children: ReactNode;
  tone?: 'green' | 'amber' | 'gray';
}) {
  useLanguage();
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  useLanguage();
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      {action}
    </div>
  );
}
function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  useLanguage();
  return (
    <div className="empty">
      <span className="icon-tile">
        <Package size={27} />
      </span>
      <h3>{title}</h3>
      <p className="muted">{description}</p>
      {action}
    </div>
  );
}
function Loading() {
  useLanguage();
  return (
    <div className="loading">
      <span className="loading-dot" />
      {t('Loading your store… ')}
    </div>
  );
}
export function Shell() {
  useLanguage();
  const status = useQuery({
    queryKey: ['setup'],
    queryFn: () => api<{ needsSetup: boolean; registrationEnabled: boolean }>('/auth/status'),
  });
  const session = useSession();
  const [mobile, setMobile] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const location = useLocation();
  const logout = useMutation({
    mutationFn: () => api('/auth/logout', {}),
    onSuccess: () => {
      queryClient.clear();
      window.location.assign('/');
    },
  });
  if (status.isPending || session.isPending) return <Loading />;
  if (status.error)
    return (
      <div className="connection-error">
        <Store size={40} />
        <h1>{t('Your store is temporarily unavailable')}</h1>
        <ErrorMessage error={status.error} />
        <Button onClick={() => void refresh()}>{t('Try again')}</Button>
      </div>
    );
  if (status.data?.needsSetup)
    return (
      <AuthForm
        setup
        registration={status.data.registrationEnabled}
        canRegister={status.data.registrationEnabled}
      />
    );
  if (session.error instanceof ApiError && session.error.status === 401)
    return <AuthForm setup={false} canRegister={status.data?.registrationEnabled} />;
  if (!session.data) {
    if (session.error instanceof ApiError && session.error.status === 401)
      return <AuthForm setup={false} canRegister={status.data?.registrationEnabled} />;
    return (
      <div className="connection-error">
        <ErrorMessage error={session.error} />
        <Button onClick={() => void refresh()}>{t('Try again')}</Button>
      </div>
    );
  }
  const { user, store } = session.data;
  const advancedHidden = !isFeatureVisible(location.pathname, store.advancedFeaturesEnabled);
  const canVisit = (item: { to: string; permission: Permission }) =>
    isFeatureVisible(item.to, store.advancedFeaturesEnabled) &&
    (item.to === '/accounting'
      ? user.permissions.includes('sales.read') ||
        user.permissions.includes('expenses.read') ||
        (user.permissions.includes('analytics.view') &&
          user.permissions.includes('analytics.margin') &&
          user.permissions.includes('expenses.read'))
      : item.to === '/promotions'
        ? canOpenPromotions(user.permissions)
        : item.to === '/purchases'
          ? user.permissions.includes('purchases.read') ||
            user.permissions.includes('suppliers.read') ||
            user.permissions.includes('purchases.quick_receive')
          : user.permissions.includes(item.permission));
  const current = nav.find(
    (n) =>
      n.to === location.pathname ||
      ((n.to === '/products' ||
        n.to === '/inventory' ||
        n.to === '/purchases' ||
        n.to === '/accounting') &&
        location.pathname.startsWith(n.to + '/')) ||
      (n.to === '/purchases' && location.pathname.startsWith('/suppliers')),
  );
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobile ? 'mobile-open' : ''}`}>
        <button
          className="mobile-close"
          aria-label={t('Close navigation')}
          onClick={() => setMobile(false)}
        >
          <X size={18} />
        </button>
        <Link to="/" className="brand">
          <BrandLogo />
        </Link>
        <div className="store-switch">
          <span className="store-avatar">{store.name.slice(0, 1)}</span>
          <div>
            <strong>{store.name}</strong>
            <small>{t('Store workspace')}</small>
          </div>
          <ShieldCheck size={17} />
        </div>
        <nav aria-label={t('Main navigation')}>
          {navGroups.map((group) => {
            const items = group.items.filter(canVisit);
            if (!items.length) return null;
            const expanded = !collapsedGroups.includes(group.label);
            const groupId = `nav-${group.label.toLowerCase().replace(/[^a-z]+/g, '-')}`;
            return (
              <div className="nav-group" key={group.label}>
                <button
                  type="button"
                  className="nav-caption nav-group-toggle"
                  aria-expanded={expanded}
                  aria-controls={groupId}
                  onClick={() =>
                    setCollapsedGroups((groups) =>
                      expanded
                        ? [...groups, group.label]
                        : groups.filter((label) => label !== group.label),
                    )
                  }
                >
                  {t(group.label)}
                  <ChevronRight size={13} className={expanded ? 'expanded' : ''} />
                </button>
                <div id={groupId} className="nav-group-links" hidden={!expanded}>
                  {items.map(({ to, label, icon: Icon }) => (
                    <Link
                      key={to}
                      to={to}
                      activeOptions={{
                        exact: !['/products', '/inventory', '/purchases'].includes(to),
                      }}
                      activeProps={{ className: 'nav-link active' }}
                      className={
                        to === '/purchases' && location.pathname.startsWith('/suppliers')
                          ? 'nav-link active'
                          : 'nav-link'
                      }
                      onClick={() => setMobile(false)}
                    >
                      <Icon size={19} />
                      {t(label)}
                      {to === current?.to && <span className="nav-dot" />}
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <span className="status-dot" />
          {t('Local workspace ')}
          <span>{t('v0.1')}</span>
        </div>
        <ThemeSwitcher />
      </aside>
      {mobile && (
        <button
          aria-label={t('Dismiss navigation')}
          className="mobile-backdrop"
          onClick={() => setMobile(false)}
        />
      )}
      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="mobile-toggle"
              aria-label={t('Open navigation')}
              onClick={() => setMobile(true)}
            >
              <Menu />
            </button>
            <Store size={16} />
            <span>{t('Workspace')}</span>
            <ChevronRight size={14} />
            <strong>{t(current?.label ?? 'Page')}</strong>
          </div>
          <div className="topbar-right">
            {!advancedHidden && (!current || canVisit(current)) && (
              <PageOnboarding storeId={store.id} employeeId={user.id} endpoint="/auth/onboarding" />
            )}
            <span className="local-badge">
              <span className="status-dot" />
              {t('Local server ')}
            </span>
            <span className="topbar-divider" />
            <span className="user-avatar">
              {user.name
                .split(' ')
                .map((n) => n[0])
                .slice(0, 2)
                .join('')}
            </span>
            <div className="user-info">
              <strong>{user.name}</strong>
              <small>{t(user.role)}</small>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('Sign out')}
              title={t('Sign out')}
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOut size={17} />
            </Button>
          </div>
        </header>
        <main data-tour-scope="management">
          <ErrorMessage error={logout.error} />
          {advancedHidden ? (
            <Empty
              title={t('Advanced features are turned off')}
              description={t('A manager can enable this section in Store settings.')}
              action={
                user.permissions.includes('settings.manage') ? (
                  <Link to="/settings" className="button button-primary">
                    {t('Open store settings')}
                  </Link>
                ) : undefined
              }
            />
          ) : current && !canVisit(current) ? (
            <Empty
              title={t('Access restricted')}
              description={t('Ask your store owner for access to this area.')}
            />
          ) : (
            <Outlet />
          )}
        </main>
        <footer>
          {t('Made for the everyday business of running a store.')}
          <span>{t('Eliza · Local edition')}</span>
        </footer>
      </div>
    </div>
  );
}
export function Overview() {
  return <StoreOverview />;
}
export function ProductsPage() {
  useLanguage();
  const query = useProducts();
  const session = useSession().data!;
  const canWrite = useCan('catalog.write');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All categories');
  const [stockFilter, setStockFilter] = useState('all');
  const [activityFilter, setActivityFilter] = useState('all');
  const [sort, setSort] = useState('newest');
  const [barcodeFor, setBarcodeFor] = useState<ProductSummary | null>(null);
  const rows = (query.data ?? [])
    .filter((p) => {
      const stock = toScaled(p.stock, 3);
      return (
        (category === 'All categories' || p.category === category) &&
        (activityFilter === 'all' || p.active === (activityFilter === 'active')) &&
        (stockFilter === 'all' ||
          (stockFilter === 'in_stock' && stock > 0n) ||
          (stockFilter === 'low' && stock > 0n && stock <= toScaled(p.minStock, 3)) ||
          (stockFilter === 'out' && stock <= 0n)) &&
        [p.name, p.brand ?? '', p.volume ?? '', p.sku, p.plu, ...p.barcodes].some((v) =>
          v.toLowerCase().includes(search.trim().toLowerCase()),
        )
      );
    })
    .sort((a, b) => {
      const byName = a.name.localeCompare(b.name, getLocale(), {
        numeric: true,
        sensitivity: 'base',
      });
      if (sort === 'name') return byName;
      if (sort === 'price_asc' || sort === 'price_desc') {
        // Products without a selling price stay last in either direction.
        if (a.price == null) return b.price == null ? byName : 1;
        if (b.price == null) return -1;
        const difference = toScaled(a.price, 2) - toScaled(b.price, 2);
        const order = difference < 0n ? -1 : difference > 0n ? 1 : 0;
        return (sort === 'price_asc' ? order : -order) || byName;
      }
      const byDate = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      return (sort === 'oldest' ? -byDate : byDate) || byName;
    });
  const filtersChanged =
    !!search ||
    category !== 'All categories' ||
    stockFilter !== 'all' ||
    activityFilter !== 'all' ||
    sort !== 'newest';
  function clearFilters() {
    setSearch('');
    setCategory('All categories');
    setStockFilter('all');
    setActivityFilter('all');
    setSort('newest');
  }
  return (
    <>
      <PageHeading
        eyebrow={t('YOUR CATALOG')}
        title={t('Products')}
        description={t('Every product has a barcode for scanning and printing.')}
        action={
          canWrite && (
            <Link to="/products/new" className="button button-primary">
              <Plus size={16} />
              {t('Add product')}
            </Link>
          )
        }
      />
      <section className="catalog-panel">
        <div className="table-toolbar panel catalog-toolbar">
          <div className="catalog-filter-controls">
            <div className="search-box">
              <Search size={18} />
              <input
                aria-label={t('Search products')}
                placeholder={t('Search name, barcode, SKU, or PLU…')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <CameraBarcodeScanner onScan={setSearch} />
            </div>
            <label className="catalog-filter">
              <span>{t('Category')}</span>
              <select
                aria-label={t('Filter category')}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="All categories">{t('All categories')}</option>
                {[...new Set(query.data?.map((p) => p.category))].sort().map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="catalog-filter">
              <span>{t('Stock status')}</span>
              <select
                aria-label={t('Stock status')}
                value={stockFilter}
                onChange={(e) => setStockFilter(e.target.value)}
              >
                <option value="all">{t('All stock levels')}</option>
                <option value="in_stock">{t('In stock')}</option>
                <option value="low">{t('Low stock')}</option>
                <option value="out">{t('Out of stock')}</option>
              </select>
            </label>
            <label className="catalog-filter">
              <span>{t('Product status')}</span>
              <select
                aria-label={t('Product status')}
                value={activityFilter}
                onChange={(e) => setActivityFilter(e.target.value)}
              >
                <option value="all">{t('All statuses')}</option>
                <option value="active">{t('Active')}</option>
                <option value="inactive">{t('Inactive')}</option>
              </select>
            </label>
            <label className="catalog-filter catalog-sort">
              <span>{t('Sort by')}</span>
              <select
                aria-label={t('Sort by')}
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="newest">{t('Newest first')}</option>
                <option value="oldest">{t('Oldest first')}</option>
                <option value="name">{t('Name: A–Z')}</option>
                <option value="price_asc">{t('Price: low to high')}</option>
                <option value="price_desc">{t('Price: high to low')}</option>
              </select>
            </label>
          </div>
          <div className="catalog-filter-summary">
            <span className="muted" role="status">
              {countText('products', rows.length)}
            </span>
            {filtersChanged && (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                {t('Clear filters')}
              </Button>
            )}
          </div>
        </div>
        <ErrorMessage error={query.error} />
        {query.isPending ? (
          <Loading />
        ) : rows.length ? (
          <div className="catalog-grid">
            {rows.map((p) => (
              <ProductCatalogCard
                key={p.id}
                product={p}
                currency={session.store.currency}
                onBarcode={() => setBarcodeFor(p)}
              />
            ))}
          </div>
        ) : (
          !query.error && (
            <Empty
              title={
                query.data?.length ? t('No matching products') : t('Your first product starts here')
              }
              description={
                query.data?.length
                  ? t('Try changing your search or filters.')
                  : t('Add an item with a name, price, and SKU. A barcode will be generated.')
              }
              action={
                canWrite && !query.data?.length ? (
                  <Link to="/products/new" className="button button-primary">
                    <Plus size={16} />
                    {t('Add product')}
                  </Link>
                ) : undefined
              }
            />
          )
        )}
      </section>
      <ProductBarcode product={barcodeFor} onClose={() => setBarcodeFor(null)} />
    </>
  );
}
export function InventoryHistoryPage() {
  useLanguage();
  const products = useProducts();
  const [movementFilters, setMovementFilters] = useState({
    search: '',
    productId: '',
    from: '',
    to: '',
  });
  const [movementPage, setMovementPage] = useState(1);
  const movements = useQuery<{ rows: Movement[]; total: number; page: number; pageSize: number }>({
    queryKey: ['movements', 'history', movementFilters, movementPage],
    queryFn: () =>
      api(
        '/inventory/movements/history?' +
          new URLSearchParams({ ...movementFilters, page: String(movementPage) }),
      ),
  });
  const filterMovements = (key: keyof typeof movementFilters, value: string) => {
    setMovementFilters((previous) => ({ ...previous, [key]: value }));
    setMovementPage(1);
  };
  const session = useSession();
  const [batchProductId, setBatchProductId] = useState('');
  const selectedBatchProductId = batchProductId || products.data?.[0]?.id || '';
  const batches = useQuery<{
    product: { id: string; name: string; stock: string };
    batches: {
      id: string;
      quantity: string;
      expiryDate: string | null;
      expired: boolean;
      unitCost: string | null;
      costSource: string | null;
    }[];
  }>({
    queryKey: ['inventory-batches', selectedBatchProductId],
    queryFn: () => api('/inventory/products/' + selectedBatchProductId + '/batches'),
    enabled: !!selectedBatchProductId,
  });
  return (
    <>
      <PageHeading
        eyebrow={t('EVERY CHANGE ACCOUNTED FOR')}
        title={t('Movement history')}
        description={t('A permanent record of what comes in and what goes out.')}
        action={
          <Link to="/inventory" className="button button-outline">
            {t('Back to inventory')}
          </Link>
        }
      />
      <div className="notice inventory-notice">
        <ShieldCheck size={20} />
        <div>
          <strong>{t('Stock changes have a history.')}</strong>
          <span>
            {t('Every adjustment records the person, device, reason, and resulting balance.')}
          </span>
        </div>
      </div>
      <section className="panel stock-batches-panel">
        <div className="panel-heading">
          <div>
            <h2>{t('Stock batches')}</h2>
            <p className="muted">{t('Check remaining quantity and expiry for each delivery.')}</p>
          </div>
        </div>
        <div className="stock-batches-controls">
          <Field label="Product">
            <select
              value={selectedBatchProductId}
              onChange={(event) => setBatchProductId(event.target.value)}
            >
              {(products.data ?? []).map((product) => (
                <option key={product.id} value={product.id}>
                  {productDisplayName(product)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <ErrorMessage error={batches.error} />
        {batches.isPending && selectedBatchProductId ? (
          <Loading />
        ) : batches.data?.batches.length ? (
          <div className="stock-batch-list">
            {batches.data.batches.map((batch) => (
              <div className="stock-batch-row" key={batch.id}>
                <strong>{formatQuantity(batch.quantity)}</strong>
                <span>
                  {'— '}
                  {batch.expiryDate
                    ? t('Expires on {value0}', { value0: calendarDate(batch.expiryDate) })
                    : t('Expiry date not recorded')}
                </span>
                {batch.unitCost !== null && (
                  <span className="muted">
                    {t('Purchase cost')}:{' '}
                    {money(batch.unitCost, session.data?.store.currency ?? 'USD')}
                    {batch.costSource === 'legacy_estimate' && (
                      <> · {t('Estimated historical cost')}</>
                    )}
                  </span>
                )}
                {batch.unitCost === null && batch.costSource === 'unknown' && (
                  <Badge tone="amber">{t('Cost is unknown')}</Badge>
                )}
                {batch.expired && <Badge tone="amber">{t('Expired')}</Badge>}
              </div>
            ))}
          </div>
        ) : (
          !batches.error && (
            <p className="muted stock-batches-empty">{t('No stock batches for this product.')}</p>
          )
        )}
      </section>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>{t('Stock movements')}</h2>
            <p className="muted">
              {t('Search the full stock history. Dates use your store’s timezone.')}
            </p>
          </div>
          <Badge tone="gray">
            {movements.data?.total ?? 0} {t(' records')}
          </Badge>
        </div>
        <div className="movement-filters">
          <Field label="Search movements">
            <input
              type="search"
              value={movementFilters.search}
              onChange={(e) => filterMovements('search', e.target.value)}
            />
          </Field>
          <Field label="Product">
            <select
              value={movementFilters.productId}
              onChange={(e) => filterMovements('productId', e.target.value)}
            >
              <option value="">{t('All products')}</option>
              {(products.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {productDisplayName(p)} · {p.sku}
                </option>
              ))}
            </select>
          </Field>
          <Field label="From">
            <input
              type="date"
              value={movementFilters.from}
              onChange={(e) => filterMovements('from', e.target.value)}
            />
          </Field>
          <Field label="To">
            <input
              type="date"
              value={movementFilters.to}
              min={movementFilters.from || undefined}
              onChange={(e) => filterMovements('to', e.target.value)}
            />
          </Field>
          <Button
            variant="outline"
            onClick={() => {
              setMovementFilters({ search: '', productId: '', from: '', to: '' });
              setMovementPage(1);
            }}
          >
            {t('Clear filters')}
          </Button>
        </div>
        <ErrorMessage error={products.error ?? movements.error} />
        {movements.isPending ? (
          <Loading />
        ) : movements.data?.rows.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{t('Product')}</th>
                  <th>{t('Change')}</th>
                  <th>{t('Balance after')}</th>
                  <th>{t('Reason')}</th>
                  <th>{t('Recorded by')}</th>
                  <th>{t('When')}</th>
                </tr>
              </thead>
              <tbody>
                {movements.data.rows.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <strong>{m.productName}</strong>
                      <small>{m.sku}</small>
                    </td>
                    <td>
                      <span
                        className={`quantity-change ${Number(m.quantity) > 0 ? 'positive' : 'negative'}`}
                      >
                        {Number(m.quantity) > 0 ? (
                          <ArrowDownLeft size={15} />
                        ) : (
                          <ArrowUpRight size={15} />
                        )}{' '}
                        {Number(m.quantity) > 0 ? '+' : ''}
                        {formatQuantity(m.quantity)}
                      </span>
                    </td>
                    <td>{formatQuantity(m.balance)}</td>
                    <td className="reason">
                      {t(m.reason)}
                      {m.notes && <small>{m.notes}</small>}
                    </td>
                    <td>
                      {m.actor}
                      <small>{m.device}</small>
                    </td>
                    <td>{date(m.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          !movements.error && (
            <Empty
              title={t('No matching movements')}
              description={t('Try another search or clear the filters.')}
            />
          )
        )}
        {movements.data && movements.data.total > 0 && (
          <div className="movement-pagination">
            <Button
              variant="outline"
              disabled={movementPage === 1 || movements.isFetching}
              onClick={() => setMovementPage((p) => p - 1)}
            >
              {t('Previous')}
            </Button>
            <span>
              {t('Page {page} of {pages}', {
                page: movementPage,
                pages: Math.max(1, Math.ceil(movements.data.total / movements.data.pageSize)),
              })}
            </span>
            <Button
              variant="outline"
              disabled={
                movementPage * movements.data.pageSize >= movements.data.total ||
                movements.isFetching
              }
              onClick={() => setMovementPage((p) => p + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        )}
      </section>
    </>
  );
}

export function AuditPage() {
  useLanguage();
  const query = useAudit();
  return (
    <>
      <PageHeading
        eyebrow={t('TRACEABILITY')}
        title={t('Activity log')}
        description={t('Who changed what, when, and from which device. Latest 100 events.')}
      />
      <section className="panel">
        <ErrorMessage error={query.error} />
        {query.isPending ? (
          <Loading />
        ) : query.data?.length ? (
          <div className="audit-list">
            {query.data.map((a) => (
              <div className="audit-row" key={a.id}>
                <span className="activity-icon">
                  <Activity size={18} />
                </span>
                <div>
                  <strong>{a.action}</strong>
                  <p className="muted">
                    {a.actor} · {a.device} · {date(a.createdAt)}
                  </p>
                  <details>
                    <summary>{t('View recorded details')}</summary>
                    <pre>{JSON.stringify(a.details, null, 2)}</pre>
                  </details>
                </div>
              </div>
            ))}
          </div>
        ) : (
          !query.error && (
            <Empty
              title={t('Your store history starts here')}
              description={t(
                'Product changes, inventory adjustments, and device events appear automatically.',
              )}
            />
          )
        )}
      </section>
    </>
  );
}
export function DevicesPage() {
  useLanguage();
  const locationPolicy = useStoreLocationPolicy();
  const query = useDevices();
  const session = useSession().data!;
  const [edit, setEdit] = useState<Device | null>(null);
  const [removeDevice, setRemoveDevice] = useState<Device | null>(null);
  const removal = useMutation({
    mutationFn: (id: string) => api(`/devices/${id}`, undefined, 'DELETE'),
    onSuccess: () => {
      if (removeDevice?.id === session.device.id) {
        window.location.assign('/');
        return;
      }
      void refresh();
      setRemoveDevice(null);
      setEdit(null);
    },
  });
  const mutation = useMutation({
    mutationFn: (body: Device) =>
      api(
        `/devices/${body.id}`,
        {
          name: body.name,
          active: body.active,
          type: body.type,
          locationMode: body.locationMode,
          locationRadius: body.locationRadius,
          locationVersion: body.locationVersion,
          ...(body.originLatitude !== null
            ? { origin: { latitude: body.originLatitude, longitude: body.originLongitude } }
            : {}),
        },
        'PATCH',
      ),
    onSuccess: () => {
      if (edit?.id === session.device.id && edit.type !== session.device.type) {
        window.location.assign(
          edit.type === 'price_tags'
            ? '/price-tags'
            : edit.type === 'price_check'
              ? '/price-check'
              : edit.type === 'pos'
                ? '/pos'
                : '/',
        );
        return;
      }
      void refresh();
      setEdit(null);
    },
  });
  const devices = query.data
    ?.slice()
    .sort((a, b) => Number(b.id === session.device.id) - Number(a.id === session.device.id));
  return (
    <>
      <PageHeading
        eyebrow={t('TRUSTED ACCESS')}
        title={t('Devices')}
        description={t(
          'Choose a workspace on a new browser and connect it with a manager account. Manage access and allowed locations here.',
        )}
      />
      <DeviceLocations />
      <ErrorMessage error={query.error} />
      <div className="device-grid">
        <PhoneScannerDeviceCard />
        {devices?.map((d) => (
          <section
            className={`panel device-card${d.id === session.device.id ? ' device-card-current' : ''}`}
            key={d.id}
          >
            <div className="device-card-top">
              <span className="icon-tile">
                <Monitor size={24} />
              </span>
              <Badge tone={d.active ? 'green' : 'gray'}>
                {d.active ? t('Registered') : t('Blocked')}
              </Badge>
            </div>
            <h2>{d.name}</h2>
            <p className="muted">
              {d.type === 'management'
                ? t('Management browser')
                : d.type === 'price_tags'
                  ? t('Price Tags')
                  : d.type === 'price_check'
                    ? t('Price checker')
                    : t('Checkout')}
              {d.id === session.device.id ? t(' · This device') : ''}
            </p>
            <p className="muted">
              {locationPolicy.data?.required
                ? t('Shop-wide location restriction')
                : d.locationMode === 'none'
                  ? t('No location restriction')
                  : d.locationMode === 'places'
                    ? t('Allowed store locations')
                    : `${t('First connection location')} · ${d.locationRadius} ${t('metres')}`}
            </p>
            <small>
              {t('Added ')}
              {date(d.createdAt)}
            </small>
            <Button
              variant="outline"
              onClick={() => {
                mutation.reset();
                setEdit(d);
              }}
            >
              {t('Manage device ')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                removal.reset();
                setRemoveDevice(d);
              }}
            >
              <Trash2 size={16} /> {t('Remove device')}
            </Button>
          </section>
        ))}
      </div>
      <Dialog
        open={!!edit}
        onOpenChange={(v) => !v && setEdit(null)}
        title={t('Manage device')}
        description={t(
          'Blocked devices lose access immediately. Blocking this browser will also sign you out.',
        )}
      >
        {edit && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              mutation.mutate(edit);
            }}
          >
            <Field label={t('Device name')}>
              <input
                value={edit.name}
                required
                maxLength={120}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </Field>
            <Field label={t('Access')}>
              <select
                value={String(edit.active)}
                onChange={(e) => setEdit({ ...edit, active: e.target.value === 'true' })}
              >
                <option value="true">{t('Registered')}</option>
                <option value="false">{t('Blocked')}</option>
              </select>
            </Field>
            <Field label={t('Device environment')}>
              <select
                value={edit.type}
                onChange={(e) => setEdit({ ...edit, type: e.target.value as Device['type'] })}
              >
                <option value="management">{t('Management')}</option>
                <option value="pos">{t('Checkout')}</option>
                <option value="price_tags">{t('Price Tags')}</option>
                <option value="price_check">{t('Price checker')}</option>
              </select>
            </Field>
            <DeviceLocationFields device={edit} onChange={setEdit} />
            <ErrorMessage error={mutation.error} />
            <div className="form-actions">
              <Button variant="outline" type="button" onClick={() => setEdit(null)}>
                {t('Cancel ')}
              </Button>
              <Button disabled={mutation.isPending}>{t('Save device')}</Button>
            </div>
          </form>
        )}
      </Dialog>
      <Dialog
        open={!!removeDevice}
        onOpenChange={(open) => {
          if (!open && !removal.isPending) setRemoveDevice(null);
        }}
        title={t('Remove device?')}
        description={t(
          'This device will lose access. Its sales and activity history will be kept. A manager can register this browser again by signing in.',
        )}
      >
        <ErrorMessage error={removal.error} />
        <div className="form-actions">
          <Button
            variant="outline"
            disabled={removal.isPending}
            onClick={() => setRemoveDevice(null)}
          >
            {t('Cancel')}
          </Button>
          <Button
            disabled={removal.isPending}
            onClick={() => removeDevice && removal.mutate(removeDevice.id)}
          >
            {t('Remove device')}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
export function SettingsPage() {
  useLanguage();
  const { store, user } = useSession().data!;
  return (
    <>
      <PageHeading
        eyebrow={t('STORE FOUNDATION')}
        title={t('Store settings')}
        description={t('The store details you established during setup.')}
      />
      <section className="panel settings-panel">
        <div className="panel-heading">
          <div>
            <h2>{t('Store profile')}</h2>
            <p className="muted">{t('Current configuration')}</p>
          </div>
          <Store size={23} />
        </div>
        <dl>
          <div>
            <dt>{t('Store name')}</dt>
            <dd>{store.name}</dd>
          </div>
          <div>
            <dt>{t('Currency')}</dt>
            <dd>{store.currency}</dd>
          </div>
          <div>
            <dt>{t('Time zone')}</dt>
            <dd>{store.timezone}</dd>
          </div>
          <div>
            <dt>{t('Owner')}</dt>
            <dd>{user.name}</dd>
          </div>
          <div>
            <dt>{t('Data storage')}</dt>
            <dd>{t('Local PostgreSQL')}</dd>
          </div>
        </dl>
      </section>
      <p className="muted footnote">
        {t(
          'Tax rules, receipt settings, and configuration editing will be added before checkout is enabled. ',
        )}
      </p>
    </>
  );
}
