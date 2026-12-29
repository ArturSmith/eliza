import { ProductAdditionalInformation, ProductStatusIndicator } from './product-information';
import { ProductTermField } from './product-term-field';
import { ProductSizeField } from './product-size-field';
import { useProductOptions } from './product-options';
import { productDisplayName } from '@eliza/contracts';
import {
  stockQuantity,
  stockReasons,
  stockReasonLabels,
  type StockDirection,
  type StockAdjustmentResult,
} from './stock-adjustment';
import { formatQuantity, quantityInputValue } from './quantity-format';
import { BrandLogo } from './brand';
import { t, useLanguage, translateError } from './i18n';
import {
  useState,
  useId,
  useRef,
  useEffect,
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus, ArrowRight, Store, PackagePlus, ChevronDown } from 'lucide-react';
import {
  productSchema,
  productSku,
  toScaled,
  setupSchema,
  adjustmentSchema,
  type Product,
  type ProductSummary,
  type AdjustmentInput,
  units,
} from '@eliza/contracts';
import { api, productCatalogUpdateKey, queryClient, refresh, useSession } from './api';
import { Button } from './components/ui/button';
import { Dialog } from './components/ui/dialog';
import { prepareProductImage } from './product-image';
import { BarcodeLookup } from './barcode-lookup';
import { CameraBarcodeScanner } from './camera-barcode-scanner';
import { formatMoney } from './receipts';
export function ErrorMessage({ error }: { error: unknown }) {
  useLanguage();
  return error ? (
    <p className="error" role="alert">
      {translateError(error instanceof Error ? error.message : String(error))}
    </p>
  ) : null;
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  useLanguage();
  const id = useId();
  return (
    <label className="field">
      <span id={`${id}-label`}>{t(label)}</span>
      {Children.map(children, (child) =>
        isValidElement(child) &&
        ['input', 'select', 'textarea', 'output'].includes(String(child.type))
          ? cloneElement(child as ReactElement<Record<string, unknown>>, {
              'aria-labelledby': `${id}-label`,
              'aria-describedby': hint ? `${id}-hint` : undefined,
            })
          : child,
      )}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </label>
  );
}
function values(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget));
}
export function AuthForm({
  setup,
  registration = false,
  canRegister = false,
}: {
  setup: boolean;
  registration?: boolean;
  canRegister?: boolean;
}) {
  useLanguage();
  const [setupToken, setSetupToken] = useState('');
  const [importAfterCreation, setImportAfterCreation] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const mutation = useMutation({
    mutationFn: (body: unknown) =>
      api(
        `/auth/${registration ? 'register' : setup ? 'setup' : 'login'}`,
        body,
        'POST',
        setup && !registration ? { 'X-Eliza-Setup-Token': setupToken } : {},
      ),
    onSuccess: () => {
      queryClient.clear();
      window.location.assign(setup && importAfterCreation ? '/settings?import=1#store-data' : '/');
    },
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    setError(null);
    const data = values(e);
    if (setup) {
      const result = setupSchema.safeParse(data);
      if (!result.success) {
        setError(result.error.issues.map((i) => i.message).join('. '));
        return;
      }
      mutation.mutate(result.data);
    } else mutation.mutate(data);
  }
  return (
    <div className="auth-layout">
      <section className="auth-story">
        <div className="brand">
          <BrandLogo />
        </div>
        <div>
          <span className="eyebrow">{t('MADE FOR YOUR EVERYDAY')}</span>
          <h1>
            {t('A little less admin. ')}
            <br />
            {t('A lot more store. ')}
          </h1>
          <p>
            {t('Your products, your stock, your people. ')}
            <br />
            {t('One clear place to bring it all together. ')}
          </p>
          <div className="auth-illustration">
            <div className="shelf">
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
            <div className="shelf lower">
              <span />
              <span />
              <span />
              <span />
            </div>
            <span className="illustration-label">{t('Good things in store.')}</span>
          </div>
        </div>
        <small>{t('Your store. Your workspace.')}</small>
      </section>
      <section className="auth-panel">
        <div className="auth-card">
          <div className="icon-tile">
            <Store size={25} />
          </div>
          <h2>{setup ? t('Let’s open your store') : t('Welcome back')}</h2>
          <p className="muted">
            {setup ? t('Create your store owner account.') : t('Sign in to your store workspace.')}
          </p>
          {new URLSearchParams(window.location.search).get('storeDeleted') === '1' && (
            <p className="notice" role="status">{t('The store and its data have been deleted.')}</p>
          )}
          <form onSubmit={submit}>
            {setup && (
              <>
                {!registration && (
                  <Field
                    label={t('Setup token')}
                    hint={t(
                      'For a hosted installation, enter the token supplied by your administrator. Leave blank for local development.',
                    )}
                  >
                    <input
                      type="password"
                      value={setupToken}
                      onChange={(event) => setSetupToken(event.target.value)}
                      autoComplete="off"
                    />
                  </Field>
                )}
                <Field label={t('Store name')}>
                  <input
                    name="storeName"
                    required
                    maxLength={120}
                    placeholder={t('e.g. Eliza Market')}
                    autoFocus
                  />
                </Field>
                <Field label={t('Your name')}>
                  <input
                    name="ownerName"
                    autoComplete="name"
                    required
                    maxLength={120}
                    placeholder={t('Store owner')}
                  />
                </Field>
              </>
            )}
            <Field label={t('Email address')}>
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
                placeholder={t('you@yourstore.com')}
              />
            </Field>
            <Field
              label={t('Password')}
              hint={
                setup
                  ? registration
                    ? t('At least 12 characters. Use a unique password for your store account.')
                    : t('At least 12 characters. This account is created on your local server.')
                  : undefined
              }
            >
              <input
                name="password"
                type="password"
                autoComplete={setup ? 'new-password' : 'current-password'}
                required
                minLength={setup ? 12 : 1}
                maxLength={128}
              />
            </Field>
            {setup && (
              <div className="form-grid">
                <Field label={t('Currency')}>
                  <select name="currency" defaultValue="NOK">
                    {['NOK', 'EUR', 'USD', 'GBP', 'SEK', 'DKK', 'RUB'].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </Field>
                <Field label={t('Time zone')}>
                  <input name="timezone" required defaultValue="Europe/Oslo" />
                </Field>
              </div>
            )}
            {setup && (
              <label className="auth-import-option">
                <input type="checkbox" checked={importAfterCreation} onChange={event => setImportAfterCreation(event.target.checked)} />
                <span>{t('Import data from another Eliza store after creation')}</span>
              </label>
            )}
            <ErrorMessage error={error ?? mutation.error} />
            <Button disabled={mutation.isPending} className="full">
              {mutation.isPending ? t('Please wait…') : setup ? t('Create my store') : t('Sign in')}
              <ArrowRight size={17} />
            </Button>
          </form>
          {(registration || canRegister) && (
            <p className="auth-foot">
              <a className="text-link" href={setup ? '/login' : '/register'}>
                {setup ? t('Already have an account? Sign in') : t('Create a store account')}
              </a>
            </p>
          )}
          <p className="auth-foot">
            {setup
              ? t('You can start adding products right away.')
              : t('Forgot your password? Local account recovery is not available yet.')}
          </p>
        </div>
      </section>
    </div>
  );
}
export function ProductForm({
  onDone,
  initial,
  prefill,
  onCreated,
  currency,
  supplierId,
  onExisting,
}: {
  onDone: () => void;
  initial?: Product;
  prefill?: Partial<
    Pick<Product, 'name' | 'description' | 'category' | 'price' | 'barcodes' | 'source'>
  >;
  onCreated?: (product: Product) => void;
  currency?: string;
  supplierId?: string;
  onExisting?: (product: Product) => void;
}) {
  useLanguage();
  const formRef = useRef<HTMLFormElement>(null);
  const productAdditionalRef = useRef<HTMLDetailsElement>(null);
  const options = useProductOptions();
  const [brand, setBrand] = useState(
    initial?.brand ?? initial?.source?.brand ?? prefill?.source?.brand ?? '',
  );
  const [category, setCategory] = useState(initial?.category ?? prefill?.category ?? '');
  const [volume, setVolume] = useState(
    initial?.volume ?? initial?.source?.quantity ?? prefill?.source?.quantity ?? '',
  );

  const [price, setPrice] = useState(
    initial?.regularPrice ?? initial?.price ?? prefill?.price ?? '',
  );
  const [taxRate, setTaxRate] = useState<string | undefined>(initial?.taxRate);
  const [productName, setProductName] = useState(initial?.name ?? prefill?.name ?? '');
  const [sku, setSku] = useState(initial?.sku ?? '');
  const [plu, setPlu] = useState(initial?.plu ?? '');
  const [manualSku, setManualSku] = useState(!!initial);
  const [manualPlu, setManualPlu] = useState(!!initial);
  const nextPlu = useQuery({
    queryKey: ['next-plu'],
    queryFn: () => api<{ plu: string }>('/products/next-plu'),
    enabled: !initial,
    staleTime: 0,
  });
  const effectivePlu = manualPlu ? plu : (nextPlu.data?.plu ?? '');
  const effectiveSku = manualSku ? sku : productSku(productName, effectivePlu);
  const [source, setSource] = useState(initial?.source ?? prefill?.source ?? null);
  const [existingProduct, setExistingProduct] = useState<Product>();
  function fillField(name: string, value: string, append = false) {
    if (name === 'brand') {
      setBrand((before) => (before.trim() ? before : value));
      return;
    }
    if (name === 'category') {
      setCategory((before) => (before.trim() ? before : value));
      return;
    }
    if (name === 'volume') {
      setVolume((before) => (before.trim() ? before : value));
      return;
    }

    const field = formRef.current?.elements.namedItem(name) as
      HTMLInputElement | HTMLTextAreaElement | null;
    if (!field) return;
    if (append) {
      const codes = field.value
        .split(/[\n,]/)
        .map((v) => v.trim())
        .filter(Boolean);
      if (!codes.includes(value)) field.value = [...codes, value].join('\n');
    } else if (!field.value.trim()) {
      field.value = value;
      if (name === 'name') setProductName(value);
    }
  }
  const [image, setImage] = useState(initial?.image ?? '');
  const [imageBusy, setImageBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [imageError, setImageError] = useState<unknown>(null);
  const profile = useQuery({
    queryKey: ['store-profile'],
    queryFn: () => api<{ defaultTaxRate: string; defaultMarkupPercent: string }>('/store-profile'),
  });
  const effectiveTaxRate = taxRate ?? profile.data?.defaultTaxRate ?? '0';

  const [error, setError] = useState<unknown>(null);
  const mutation = useMutation({
    mutationFn: (body: unknown) =>
      api<Product>(
        initial ? `/products/${initial.id}` : '/products',
        body,
        initial ? 'PATCH' : 'POST',
      ),
    onSuccess: (product) => {
      void refresh();
      try {
        localStorage.setItem(productCatalogUpdateKey, crypto.randomUUID());
      } catch {
        // Checkout on other devices still refreshes its catalog periodically.
      }
      if (!initial) onCreated?.(product);
      onDone();
    },
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    setError(null);
    const data = values(e);
    const result = productSchema.safeParse({
      ...data,
      sku: String(data.sku ?? '').trim() || productSku(productName, effectivePlu || 'new'),
      taxRate:
        String(data.taxRate ?? '').trim() ||
        (initial?.taxRate ?? profile.data?.defaultTaxRate ?? '0'),
      minStock: String(data.minStock ?? '').trim() || '0',
      image,
      source,
      barcodes: String(data.barcodes)
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean),
    });
    if (!result.success) {
      if (
        result.error.issues.some(
          (issue) =>
            !['name', 'category', 'unit', 'brand', 'volume', 'description', 'barcodes'].includes(
              String(issue.path[0]),
            ),
        ) &&
        productAdditionalRef.current
      )
        productAdditionalRef.current.open = true;
      setError(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('. '));
      return;
    }
    const { cost: _legacyCost, ...catalogData } = result.data;
    mutation.mutate({
      ...catalogData,
      ...(!initial
        ? {
            autoPlu: !manualPlu,
            autoSku: !manualSku || !sku.trim(),
            ...(supplierId ? { supplierId } : {}),
          }
        : {}),
    });
  }
  if (existingProduct)
    return <ProductForm initial={existingProduct} onDone={onDone} currency={currency} />;
  if (!initial && (profile.isPending || nextPlu.isPending))
    return <p>{t('Loading product defaults…')}</p>;
  if (!initial && (profile.error || nextPlu.error))
    return <ErrorMessage error={profile.error ?? nextPlu.error} />;
  return (
    <form ref={formRef} onSubmit={submit} className="product-entry-form">
      <div className="product-entry-status">
        <ProductStatusIndicator active={initial?.active ?? true} />
      </div>
      {!initial && (
        <BarcodeLookup
          onBusyChange={setLookupBusy}
          onBarcode={(barcode) => fillField('barcodes', barcode, true)}
          onExisting={onExisting ?? setExistingProduct}
          onUse={async (suggestion) => {
            fillField('name', suggestion.name);
            fillField('description', suggestion.description ?? '');
            fillField('category', suggestion.category);
            fillField('brand', suggestion.brand);
            fillField('volume', suggestion.quantity);
            fillField('barcodes', suggestion.barcode, true);
            let imageImported = false;
            if (!image && suggestion.image) {
              setImageBusy(true);
              try {
                const blob = await (await fetch(suggestion.image)).blob();
                setImage(
                  await prepareProductImage(
                    new File([blob], 'product.jpg', { type: 'image/jpeg' }),
                  ),
                );
                imageImported = true;
              } catch {
                setImageError(
                  new Error(
                    'Details imported, but the photo could not be read. You can upload one manually.',
                  ),
                );
              } finally {
                setImageBusy(false);
              }
            }
            setSource({
              barcode: suggestion.barcode,
              brand: suggestion.brand,
              quantity: suggestion.quantity,
              imageImported,
            });
          }}
        />
      )}
      <div className="product-form-sections">
        <section
          className="panel product-information-required"
          aria-labelledby="product-required-heading"
        >
          <h2 id="product-required-heading">{t('Basic information')}</h2>
          <Field label={t('Product name')}>
            <input
              name="name"
              placeholder={t('e.g. Organic whole milk')}
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              required
              maxLength={120}
            />
          </Field>
          <Field label={t('Description (optional)')}>
            <textarea
              name="description"
              defaultValue={initial?.description ?? prefill?.description ?? ''}
              maxLength={2000}
              rows={3}
              placeholder={t('Additional details about this product')}
            />
          </Field>
          <ProductTermField
            label={t('Category')}
            name="category"
            value={category}
            onChange={setCategory}
            options={options.categories}
            loading={options.isFetching}
            required
            disabled={mutation.isPending}
          />
          <Field label={t('Unit')}>
            <select required name="unit" defaultValue={initial?.unit ?? 'piece'}>
              {units.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('Barcodes (optional)')}
            hint={t(
              'Add one per line, or separate with commas. Leave blank to generate a barcode.',
            )}
          >
            <div className="barcode-input-with-camera scan-input-row">
              <textarea
                aria-label={t('Barcodes (optional)')}
                name="barcodes"
                rows={2}
                defaultValue={(initial?.barcodes ?? prefill?.barcodes)?.join('\n')}
                placeholder={t('Scan or enter a barcode')}
              />
              <CameraBarcodeScanner onScan={(code) => fillField('barcodes', code, true)} />
            </div>
          </Field>
          <div className="form-grid">
            <ProductTermField
              label={t('Brand (optional)')}
              name="brand"
              value={brand}
              onChange={setBrand}
              options={options.brands}
              loading={options.isFetching}
              disabled={mutation.isPending}
            />
            <ProductSizeField
              label={t('Volume / size (optional)')}
              value={volume}
              onChange={setVolume}
              disabled={mutation.isPending}
            />
          </div>
        </section>
        <ProductAdditionalInformation detailsRef={productAdditionalRef}>
          {source && (
            <p className="muted">
              {t('Source:')}{' '}
              <a
                href={'https://world.openfoodfacts.org/product/' + source.barcode}
                target="_blank"
                rel="noreferrer"
              >
                {t('Open Food Facts contributors ')}
              </a>{' '}
              ·{' '}
              <a
                href="https://opendatacommons.org/licenses/odbl/1-0/"
                target="_blank"
                rel="noreferrer"
              >
                {t('ODbL ')}
              </a>
              {source.imageImported && (
                <>
                  {' '}
                  {t('· Photo resized from source,')}{' '}
                  <a
                    href="https://creativecommons.org/licenses/by-sa/3.0/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('CC BY-SA 3.0 ')}
                  </a>
                </>
              )}
              {source.brand && <> · {source.brand}</>}
              {source.quantity && (
                <>
                  {' '}
                  {t(' · Package: ')}
                  {source.quantity}
                </>
              )}
            </p>
          )}
          <Field
            label={t('Product photo')}
            hint={t('Optional. JPEG, PNG, or WebP up to 10 MB. Photos are resized automatically.')}
          >
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={imageBusy || mutation.isPending}
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                setImageBusy(true);
                setImageError(null);
                try {
                  setImage(await prepareProductImage(file));
                  setSource((value) => (value ? { ...value, imageImported: false } : null));
                } catch (error) {
                  setImageError(
                    error instanceof Error ? error : new Error('Unable to read this image.'),
                  );
                } finally {
                  setImageBusy(false);
                }
              }}
            />
          </Field>
          {imageBusy && <p role="status">{t('Preparing photo…')}</p>}
          <ErrorMessage error={imageError} />
          {image && (
            <div className="product-photo-preview">
              <img src={image} alt={t('Product photo preview')} />
              <Button
                type="button"
                variant="ghost"
                disabled={imageBusy || mutation.isPending}
                onClick={() => {
                  setImage('');
                  setSource((value) => (value ? { ...value, imageImported: false } : null));
                }}
              >
                {t('Remove photo ')}
              </Button>
            </div>
          )}
          <Field label={t('SKU')}>
            <input
              name="sku"
              placeholder={t('e.g. MILK-001')}
              value={effectiveSku}
              onChange={(e) => {
                setManualSku(true);
                setSku(e.target.value);
              }}
              maxLength={120}
            />
          </Field>

          <div className="form-grid">
            <Field label={t('Selling price (optional)')}>
              <input
                name="price"
                inputMode="decimal"
                placeholder={t('0.00')}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </Field>
            <Field
              label={t('Tax rate (%)')}
              hint={t(
                'Selling prices include this tax. Set the appropriate rate for this product.',
              )}
            >
              <input
                name="taxRate"
                inputMode="decimal"
                value={effectiveTaxRate}
                onChange={(event) => setTaxRate(event.target.value)}
              />
            </Field>
          </div>
          <Field label={t('Low-stock threshold')}>
            <input
              name="minStock"
              inputMode="decimal"
              defaultValue={quantityInputValue(initial?.minStock ?? '5')}
            />
          </Field>

          {!initial && (
            <p className="muted">
              {t('Codes are suggested automatically. The next PLU is confirmed when you save.')}
            </p>
          )}
          <Field label={t('PLU / short code (optional)')}>
            <input
              name="plu"
              value={effectivePlu}
              onChange={(e) => {
                setManualPlu(true);
                setPlu(e.target.value);
              }}
              maxLength={20}
              placeholder={t('e.g. 4011')}
            />
          </Field>
        </ProductAdditionalInformation>
      </div>
      <ErrorMessage error={error ?? mutation.error} />
      <div className="form-actions">
        <Button type="button" variant="outline" onClick={onDone}>
          {t('Cancel ')}
        </Button>
        <Button disabled={mutation.isPending || imageBusy || lookupBusy}>
          <PackagePlus size={17} />
          {mutation.isPending ? t('Saving…') : initial ? t('Save changes') : t('Create product')}
        </Button>
      </div>
    </form>
  );
}
export function AddProduct() {
  useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus size={17} />
        {t('Add product ')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('Add a product')}
        description={t('Start with the basics. Record opening stock in Inventory.')}
      >
        <ProductForm onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
export function SearchSelect({
  label,
  placeholder,
  value,
  options,
  createLabel,
  onCreate,
  onSelect,
  panelHeader,
}: {
  label: string;
  placeholder: string;
  value?: { title: string; subtitle?: string };
  options: { id: string; title: string; subtitle?: string; keywords: string[] }[];
  createLabel?: string;
  onCreate?: () => void;
  onSelect: (id: string) => void;
  panelHeader?: (close: () => void) => ReactNode;
}) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const [panelLayout, setPanelLayout] = useState({ above: false, height: 360 });
  useEffect(() => {
    if (!open) return;
    function position() {
      const bounds = container.current?.getBoundingClientRect();
      if (!bounds) return;
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const below = Math.max(0, bottom - bounds.bottom - 12);
      const above = Math.max(0, bounds.top - top - 12);
      const opensAbove = below < 300 && above > below;
      setPanelLayout({ above: opensAbove, height: Math.min(420, opensAbove ? above : below) });
    }
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.visualViewport?.addEventListener('resize', position);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.visualViewport?.removeEventListener('resize', position);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);
  const terms = query.trim().toLowerCase();
  const matches = terms
    ? options.filter((option) => option.keywords.some((k) => k.toLowerCase().includes(terms)))
    : options;
  return (
    <div className="search-select" ref={container}>
      <span className="search-select-label">{t(label)}</span>
      <button
        type="button"
        className="search-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setQuery('');
          setOpen((current) => !current);
        }}
      >
        <span className={value ? 'search-select-value' : 'search-select-placeholder'}>
          {value ? value.title : placeholder}
          {value?.subtitle && <small>{value.subtitle}</small>}
        </span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div
          className="search-select-panel"
          style={{
            maxHeight: panelLayout.height,
            top: panelLayout.above ? 'auto' : 'calc(100% + 4px)',
            bottom: panelLayout.above ? 'calc(100% + 4px)' : 'auto',
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
          }}
        >
          {panelHeader?.(() => setOpen(false))}
          <input
            autoFocus
            className="search-select-search"
            placeholder={t('Search…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
              if (e.key === 'Enter') {
                e.preventDefault();
                if (matches.length === 1) {
                  onSelect(matches[0].id);
                  setOpen(false);
                }
              }
            }}
          />
          <div className="search-select-options" role="listbox">
            {createLabel && onCreate && (
              <button
                type="button"
                className="search-select-option search-select-create"
                onClick={() => {
                  setOpen(false);
                  onCreate();
                }}
              >
                <Plus size={15} />
                {createLabel}
              </button>
            )}
            {matches.length ? (
              matches.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="option"
                  className="search-select-option"
                  onClick={() => {
                    onSelect(option.id);
                    setOpen(false);
                  }}
                >
                  <span>{option.title}</span>
                  {option.subtitle && <small>{option.subtitle}</small>}
                </button>
              ))
            ) : (
              <p className="search-select-empty">
                {t('No matches for “')}
                {query.trim()}”.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
export function AdjustmentForm({
  products,
  onDone,
  fixedProduct,
  direction = 'signed',
  onRecorded,
}: {
  products: ProductSummary[];
  onDone: () => void;
  fixedProduct?: ProductSummary;
  direction?: StockDirection;
  onRecorded?: (movement: StockAdjustmentResult) => void;
}) {
  useLanguage();
  const [error, setError] = useState<unknown>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [productId, setProductId] = useState(fixedProduct?.id ?? '');
  const session = useSession().data!;
  const canCost = session.user.permissions.includes('costs.read');
  const canSetPrice = session.user.permissions.includes('catalog.write');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState<AdjustmentInput['reason'] | ''>(
    direction === 'signed' ? (fixedProduct ? 'received' : 'opening_balance') : '',
  );
  const [unitCost, setUnitCost] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [costUnknown, setCostUnknown] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const incoming =
    direction === 'add' || (direction === 'signed' && Number(amount.replace(',', '.')) > 0);
  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api<import('@eliza/contracts').Supplier[]>('/suppliers'),
    enabled:
      incoming && reason === 'received' && session.user.permissions.includes('suppliers.read'),
  });
  const selected = products.find((p) => p.id === productId);
  const eligible = products.filter(
    (p) => p.active && (direction !== 'remove' || toScaled(p.stock, 3) > 0n),
  );
  function selectScannedProduct(code: string) {
    const matches = eligible.filter(
      (p) => p.barcodes.includes(code) || p.sku === code || p.plu === code,
    );
    if (matches.length !== 1) {
      setError(
        matches.length
          ? t('This code matches multiple products. Select the correct product.')
          : t('No active product matches this barcode. Check the code or select a product.'),
      );
      return;
    }
    setProductId(matches[0].id);
    setUnitCost('');
    setSellingPrice('');
    setCostUnknown(false);
    setSupplierId('');
    setRequestId(crypto.randomUUID());
    mutation.reset();
    setError(null);
  }
  const mutation = useMutation({
    mutationFn: (body: AdjustmentInput) =>
      api<StockAdjustmentResult>('/inventory/adjustments', body),
    onSuccess: (movement, body) => {
      if (body.sellingPrice !== undefined) {
        try {
          localStorage.setItem(productCatalogUpdateKey, crypto.randomUUID());
        } catch {
          /* Device polling also refreshes checkout. */
        }
      }
      void refresh();
      if (onRecorded) onRecorded(movement);
      else onDone();
    },
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    setError(null);
    const data = values(e);
    let signedQuantity: string;
    try {
      signedQuantity = stockQuantity(String(data.quantity), direction);
    } catch (cause) {
      setError(cause);
      return;
    }
    if (!stockReasons(direction).includes(data.reason as AdjustmentInput['reason'])) {
      setError(t('Choose a reason for this stock operation.'));
      return;
    }
    const result = adjustmentSchema.safeParse({
      ...data,
      quantity: signedQuantity,
      ...(toScaled(signedQuantity, 3) > 0n
        ? {
            unitCost: costUnknown || !canCost ? null : unitCost.trim().replace(',', '.'),
            ...(canSetPrice && selected && sellingPrice.trim()
              ? {
                  sellingPrice: sellingPrice.trim().replace(',', '.'),
                  expectedSellingPrice: selected.price,
                }
              : {}),
            ...(reason === 'received' ? { supplierId } : {}),
          }
        : {}),
      productId,
      requestId,
    });
    if (!result.success) {
      setError(result.error.issues.map((i) => i.message).join('. '));
      return;
    }
    mutation.mutate(result.data);
  }
  return (
    <form
      onSubmit={submit}
      onChange={() => {
        if (mutation.isPending) return;
        setRequestId(crypto.randomUUID());
        mutation.reset();
      }}
    >
      <fieldset disabled={mutation.isPending} className="stock-adjustment-fields">
        {fixedProduct ? (
          <p className="confirm-name">{fixedProduct.name}</p>
        ) : (
          <div className="adjustment-product-picker">
            <SearchSelect
              label={t('Product')}
              placeholder={t('Select a product')}
              value={
                selected && {
                  title: selected.name,
                  subtitle: `${formatQuantity(selected.stock)} ${t(selected.unit)} ${t('on hand')}`,
                }
              }
              options={eligible.map((p) => ({
                id: p.id,
                title: productDisplayName(p),
                subtitle: `${p.sku} · ${formatQuantity(p.stock)} ${t(p.unit ?? '')} ${t('on hand')}`,
                keywords: [
                  p.name,
                  p.brand ?? '',
                  p.volume ?? '',
                  p.sku,
                  p.plu ?? '',
                  ...p.barcodes,
                ],
              }))}
              onSelect={(id) => {
                setProductId(id);
                setUnitCost('');
                setSellingPrice('');
                setCostUnknown(false);
                setSupplierId('');
                setRequestId(crypto.randomUUID());
                mutation.reset();
              }}
            />
            <CameraBarcodeScanner onScan={selectScannedProduct} />
          </div>
        )}
        <Field
          label={direction === 'signed' ? t('Quantity change') : t('Quantity')}
          hint={
            direction === 'signed'
              ? t('Use a positive quantity to add stock or a negative quantity to remove it.')
              : t(
                  'Enter a positive quantity. The operation determines whether stock is added or removed.',
                )
          }
        >
          <input
            name="quantity"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder={direction === 'signed' ? t('e.g. 24 or -2') : t('e.g. 24')}
            inputMode="decimal"
            autoFocus={!!fixedProduct}
            required
          />
        </Field>
        <Field label={t('Reason')}>
          <select
            name="reason"
            required
            value={reason}
            onChange={(event) => {
              setReason(event.target.value as AdjustmentInput['reason']);
              setCostUnknown(false);
            }}
          >
            {direction !== 'signed' && (
              <option value="" disabled>
                {t('Select a reason')}
              </option>
            )}
            {stockReasons(direction).map((reason) => (
              <option key={reason} value={reason}>
                {t(stockReasonLabels[reason])}
              </option>
            ))}
          </select>
        </Field>
        {incoming && (
          <>
            {reason === 'received' && (
              <>
                <ErrorMessage error={suppliers.error} />
                <Field label={t('Supplier')}>
                  <select
                    required
                    value={supplierId}
                    onChange={(event) => setSupplierId(event.target.value)}
                  >
                    <option value="">{t('Select a supplier')}</option>
                    {(suppliers.data ?? [])
                      .filter((supplier) => supplier.active)
                      .map((supplier) => (
                        <option key={supplier.id} value={supplier.id}>
                          {supplier.name}
                        </option>
                      ))}
                  </select>
                </Field>
              </>
            )}
            {canCost && !costUnknown && (
              <Field
                label={t('Cost per unit for this stock')}
                hint={t('Excluding tax. Applies only to the quantity being added.')}
              >
                <input
                  inputMode="decimal"
                  required
                  value={unitCost}
                  onChange={(event) => setUnitCost(event.target.value)}
                />
              </Field>
            )}
            {reason !== 'received' && (
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={costUnknown || !canCost}
                  disabled={!canCost}
                  onChange={(event) => setCostUnknown(event.target.checked)}
                />
                {t('Cost is unknown')}
              </label>
            )}
            {(costUnknown || !canCost) && (
              <p className="notice">
                {t(
                  'Unknown cost is not zero. Profit will be unavailable for sales from this stock.',
                )}
              </p>
            )}
          </>
        )}
        {incoming && canSetPrice && (
          <Field
            label={t('New selling price incl. tax (optional)')}
            hint={[
              selected
                ? selected.price === null
                  ? t('Selling price is not set for this product.')
                  : t('Current selling price:') +
                    ' ' +
                    formatMoney(selected.price, session.store.currency)
                : t('Select a product'),
              t('Leave blank to keep the current selling price.'),
              t('The new price applies to future sales of this product.'),
            ].join(' ')}
          >
            <input
              inputMode="decimal"
              value={sellingPrice}
              disabled={!selected}
              onChange={(event) => setSellingPrice(event.target.value)}
            />
          </Field>
        )}
        <Field label={t('Notes')}>
          <textarea
            name="notes"
            rows={3}
            maxLength={500}
            placeholder={t('Add a reference or explain the change')}
          />
        </Field>
        <div className="notice">
          {t('This creates a permanent stock movement attributed to your account and device. ')}
        </div>
        <ErrorMessage error={error ?? mutation.error} />
        <div className="form-actions">
          <Button disabled={mutation.isPending || !productId}>
            {mutation.isPending
              ? t('Recording…')
              : direction === 'add'
                ? t('Add stock')
                : direction === 'remove'
                  ? t('Remove stock')
                  : t('Record adjustment')}
          </Button>
          <Button type="button" variant="outline" onClick={onDone}>
            {t('Cancel ')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
