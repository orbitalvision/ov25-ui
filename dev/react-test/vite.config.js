import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { viewportMatrixPlugin } from './plugins/viewport-matrix.js';

const testPages = [
  'cart-thumbnail',
  'snap2-in-gallery',
  'sticky-mobile-loading-regression',
  'variants-only-sheet',
  'configure-button-only',
  'configure-button-modal',
  'single-product-gallery',
  'gallery-auto-cutouts',
  'configurator-sizing',
  'iframe-resize',
  'variants-per-row',
  'responsive-layout-matrix',
  'split-variant-triggers',
  'string-replacement',
  'single-no-variants',
  'single-no-pricing',
  'sheet-reflow-debug',
  'single-with-discounts',
  'single-with-groups',
  'animation-test',
  'hidden-logo',
  'inline-variants-disable-add-to-cart',
  'single-custom-button',
  'single-custom-css',
  'single-custom-css-snap2',
  'single-defer-threed-no-gallery',
  'range-no-groups',
  'custom-filters',
  'range-with-groups',
  'range-with-hidden-size-buttons',
  'range-inline-variants-groups',
  'snap2-dialog',
  'snap2-inline',
  'Maze_snap2',
  'snap2-uuid',
  'bed-configurator',
  'bed-configurator-diamond',
  'dining-configurator',
  'dining-configurator-full-page',
  'dining-configurator-no-attachment-points',
  'product-with-swatches',
  'selection-details-tooltip-sheet',
  'selection-details-modal',
  'selection-details-fullscreen',
  'selection-details-sticky-top-layer',
  'product-list',
  'multiple-configurators',
  'multiple-standard-configurators',
  'multiple-standard-configurators-with-variants',
  'multiple-standard-configurators-inline-variants',
  'gallery-sheet-tabs',
  'gallery-sheet-accordion',
  'gallery-sheet-tree',
  'gallery-sheet-list',
  'gallery-sheet-list-auto-open',
  'gallery-sheet-wizard',
  'gallery-sheet-guided-overview',
  'gallery-sheet-tabs-hide-fabrics',
  'gallery-sheet-accordion-hide-fabrics',
  'gallery-sheet-tree-hide-fabrics',
  'gallery-sheet-list-hide-fabrics',
  'gallery-sheet-wizard-hide-fabrics',
  'gallery-sheet-guided-overview-hide-fabrics',
  'variants-only-sheet-hide-fabrics',
  'gallery-inline-tabs',
  'gallery-inline-accordion',
  'gallery-inline-tree',
  'gallery-inline-list',
  'gallery-inline-list-no-variant-thumbs',
  'gallery-inline-wizard',
  'gallery-inline-guided-overview',
  'inline-sticky-desktop-no-header',
  'inline-sticky-desktop-fixed-header',
  'inline-sticky-desktop-collapsing-header',
  'inline-sticky-savor',
  'performance-darlings-savor',
  'gallery-carousel-horizontal',
  'carousel-defer-threed-indexing',
  'gallery-carousel-stacked',
  'carousel-relocation',
  'gallery-no-carousel',
  'configurator-setup',
];

const testInputs = Object.fromEntries(
  testPages.map((name) => [name, path.resolve(__dirname, `tests/${name}.html`)])
);

/** ov25-ui resolves to ../../dist (outside this package); default watcher misses it. Full reload when built artifacts change.
 * Do not reload on setup/src alone: watch-library-build rebuilds setup/dist asynchronously; reloading on src races stale dist. */
function watchLinkedPackagesReload() {
  const distJs = path.resolve(__dirname, '../../dist/index.js');
  const distCss = path.resolve(__dirname, '../../dist/index.css');
  const setupDistJs = path.resolve(__dirname, '../../setup/dist/index.js');
  const setupDistCss = path.resolve(__dirname, '../../setup/dist/index.css');
  const log = (msg) => console.log(`[ov25-test vite] ${msg}`);
  return {
    name: 'watch-linked-ov25-packages',
    configureServer(server) {
      log('subscribing to ov25-ui dist + ov25-setup dist for full-reload');
      log(`  ov25-ui JS:   ${distJs}`);
      log(`  ov25-ui CSS:  ${distCss}`);
      log(`  ov25-setup JS:  ${setupDistJs}`);
      log(`  ov25-setup CSS: ${setupDistCss}`);
      server.watcher.add(distJs);
      server.watcher.add(distCss);
      server.watcher.add(setupDistJs);
      server.watcher.add(setupDistCss);
      const reloadTargets = new Set(
        [distJs, distCss, setupDistJs, setupDistCss].map((f) => path.resolve(f).replace(/\\/g, '/'))
      );
      const shouldReload = (p) => {
        const n = path.resolve(p).replace(/\\/g, '/');
        return reloadTargets.has(n);
      };
      const onFsEvent = (kind, p) => {
        if (!shouldReload(p)) return;
        log(`${kind} → sending full-reload to browser: ${p}`);
        server.ws.send({ type: 'full-reload', path: '*' });
      };
      server.watcher.on('change', (p) => onFsEvent('change', p));
      server.watcher.on('add', (p) => onFsEvent('add', p));
    },
  };
}

const fixtureToolbar = {
  name: 'fixture-toolbar',
  transformIndexHtml: {
    order: 'pre',
    handler(html, ctx) {
      if (!ctx.path.startsWith('/tests/') || !ctx.path.endsWith('.html')) return;
      return html.replace('</body>', '<script type="module" src="/src/fixture-toolbar.js"></script></body>');
    },
  },
};

export default defineConfig({
  envDir: path.resolve(__dirname, '../..'),
  plugins: [fixtureToolbar, tailwindcss(), react(), watchLinkedPackagesReload(), viewportMatrixPlugin()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      'ov25-ui': path.resolve(__dirname, '../../dist'),
      'ov25-setup': path.resolve(__dirname, '../../setup'),
    },
  },
  optimizeDeps: {
    exclude: ['ov25-ui', 'ov25-setup'],
  },
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        'e2e-ledger': path.resolve(__dirname, 'e2e-ledger.html'),
        'mobile-preview': path.resolve(__dirname, 'mobile-preview.html'),
        ...testInputs,
      },
    },
  },
  server: {
    port: 3008,
  },
});
