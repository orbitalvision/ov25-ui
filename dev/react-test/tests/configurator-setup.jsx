import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfiguratorSetup } from 'ov25-setup';
import 'ov25-setup/dist/index.css';

const DIAMOND_APIKEY = import.meta.env.VITE_DIAMOND_APIKEY;
const DEMO_RETAILER_APIKEY = import.meta.env.VITE_DEMO_RETAILER_APIKEY;
const WHITEMEADOW_APIKEY = import.meta.env.VITE_WHITEMEADOW_APIKEY;

const SAVED_CONFIG = {
  "standard": {
    "selectors": {
      "gallery": { "selector": ".configurator-container", "replace": true },
      "price": { "selector": "#price", "replace": true },
      "name": { "selector": "#name", "replace": true },
      "variants": "#ov25-controls",
      "swatches": "#ov25-swatches"
    },
    "carousel": { "desktop": "stacked", "mobile": "carousel", "maxImages": { "desktop": 4, "mobile": 6 } },
    "configurator": {
      "displayMode": { "desktop": "sheet", "mobile": "drawer" },
      "triggerStyle": { "desktop": "single-button", "mobile": "single-button" },
      "variants": { "displayMode": { "desktop": "tree", "mobile": "list" }, "useSimpleVariantsSelector": true }
    },
    "flags": { "hidePricing": false, "disableAddToCart": false, "hideAr": false, "deferThreeD": false, "showOptional": false, "forceMobile": false, "autoOpen": false },
    "branding": { "cssString": ":host {\n  --ov25-configurator-iframe-background-color: #ff0000;\n}" }
  },
  "snap2": {
    "selectors": {
      "price": { "selector": "#price", "replace": true },
      "name": { "selector": "#name", "replace": true },
      "variants": "#ov25-controls",
      "swatches": "#ov25-swatches",
      "configureButton": "[data-ov25-configure-button]"
    },
    "carousel": { "desktop": "stacked", "mobile": "carousel", "maxImages": { "desktop": 4, "mobile": 6 } },
    "configurator": {
      "displayMode": { "desktop": "sheet", "mobile": "drawer" },
      "triggerStyle": { "desktop": "single-button", "mobile": "single-button" },
      "variants": { "displayMode": { "desktop": "tree", "mobile": "list" }, "useSimpleVariantsSelector": true }
    },
    "flags": { "hidePricing": false, "disableAddToCart": false, "hideAr": false, "deferThreeD": false, "showOptional": false, "forceMobile": false, "autoOpen": false }
  },
  "bedConfigurator": {
    "selectors": {
      "gallery": { "selector": ".configurator-container", "replace": true },
      "price": { "selector": "#price", "replace": true },
      "name": { "selector": "#name", "replace": true },
      "variants": "#ov25-controls",
      "swatches": "#ov25-swatches",
      "configureButton": "#ov25-fullscreen-button"
    },
    "carousel": { "desktop": "stacked", "mobile": "carousel", "maxImages": { "desktop": 4, "mobile": 6 } },
    "configurator": {
      "displayMode": { "desktop": "sheet", "mobile": "drawer" },
      "triggerStyle": { "desktop": "single-button", "mobile": "single-button" },
      "variants": { "displayMode": { "desktop": "tree", "mobile": "list" }, "useSimpleVariantsSelector": true }
    },
    "flags": { "hidePricing": false, "disableAddToCart": false, "hideAr": false, "deferThreeD": false, "showOptional": false, "forceMobile": false, "autoOpen": false },
    "branding": { "cssString": "ov25-selection-thumbnail: bg-white;" },
    "bed": { "allowNone": { "headboard": true, "base": true, "mattress": true } }
  }
};

// Mirrors shopify-plugin's release-manifest.json supportedFeatures.
const NATIVE_BUTTON_BUILD_FEATURES = ['settings:legacy-2026-09-29', 'layout:inline', 'layout:inline-sticky', 'layout:sheet', 'layout:modal', 'layout:drawer', 'layout:variants-only-sheet',
  'variants:tree', 'variants:list', 'variants:tabs', 'variants:accordion', 'variants:wizard', 'variants:guided-overview',
  'selection-details:tooltip', 'selection-details:sheet', 'selection-details:modal', 'selection-details:fullscreen',
  'gallery:carousel', 'gallery:stacked', 'gallery:auto-cutouts', 'placement:theme-selectors-v1', 'settings:theme-overrides-v1',
  'settings:hide-native-purchase-buttons-v1', 'styling:theme-v1', 'branding:fonts-v1'];

function App() {
  const params = new URLSearchParams(window.location.search);
  const fresh = params.has('fresh');
  const demoDefaults = params.has('demoDefaults');
  const [integrationValues, setIntegrationValues] = React.useState({
    headerSelector: '.shopify-section-header',
    desktopCarouselSelector: '.product-gallery--desktop',
    mobileCarouselSelector: '.product-gallery--mobile',
    addToCartFormSelector: 'form[action="/cart/add"]',
    currencySymbol: '£',
  });

  // `?guided=standard|snap2|bedConfigurator`: guided mode in a portal-sized box with a host footer for Save.
  // `?advancedOnly` reproduces the portal fallback without requiring a connected store.
  const advancedOnly = params.has('advancedOnly');
  const guided = !advancedOnly && ['standard', 'snap2', 'bedConfigurator'].includes(params.get('guided')) ? params.get('guided') : null;
  const scopedTheme = !!guided && params.has('themes') && !fresh;
  const [footer, setFooter] = React.useState(null);
  const [layout, setLayout] = React.useState(guided ?? 'standard');
  const [saved, setSaved] = React.useState(null);

  const setup = (
    <ConfiguratorSetup
      draftKey={`fixture:${advancedOnly ? 'advanced' : guided ?? 'picker'}:${params.has('themes') ? 'themes' : 'default'}:${params.get('fresh') ?? 'saved'}`}
      advancedOnly={advancedOnly}
      // `&nativeButtons`: report a plugin build that supports hiding duplicate Shopify buttons.
      compatibility={params.has('nativeButtons') ? { buildId: 'fixture', supportedFeatures: NATIVE_BUTTON_BUILD_FEATURES } : undefined}
      guidedSelection={guided ? { layout: guided, preset: guided === 'snap2' ? 'classic' : 'in-page' } : undefined}
      onPreviewLayoutChange={setLayout}
      saveSlot={guided ? { container: footer } : undefined}
      // `&livePreview`: an open site preview that updates by itself and reports one missing placement.
      livePreview={!advancedOnly && params.has('livePreview') ? {
        onRequest: (request) => console.log('[fixture] open preview', request),
        onAutoUpdate: (request) => console.log('[fixture] auto-update', request),
        availability: 'supported', status: 'ready', message: 'Your site preview is open and updates as you edit.',
        placementValidation: {
          schemaVersion: 1, themeId: scopedTheme ? '102' : '101', template: 'product.ov25', viewport: { width: 1440, height: 900, mode: 'desktop' },
          checks: [{ key: 'price', selector: '.price', status: 'missing', matchCount: 0, issues: ['no-match'] }],
          sessionId: 'fixture', revision: 1, validationRunId: 'fixture', checkedAt: 0, activeLayout: layout, shopDomain: 'fixture.myshopify.com', productId: '1',
        },
      } : undefined}
      // `&themes`: a Shopify-like theme list, so Storefront selectors offers per-theme placements ("Placements for").
      selectorThemes={!advancedOnly && params.has('themes') ? { currentThemeId: scopedTheme ? '102' : undefined, lockToCurrentTheme: scopedTheme, themes: [
        { id: 'gid://shopify/OnlineStoreTheme/101', label: 'Rise', live: true },
        { id: 'gid://shopify/OnlineStoreTheme/102', label: 'OV25 – Copy of Rise', live: false },
      ] } : undefined}
      className={guided || advancedOnly ? 'h-full' : undefined}
      onSave={guided || advancedOnly ? setSaved : undefined}
      useLocalPreview
      previewBaseUrl={params.get('previewBaseUrl') || undefined}
      apiKey={demoDefaults ? undefined : {
        standard: DEMO_RETAILER_APIKEY,
        snap2: WHITEMEADOW_APIKEY,
        bedConfigurator: DIAMOND_APIKEY,
      }}
      productLink={demoDefaults ? undefined : {
        snap2: 'snap2/119',
      }}
      initialConfig={fresh ? undefined : SAVED_CONFIG}
      storefrontIntegration={{
        status: 'ready',
        readOnly: scopedTheme,
        platformLabel: 'Shopify integration',
        scopeLabel: 'fixture-store.myshopify.com · Store-wide',
        notice: 'Integration settings are supplied and stored by the host platform, separately from setup JSON.',
        sections: [
          {
            id: 'theme-targets',
            title: 'Theme targets',
            description: 'Connect OV25 to elements owned by the storefront theme.',
            fields: [
              {
                type: 'selector',
                key: 'headerSelector',
                label: 'Header selector',
                placeholder: '.site-header',
              },
              {
                type: 'selector',
                key: 'desktopCarouselSelector',
                label: 'Desktop carousel target',
                placeholder: '.product-gallery--desktop',
              },
              {
                type: 'selector',
                key: 'mobileCarouselSelector',
                label: 'Mobile carousel target',
                placeholder: '.product-gallery--mobile',
              },
              {
                type: 'selector',
                key: 'addToCartFormSelector',
                label: 'Add to cart form selector',
                placeholder: 'form[action="/cart/add"]',
              },
            ],
          },
          {
            id: 'commerce',
            title: 'Commerce',
            description: 'Platform-owned cart and currency behaviour.',
            fields: [
              {
                type: 'text',
                key: 'currencySymbol',
                label: 'Currency symbol',
                placeholder: '£',
              },
            ],
          },
        ],
        values: integrationValues,
        onChange: (key, value) => {
          setIntegrationValues((current) => ({ ...current, [key]: value }));
        },
      }}
    />
  );
  if (!guided && !advancedOnly) return setup;
  return (
    <div style={{ maxWidth: 1100, margin: '40px auto', padding: '0 16px' }}>
      <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 16 }}>{advancedOnly ? 'Advanced' : 'Guided'} setup fixture</h1>
      <p>Save captures the settings here. No changes are sent to Shopify.</p>
      <div style={{ height: 560, border: '1px solid #eaeaea', borderRadius: 14, overflow: 'hidden' }}>{setup}</div>
      <div ref={setFooter} data-host-footer style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 0' }} />
      {saved && <details>
        <summary>View settings captured on this page</summary>
        <pre style={{ overflow: 'auto' }}>{JSON.stringify(saved, null, 2)}</pre>
      </details>}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

export default App;
