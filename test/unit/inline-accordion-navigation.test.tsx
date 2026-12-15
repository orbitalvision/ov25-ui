import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OV25UIProvider, useOV25UI } from '../../src/contexts/ov25-ui-context';
import { AccordionVariants } from '../../src/components/VariantSelectMenu/AccordionVariants';
import ConfiguratorViewControls from '../../src/components/ConfiguratorViewControls';

function InlineOptions() {
  const { setConfiguratorState, isVariantsOpen, openSwatchBook, isSwatchBookOpen } = useOV25UI();
  React.useEffect(() => {
    setConfiguratorState({
      options: ['Feet', 'Fabric'].map(name => ({ id: name.toLowerCase(), name, groups: [] })),
    } as Parameters<typeof setConfiguratorState>[0]);
  }, [setConfiguratorState]);
  return <>
    <button onClick={openSwatchBook}>Swatches</button>
    {isSwatchBookOpen && <span>Book open</span>}
    {isVariantsOpen && <span>Drawer open</span>}
    <AccordionVariants mode="inline" />
    <ConfiguratorViewControls />
  </>;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(['inline', 'inline-sticky'] as const)('opens named %s sections without opening the drawer', mode => {
  const open = { current: null as null | ((name?: string) => void) };
  vi.stubGlobal('ov25OpenConfiguratorRef', open);
  render(<OV25UIProvider productLink={null} apiKey="test" configurationUuid="test"
    addToBasketFunction={vi.fn()} buyNowFunction={vi.fn()} buySwatchesFunction={vi.fn()}
    isProductGalleryStacked={false} hasConfigureButton={false} showCarousel={false}
    configuratorDisplayMode={mode} configuratorDisplayModeMobile={mode}>
    <InlineOptions />
  </OV25UIProvider>);
  const fabric = screen.getByRole('button', { name: 'Fabric' });
  const feet = screen.getByRole('button', { name: 'Feet' });
  expect(fabric).toHaveAttribute('aria-expanded', 'false');
  act(() => open.current!('fabric'));
  expect(fabric).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByText('Drawer open')).toBeNull();
  fireEvent.click(fabric);
  expect(fabric).toHaveAttribute('aria-expanded', 'false');
  act(() => open.current!('Fabric'));
  expect(fabric).toHaveAttribute('aria-expanded', 'true');
  act(() => open.current!('Feet'));
  expect(feet).toHaveAttribute('aria-expanded', 'true');
  expect(fabric).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(screen.getByText('Swatches'));
  expect(screen.getByText('Book open')).toBeInTheDocument();
  act(() => open.current!());
  expect(screen.queryByText('Book open')).toBeNull();
  expect(screen.queryByText('Drawer open')).toBeNull();
  expect(document.getElementById('ov25-desktop-fullscreen-button')).toBeVisible();
});
