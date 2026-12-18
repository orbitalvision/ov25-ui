import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ConfiguratorSetup from '../../setup/src/components/ConfiguratorSetup';
import { LEGACY_SETUP_FEATURES } from '../../setup/src/components/ConfiguratorSetup/compatibility';
import { PresetCards } from '../../setup/src/components/ConfiguratorSetup/PresetCards';
import { buildFormStateFromInitialPayload } from '../../setup/src/components/ConfiguratorSetup/initial-config-from-payload';
import type { PreviewLayoutType } from '../../setup/src/components/ConfiguratorSetup/types';

vi.mock('../../setup/node_modules/react/index.js', async () => vi.importActual('react'));
// The setup package has its own React installation; these tests do not exercise
// the Radix dialog (covered by the browser suite), whose external dependency uses it.
vi.mock('../../setup/src/components/ui/dialog', () => ({
  Dialog: () => null,
  DialogContent: () => null,
  DialogHeader: () => null,
  DialogTitle: () => null,
  DialogDescription: () => null,
}));

describe('ConfiguratorSetup preview layout reporting', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  function openStyleTab() {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Style' }), { button: 0 });
  }

  it('lets the host choose a preview URL from the active draft without changing the saved settings', () => {
    const cssString = ':host { --ov25-configurator-iframe-background-color: #abcdef; }';
    localStorage.setItem('ov25-configurator-setup', JSON.stringify({
      layout: 'standard', typeSettings: { standard: { branding: { cssString } }, snap2: {} },
    }));
    const preview = 'https://example.org/configurator-preview';
    const { container } = render(<ConfiguratorSetup advancedOnly
      previewBaseUrl={({ branding }) => branding?.cssString ? preview : preview + '?gradient=stone'}
    />);
    const src = () => container.querySelector('iframe')?.getAttribute('src');
    expect(src()).toBe(preview);
    fireEvent.click(screen.getByRole('button', { name: /Snap2/ }));
    expect(src()).toBe(preview + '?gradient=stone');
    fireEvent.click(screen.getByRole('button', { name: /Standard/ }));
    expect(src()).toBe(preview);
  });

  it.each([false, true])('opens the manual editor directly and keeps the host controls (saved = %s)', (saved) => {
    const onSave = vi.fn();
    render(<ConfiguratorSetup hidePreview advancedOnly onSave={onSave}
      previewToolbar={<button>Choose product</button>}
      initialConfig={saved ? { standard: { selectors: { gallery: '.existing-gallery' } } } : undefined}
    />);
    expect(screen.getByRole('button', { name: 'Choose product' })).toBeEnabled();
    expect(screen.queryByText('Choose a preset')).not.toBeInTheDocument();
    expect(screen.queryByText('Change preset')).not.toBeInTheDocument();
    expect(screen.queryByText('Summary')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Snap2/ }));
    expect(screen.queryByText('Choose a preset')).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledOnce();
    if (saved) expect(onSave.mock.calls[0][0].standard.selectors.gallery).toBe('.existing-gallery');
  });

  it('keeps server-confirmed fonts and styles when Advanced restores editor state separately', () => {
    const fonts = [{ family: 'Example', url: 'https://example.org/font.woff2' }];
    const saved = { standard: { selectors: {}, branding: { fonts, cssString: ':host { --ov25-selected-text-color: #123456; }' } } };
    const form = buildFormStateFromInitialPayload(saved);
    form.typeSettings.standard.style['--ov25-text-color'] = '#555555';
    localStorage.setItem('ov25-configurator-setup', JSON.stringify(form));
    const onSave = vi.fn();
    render(<ConfiguratorSetup hidePreview advancedOnly compatibilityBaseline={saved} onSave={onSave} />);
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    openStyleTab();
    expect(screen.getByText('Viewer background')).toBeInTheDocument();
    expect(screen.queryByText('Overlay hover fill')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Typography/ }));
    expect(screen.getByText('Body font')).toBeInTheDocument();
    expect(screen.queryByText('Heading font')).not.toBeInTheDocument();
    expect(screen.queryByText('Add font file')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset all styles' }));
    fireEvent.change(screen.getByLabelText('Logo URL'), { target: { value: 'https://example.org/logo.png' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave.mock.calls[0][0].standard.branding).toEqual({
      logoURL: 'https://example.org/logo.png', fonts,
      cssString: expect.stringContaining('--ov25-selected-text-color: #123456;'),
    });
    expect(onSave.mock.calls[0][0].standard.branding.cssString).not.toContain('#555555');
  });

  it('keeps unsupported local-only additions blocked until the merchant resets them', () => {
    const form = buildFormStateFromInitialPayload(undefined);
    form.typeSettings.standard.style['--ov25-selected-text-color'] = '#123456';
    localStorage.setItem('ov25-configurator-setup', JSON.stringify(form));
    render(<ConfiguratorSetup hidePreview advancedOnly onSave={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    openStyleTab();
    fireEvent.click(screen.getByRole('button', { name: 'Reset all styles' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('lets a guided host without theme matching save the fresh Snap2 dialog and drawer preset', () => {
    const onSave = vi.fn();
    const footer = document.createElement('div');
    const view = render(<ConfiguratorSetup hidePreview guidedSelection={{ layout: 'snap2', preset: 'classic' }} saveSlot={{ container: footer }} onSave={onSave} />);
    const save = footer.querySelector('button')!;
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(onSave.mock.calls[0][0].snap2.configurator.displayMode).toEqual({ desktop: 'modal', mobile: 'drawer' });
    view.unmount();
  });

  it('ends an unverified match and lets the merchant recheck before starting analysis', async () => {
    const onRequest = vi.fn().mockRejectedValueOnce(new Error('Theme details are ready.'))
      .mockResolvedValueOnce({
        schemaVersion: 1, source: { id: 'test', label: 'Redesign', kind: 'shopify-theme', fingerprint: 'abc', files: [] },
        summary: 'Test', style: { '--ov25-text-color': '#123456' }, palette: [], warnings: [], generatedAt: '2026-10-27T12:00:00.000Z', method: 'source',
      });
    const onGuidedAutoMatchEnd = vi.fn();
    const livePreview = { onRequest: vi.fn(), onDiscardWindow: vi.fn(), onPrepareWindow: vi.fn() };
    const props = {
      hidePreview: true, onGuidedAutoMatchEnd, livePreview, onSave: vi.fn(),
      guidedSelection: { layout: 'standard' as const, preset: 'in-page' as const },
      renderStorefrontTools: ({ page }: { page?: { advancedActions: React.ReactNode } }) => <div>{page?.advancedActions}</div>,
    };
    const unavailable = { contextKey: 'shop:unverified', onRequest, message: 'Theme lookup timed out.' };
    const view = render(<ConfiguratorSetup {...props} guidedAutoMatch themeStyling={{ ...unavailable, disabled: true }} />);
    expect(onGuidedAutoMatchEnd).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    view.rerender(<ConfiguratorSetup {...props} guidedAutoMatch themeStyling={unavailable} />);
    expect(onGuidedAutoMatchEnd).toHaveBeenCalledOnce();
    expect(livePreview.onDiscardWindow).toHaveBeenCalledOnce();
    expect(onRequest).not.toHaveBeenCalled();
    view.rerender(<ConfiguratorSetup {...props} themeStyling={unavailable} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Theme lookup timed out.');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check theme details again' })));
    expect(onRequest).toHaveBeenCalledOnce();
    expect(livePreview.onPrepareWindow).not.toHaveBeenCalled();
    view.rerender(<ConfiguratorSetup {...props} themeStyling={{ contextKey: 'shop:checked', onRequest, message: 'Theme details are ready.' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Theme details are ready.');
    expect(onRequest).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Match my site again' }));
    await waitFor(() => expect(livePreview.onRequest).toHaveBeenCalledOnce());
    expect(onRequest).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('offers the shared layout choices and reports the selected preset', () => {
    const onSelect = vi.fn();
    const view = render(<PresetCards layout="standard" selected="in-page" onSelect={onSelect} />);
    expect(screen.getByRole('radio', { name: /In-page/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /Fullscreen/ }));
    expect(onSelect).toHaveBeenCalledWith('classic');
    view.rerender(<PresetCards layout="snap2" selected="classic" onSelect={onSelect} />);
    expect(screen.getByRole('radio', { name: /Classic/ })).toBeChecked();
  });

  it('limits guided placement edits to the draft theme even when themes load after Advanced setup opens', () => {
    const onSave = vi.fn();
    const props = {
      hidePreview: true, onSave,
      initialConfig: { standard: {
        selectors: { gallery: '.default-gallery' },
        themeSelectors: { '111': { gallery: '.live-gallery' }, '222': { gallery: '.draft-gallery' } },
      } },
      guidedSelection: { layout: 'standard' as const, preset: 'in-page' as const, resume: true },
    };
    const selectorThemes = { currentThemeId: 'gid://shopify/OnlineStoreTheme/222', lockToCurrentTheme: true, themes: [
      { id: '111', label: 'Published', live: true }, { id: '222', label: 'Autumn', live: false },
    ] };
    const view = render(<ConfiguratorSetup {...props} selectorThemes={{ ...selectorThemes, themes: [] }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Advanced setup' }));
    expect(screen.queryByLabelText('Configurator container selector')).not.toBeInTheDocument();
    view.rerender(<ConfiguratorSetup {...props} selectorThemes={selectorThemes} />);
    expect(screen.getByText('Placements for Autumn')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Placements for theme' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make these the default' })).not.toBeInTheDocument();
    const gallery = screen.getByLabelText('Configurator container selector');
    expect(gallery).toHaveValue('.draft-gallery');
    expect(screen.getByLabelText('Configure button selector')).toBeDisabled();
    fireEvent.change(gallery, { target: { value: '' } });
    fireEvent.blur(gallery);
    expect(gallery).toHaveValue('.default-gallery');
    expect(gallery.closest('[data-ov25-selector-inherited]')?.querySelector('[role="switch"]')).toBeNull();
    fireEvent.change(gallery, { target: { value: '.new-gallery' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave.mock.calls[0][0].standard).toMatchObject({
      selectors: { gallery: '.default-gallery' },
      themeSelectors: { '111': { gallery: '.live-gallery' }, '222': { gallery: '.new-gallery' } },
    });
  });

  it('uses the guided preset and matches the site by itself each time it is asked to, without opening a tab', async () => {
    const onRequest = vi.fn().mockRejectedValue(new Error('The theme could not be read.'));
    const onPrepareWindow = vi.fn();
    const onGuidedAutoMatchEnd = vi.fn();
    const props = {
      hidePreview: true,
      guidedSelection: { layout: 'standard' as const, preset: 'in-page' as const },
      themeStyling: { contextKey: 'theme', onRequest },
      livePreview: { availability: 'supported' as const, onRequest: vi.fn(), onPrepareWindow },
      onGuidedAutoMatchEnd,
    };
    const view = render(<ConfiguratorSetup {...props} guidedAutoMatch />);
    expect(screen.queryByRole('button', { name: 'Use preset' })).not.toBeInTheDocument();
    await waitFor(() => expect(onGuidedAutoMatchEnd).toHaveBeenCalledOnce());
    expect(onRequest).toHaveBeenCalledOnce();
    // Only a click may open the preview tab.
    expect(onPrepareWindow).not.toHaveBeenCalled();
    // No Match my site item in guided setup: only a note when it couldn't match, with a way to try again.
    expect(screen.queryByRole('button', { name: /Match my site/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Match your site')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('The theme could not be read.');
    expect(screen.getByRole('button', { name: /Try matching again/ })).toBeEnabled();
    expect(JSON.parse(localStorage.getItem('ov25-configurator-setup')!).setupProgress.standard.presetId).toBe('in-page');
    // Still asked (the host hasn't caught up yet): it doesn't run twice.
    view.rerender(<ConfiguratorSetup {...props} guidedAutoMatch />);
    expect(onRequest).toHaveBeenCalledOnce();
    // Arriving at the step again runs it again.
    view.rerender(<ConfiguratorSetup {...props} guidedAutoMatch={false} />);
    view.rerender(<ConfiguratorSetup {...props} guidedAutoMatch />);
    await waitFor(() => expect(onRequest).toHaveBeenCalledTimes(2));
  });

  it('greys out the preview and settings until the guided draft has settings', () => {
    const onRequest = vi.fn();
    render(<ConfiguratorSetup
      guidedSelection={{ layout: 'standard', preset: 'in-page' }}
      themeStyling={{ contextKey: 'theme', onRequest: vi.fn() }}
      livePreview={{ availability: 'supported', onRequest }}
    />);
    expect(screen.queryByRole('button', { name: /Match my site/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Preview site/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Advanced setup/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Ask for changes/ })).not.toBeInTheDocument();
    expect(screen.queryByTitle('Configurator preview')).not.toBeInTheDocument();
  });

  const shopifyButtons = { supportedFeatures: [...LEGACY_SETUP_FEATURES, 'settings:hide-native-purchase-buttons-v1'] };

  it('keeps native buttons on legacy saves and remembers an explicit choice', () => {
    const onSave = vi.fn();
    const props = {
      hidePreview: true, compatibility: shopifyButtons, onSave,
      guidedSelection: { layout: 'standard' as const, preset: 'in-page' as const },
      initialConfig: { standard: { flags: { hidePricing: false } } },
    };
    const view = render(<ConfiguratorSetup {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Advanced setup' }));
    const toggle = screen.getByRole('switch', { name: 'Hide duplicate Shopify buttons' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const saved = onSave.mock.calls[0][0];
    expect(saved.standard.flags.hideNativePurchaseButtons).toBe(false);
    expect(saved.snap2.flags.hideNativePurchaseButtons).toBeUndefined();
    view.unmount();
    localStorage.clear();
    render(<ConfiguratorSetup {...props} initialConfig={saved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Advanced setup' }));
    expect(screen.getByRole('switch', { name: 'Hide duplicate Shopify buttons' })).not.toBeChecked();
  });

  it('keeps the chat request to restore Shopify buttons in the preview and saved settings', () => {
    const onSave = vi.fn();
    const refresh = vi.fn();
    render(<ConfiguratorSetup compatibility={shopifyButtons} onSave={onSave}
      guidedSelection={{ layout: 'standard', preset: 'in-page', resume: true }}
      initialConfig={{ standard: { flags: { hideNativePurchaseButtons: true } } }}
      themeStyling={{ contextKey: 'theme', onRequest: vi.fn() }}
      renderStorefrontTools={({ page, request, onRuntimeConfigChange }) => {
        const current = request.payload[request.activeLayout];
        return <>{page?.advancedActions}<button onClick={() => refresh(onRuntimeConfigChange({
          ...current, flags: { ...current.flags, hideNativePurchaseButtons: false },
        }))}>Restore Shopify buttons</button></>;
      }}
    />);
    fireEvent.click(screen.getByRole('button', { name: 'Restore Shopify buttons' }));
    expect(refresh.mock.calls[0][0].payload.standard.flags.hideNativePurchaseButtons).toBe(false);
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Advanced setup' }));
    expect(screen.getByRole('switch', { name: 'Hide duplicate Shopify buttons' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave.mock.calls[0][0].standard.flags.hideNativePurchaseButtons).toBe(false);
  });

  it('fills the tab opened by the earlier click once the automatic match is applied', async () => {
    const source = { id: 'test', label: 'Redesign', kind: 'shopify-theme' as const, fingerprint: 'abc', files: [] };
    const proposal = { schemaVersion: 1 as const, source, summary: 'Test', style: { '--ov25-text-color': '#123456' }, palette: [], warnings: [], generatedAt: '2026-10-27T12:00:00.000Z', method: 'source' as const };
    const onRequest = vi.fn();
    render(<ConfiguratorSetup compatibility={shopifyButtons}
      guidedSelection={{ layout: 'standard', preset: 'in-page' }} guidedAutoMatch
      themeStyling={{ contextKey: 'theme', onRequest: vi.fn().mockResolvedValue(proposal) }}
      livePreview={{ availability: 'supported', onRequest, hasPreparedWindow: () => true }}
    />);
    await waitFor(() => expect(onRequest).toHaveBeenCalledOnce());
    expect(onRequest.mock.calls[0][0].activeLayout).toBe('standard');
    expect(onRequest.mock.calls[0][0].payload.standard.flags.hideNativePurchaseButtons).toBe(true);
    expect(onRequest.mock.calls[0][0].payload.snap2.flags.hideNativePurchaseButtons).toBeUndefined();
    expect(JSON.stringify(onRequest.mock.calls[0][0].payload)).toContain('#123456');
    expect(screen.getByRole('button', { name: /Preview site/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Advanced setup/ })).toBeEnabled();
  });

  it('requests the preview after automatic matching even when no earlier click prepared a tab', async () => {
    const source = { id: 'test', label: 'Redesign', kind: 'shopify-theme' as const, fingerprint: 'abc', files: [] };
    const proposal = { schemaVersion: 1 as const, source, summary: 'Test', style: { '--ov25-text-color': '#123456' }, palette: [], warnings: [], generatedAt: '2026-10-27T12:00:00.000Z', method: 'source' as const };
    const onRequest = vi.fn();
    const onGuidedAutoMatchEnd = vi.fn();
    const footer = document.createElement('div');
    document.body.append(footer);
    render(<ConfiguratorSetup
      guidedSelection={{ layout: 'standard', preset: 'in-page' }} guidedAutoMatch onGuidedAutoMatchEnd={onGuidedAutoMatchEnd}
      themeStyling={{ contextKey: 'theme', onRequest: vi.fn().mockResolvedValue(proposal) }}
      livePreview={{ availability: 'supported', onRequest, hasPreparedWindow: () => false }}
      saveSlot={{ container: footer, className: 'save' }}
    />);
    await waitFor(() => expect(onGuidedAutoMatchEnd).toHaveBeenCalledOnce());
    await waitFor(() => expect(onRequest).toHaveBeenCalledOnce());
    expect(screen.getByRole('button', { name: /Advanced setup/ })).toBeEnabled();
    expect(footer).toHaveTextContent('Save');
    expect(screen.getByRole('button', { name: /Preview site/ })).toBeEnabled();
    footer.remove();
  });

  it('saves the same matched theme placements that guided preview receives and reloads them', async () => {
    const themeId = 'gid://shopify/OnlineStoreTheme/190530617498';
    const source = { id: themeId, label: 'OV25 – Copy of Rise', kind: 'shopify-theme' as const, fingerprint: 'abc', files: ['templates/product.OV25_product.json'] };
    const selectors = { gallery: '.product__media-wrapper', price: '#ov25-configurator-price-container', name: '#ov25-configurator-name-container', variants: '#ov25-configurator-controls-container' };
    const proposal = { schemaVersion: 1 as const, source, summary: 'Test', style: { '--ov25-text-color': '#123456' }, palette: [], warnings: [], generatedAt: '2026-11-16T12:00:00.000Z', method: 'source' as const,
      placement: { schemaVersion: 1 as const, source, method: 'source' as const, generatedAt: '2026-11-16T12:00:00.000Z', warnings: [], targets: Object.entries(selectors).map(([key, selector]) => ({ key: key as 'gallery' | 'price' | 'name' | 'variants', selector, confidence: 'high' as const, reason: 'Known theme target', sourceFiles: source.files })) } };
    const onPreview = vi.fn();
    const onSave = vi.fn();
    const props = {
      hidePreview: true, onSave,
      guidedSelection: { layout: 'standard' as const, preset: 'in-page' as const },
      selectorThemes: { themes: [{ id: themeId, label: source.label, live: false }] },
      themeStyling: { contextKey: 'theme', onRequest: vi.fn().mockResolvedValue(proposal), themeSelection: { value: themeId, options: [{ value: themeId, label: source.label, live: false }], onChange: vi.fn() }, placement: { contextKey: 'theme', savedSettings: 'existing' as const } },
      livePreview: { availability: 'supported' as const, onRequest: onPreview, hasPreparedWindow: () => true },
    };
    const view = render(<ConfiguratorSetup {...props} guidedAutoMatch />);
    await waitFor(() => expect(onPreview).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    expect(onSave).toHaveBeenCalledOnce();
    const saved = onSave.mock.calls[0][0];
    expect(saved.standard.themeSelectors?.['190530617498']).toEqual(onPreview.mock.calls[0][0].payload.standard.themeSelectors?.['190530617498']);
    expect(saved.standard.themeSelectors?.['190530617498'].gallery.selector).toBe(selectors.gallery);
    expect(saved.standard.selectors.gallery.selector).toBe('.configurator-container');
    view.unmount();
    localStorage.clear();
    render(<ConfiguratorSetup {...props} initialConfig={saved} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Open preview/ })); });
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    expect(onSave.mock.calls[1][0].standard.themeSelectors).toEqual(saved.standard.themeSelectors);
  });

  it('shows everything when the preview can’t be opened, so the store isn’t stuck', async () => {
    const source = { id: 'test', label: 'Redesign', kind: 'shopify-theme' as const, fingerprint: 'abc', files: [] };
    const proposal = { schemaVersion: 1 as const, source, summary: 'Test', style: { '--ov25-text-color': '#123456' }, palette: [], warnings: [], generatedAt: '2026-10-27T12:00:00.000Z', method: 'source' as const };
    const onGuidedAutoMatchEnd = vi.fn();
    render(<ConfiguratorSetup
      guidedSelection={{ layout: 'standard', preset: 'in-page' }} guidedAutoMatch onGuidedAutoMatchEnd={onGuidedAutoMatchEnd}
      themeStyling={{ contextKey: 'theme', onRequest: vi.fn().mockResolvedValue(proposal) }}
      livePreview={{ availability: 'unsupported', onRequest: vi.fn(), message: 'Update the OV25 app to preview.' }}
    />);
    await waitFor(() => expect(onGuidedAutoMatchEnd).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button', { name: /Open preview/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Advanced setup/ })).toBeEnabled();
  });

  it('reports the restored draft type without first reporting the default Standard type', () => {
    const state = buildFormStateFromInitialPayload({});
    state.layout = 'bedConfigurator';
    localStorage.setItem('ov25-configurator-setup', JSON.stringify(state));
    const onPreviewLayoutChange = vi.fn();

    render(<ConfiguratorSetup hidePreview onPreviewLayoutChange={onPreviewLayoutChange} />);

    expect(onPreviewLayoutChange.mock.calls).toEqual([['bedConfigurator']]);
    fireEvent.click(screen.getByRole('button', { name: /Snap2/ }));
    fireEvent.click(screen.getByRole('button', { name: /Standard/ }));
    expect(onPreviewLayoutChange.mock.calls).toEqual([['bedConfigurator'], ['snap2'], ['standard']]);
  });

  it('reports a newly hydrated target once, including when both targets use the same type', () => {
    const onPreviewLayoutChange = vi.fn();
    const view = render(<ConfiguratorSetup hidePreview draftKey="shop-one" onPreviewLayoutChange={onPreviewLayoutChange} />);
    fireEvent.click(screen.getByRole('button', { name: /Snap2/ }));
    view.rerender(<ConfiguratorSetup hidePreview draftKey="shop-two" onPreviewLayoutChange={onPreviewLayoutChange} />);
    view.rerender(<ConfiguratorSetup hidePreview draftKey="shop-three" onPreviewLayoutChange={onPreviewLayoutChange} />);
    view.rerender(<ConfiguratorSetup hidePreview draftKey="shop-one" onPreviewLayoutChange={onPreviewLayoutChange} />);

    expect(onPreviewLayoutChange.mock.calls).toEqual([
      ['standard'], ['snap2'], ['standard'], ['standard'], ['snap2'],
    ]);
  });

  it('does not repeat reports or reset the draft and iframe when a host changes callback identity', () => {
    const reports = vi.fn();
    function Host() {
      const [reported, setReported] = React.useState<PreviewLayoutType>();
      const [, rerender] = React.useState(0);
      return <>
        <button onClick={() => rerender((value) => value + 1)}>Refresh host</button>
        <output>{reported}</output>
        <ConfiguratorSetup
          previewBaseUrl="https://demo.example/preview"
          onPreviewLayoutChange={(layout) => { reports(layout); setReported(layout); }}
        />
      </>;
    }
    render(<Host />);
    expect(reports.mock.calls).toEqual([['standard']]);
    fireEvent.click(screen.getByRole('button', { name: 'Use preset' }));
    const iframe = screen.getByTitle('Configurator preview');
    const draft = localStorage.getItem('ov25-configurator-setup');

    fireEvent.click(screen.getByRole('button', { name: 'Refresh host' }));

    expect(reports.mock.calls).toEqual([['standard']]);
    expect(screen.getByTitle('Configurator preview')).toBe(iframe);
    expect(localStorage.getItem('ov25-configurator-setup')).toBe(draft);
    expect(screen.getByRole('heading', { name: 'In-page' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Bed/ }));
    expect(reports.mock.calls).toEqual([['standard'], ['bedConfigurator']]);
  });
});
