import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import {
  sendMessageToIframe,
  toggleAR,
  CompatibleModule,
  compatibleModuleListsEqual,
  configuratorDisplayModeUsesInlineVariants,
  detectUserAgent,
  orderConfiguratorSelectionsWithNoneFirst,
} from '../utils/configurator-utils.js';
import { selectionVisibleForBedSizeFilter } from '../lib/bed/bed-variant-size-filter.js';
import { SaveSnap2Dialog } from '../components/SaveSnap2Dialog.js';
import {
  CarouselDisplayMode,
  CarouselLayout,
  VariantDisplayMode,
  VariantDisplayStyleOverlay,
} from '../types/config-enums.js';
import { stringSimilarity } from 'string-similarity-js';
import { launchARWithGLBBlob } from '../utils/launchARWithGLBBlob.js';
import { getProductCutoutImage, getProductGalleryImages, resolveImageUrl, type ProductImageInput } from '../lib/utils.js';
import {
  AUTO_CUTOUT_SELECT_ANGLE_MESSAGE,
  AUTO_CUTOUT_THUMBNAILS_MESSAGE,
  autoCutoutAngleByImageUrl,
  composeAutoCutoutGalleryImages,
  composeGalleryOrder,
  imageBitmapToObjectUrl,
  isAutoCutoutAngle,
  materialThumbnailFromConfiguratorState,
  type AutoCutoutAngle,
  type AutoCutoutThumbnail,
} from '../lib/auto-cutouts.js';
import type {
  BedPartSizeFilterFlags,
  OnChangePayload,
  UnifiedPricePayload,
  UnifiedSkuPayload,
  ElementSelector,
  SelectionDetailsDesktopDisplayMode,
  SelectionDetailsMobileDisplayMode,
} from '../types/inject-config.js';
import type { StringReplacementsConfig } from '../types/string-replacements.js';
import { normalizePricePayload, normalizeSkuPayload } from '../commerce/normalize-iframe-commerce.js';
import {
  isCheckoutPayloadReady,
  isUsableIframeSkuPayload,
} from '../commerce/iframe-commerce-readiness.js';
import {
  IFRAME_MSG_TRANSITION_SNAPSHOT,
  IFRAME_MSG_TRANSITION_SNAPSHOT_ERROR,
} from '../lib/config/iframe-transition-snapshot.js';
import {
  applyDisplayCurrencySymbolToPricePayload,
  DEFAULT_CURRENCY_SYMBOL,
} from '../lib/config/currency-display.js';
import { findIframeWithUniqueId, type ConfiguratorIframeScreenRect } from '../utils/configurator-dom-queries.js';
import {
  ANY_HOVER_CAPABILITY_MEDIA_QUERY,
  computeIsMobileViewport,
  computeSelectionDetailsUsesMobileMode,
} from '../utils/viewport-mobile.js';
import { resolveStringReplacement, type StringInterpolationVars } from '../lib/strings/resolve-string-replacement.js';
import {
  createStickyLayoutController,
  DEFAULT_STICKY_GAP,
  type StickyLayoutController,
  type StickyLayoutSnapshot,
} from '../lib/sticky-layout-controller.js';
import {
  createCarouselTargetController,
  resolveCarouselTargetSelectorForViewport,
  type CarouselTargetController,
} from '../lib/carousel-target-controller.js';
import {
  useStickyHostRelocation,
  type StickyHostRelocationMode,
} from '../hooks/useStickyHostRelocation.js';

function throttle<T extends (...args: any[]) => void>(
  fn: T,
  delay: number
): (...args: Parameters<T>) => void {
  let isThrottled = false;

  return (...args: Parameters<T>) => {
    if (!isThrottled) {
      fn(...args);
      isThrottled = true;
      setTimeout(() => {
        isThrottled = false;
      }, delay);
    }
  };
}

/**
 * `Element.closest()` stops at a shadow root, but page isolation can make a
 * shadow host (or one of its light-DOM ancestors) inert. Follow the composed
 * tree so focus is not restored while any such ancestor still blocks it.
 */
function hasInertComposedAncestor(element: HTMLElement): boolean {
  let current: Node | null = element;

  while (current) {
    if (current instanceof Element && current.hasAttribute('inert')) return true;
    if (current.parentNode) {
      current = current.parentNode;
    } else if (typeof ShadowRoot !== 'undefined' && current instanceof ShadowRoot) {
      current = current.host;
    } else {
      current = null;
    }
  }

  return false;
}

function useLocalStorage<T>(key: string, initialValue: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [storedValue, setStoredValue] = useState<T>(() => {
    try {
      const item = window.localStorage.getItem(key);
      return item ? JSON.parse(item) : initialValue;
    } catch (error) {
      console.error(`Error reading localStorage key "${key}":`, error);
      return initialValue;
    }
  });

  const setValue = useCallback((value: T | ((val: T) => T)) => {
    setStoredValue(prevValue => {
      try {
        const valueToStore = value instanceof Function ? value(prevValue) : value;
        window.localStorage.setItem(key, JSON.stringify(valueToStore));
        return valueToStore;
      } catch (error) {
        console.error(`Error setting localStorage key "${key}":`, error);
        return prevValue;
      }
    });
  }, [key]);

  return [storedValue, setValue];
}

// Define types
export type DrawerSizes = 'closed' | 'small' | 'large';
export type AnimationState = 'unavailable' | 'open' | 'close' | 'loop' | 'stop';
export type TransitionProxyMode = 'opening' | 'closing' | null;
export type DesktopConfiguratorDisplayMode =
  | 'inline'
  | 'inline-sticky'
  | 'sheet'
  | 'drawer'
  | 'variants-only-sheet'
  | 'modal'
  | 'inline-sheet';
export type MobileConfiguratorDisplayMode =
  | 'inline'
  | 'inline-sticky'
  | 'drawer'
  | 'modal'
  | 'variants-only-sheet';

export interface ProductFilters {
  [optionName: string]: {
    [filterKey: string]: Array<{
      value: string;
      checked: boolean;
    }>;
  };
}

export interface Product {
  id: string;
  name: string;
  price: number;
  discount: number;
  lowestPrice: number;
  metadata: any;
  configuratorThumbnail?: ProductImageInput | null;
}

export interface Selection {
  id: string;
  name: string;
  sku?: string;
  thumbnail?: string | null;
  miniThumbnails?: {
    small?: string | null;
    medium?: string | null;
    large?: string | null;
  } | null;
  price: number;
  blurHash: string;
  groupId?: string;
  filter?: {
    [key: string]: string[];
  }
  swatch?: Swatch;
  isVisible?: boolean;
  metadata?: { bedSize?: string };
}

export interface GroupPriceSummary {
  /** Whole configured-product total in pence, including discounts and rounding. */
  totalPrice: number;
  /** Pence above the cheapest available group in this option; absent if the baseline is unknown. */
  upgradePrice?: number;
  currency: 'GBP';
  isFrom: boolean;
}

export interface Group {
  priceSummary?: GroupPriceSummary;
  id: string;
  name: string;
  selections: Selection[];
  isVisible?: boolean;
}

export interface Option {
  id: string;
  name: string;
  groups: Group[];
  hasNonOption?: boolean;
  isVisible?: boolean;
}

export interface ConfiguratorState {
  options: Option[];
  selectedSelections: Array<{
    optionId: string;
    groupId: string;
    selectionId: string;
  }>;
  configuratorSettings: {
    swatchSettings: SwatchRulesData;
    availableProductFilters: {
      [key: string]: string[];
    };
  };
  snap2Objects: any[];
}

export interface SizeOption {
  id: 'size';
  name: 'size';
  groups: [{
    id: 'size-group';
    selections: Array<{
      id: string;
      name: string;
      price: number;
      thumbnail?: string;
    }>;
  }];
  hasNonOption?: boolean;
}

export interface Discount {
  percentage: number;
  amount: number;
  formattedAmount: string;
}

export interface SwatchMaterial {
  id: number;
  name: string;
  type: string;
  range: string;
  supplier: string;
  colors: string[];
  palette: unknown[];
  dominantColorHex: string | null;
  aiTags: unknown[];
  caption: string | null;
}

export interface Swatch {
  name: string;
  option: string;
  /** Backend ids are numeric; older cached entries may contain strings. */
  manufacturerId: string | number;
  group?: string | null;
  description?: string | null;
  sku?: string | null;
  /** Retailer-authored values keyed by swatchSettings.parameters[].id. */
  metadata?: Record<string, string> | null;
  /** Derived material data. Only the customer-facing range and supplier are displayed. */
  material?: SwatchMaterial | null;
  thumbnail?: {
    blurHash?: string | null;
    thumbnail?: string | null;
    miniThumbnails?: {
      large?: string | null;
      medium?: string | null;
      small?: string | null;
    } | null;
  } | null;
}

export type SelectionDetailsDisplayMode = SelectionDetailsDesktopDisplayMode;

export interface SelectionDetailsItem {
  id: string;
  optionId?: string;
  groupId?: string;
  name: string;
  image?: string | null;
  isSelected?: boolean;
  selection: Selection;
  swatch?: Swatch;
}

export interface SelectionDetailsState {
  item: SelectionDetailsItem;
  trigger: HTMLElement;
  onApply: () => void;
  /** Product active when this detail request opened. Guards delayed preload work. */
  productId?: string;
  displayMode: Exclude<SelectionDetailsDisplayMode, 'none'>;
  pinned: boolean;
  instant: boolean;
  requestId: number;
}

export type SwatchParameter = {
  id: string;
  label: string;
};

export type SwatchRulesData = {
  freeSwatchLimit: number;
  canExeedFreeLimit: boolean;
  pricePerSwatch: number;
  minSwatches: number;
  maxSwatches: number;
  enabled: boolean;
  /** Ordered retailer-authored fields available for each swatch. */
  parameters?: SwatchParameter[];
}

/**
 * Compare swatches using the database uniqueness tuple. Entries saved before
 * `group` was exposed remain a wildcard for that field so existing books can
 * still be removed rather than becoming orphaned.
 */
export function swatchesMatch(a: Swatch, b: Swatch): boolean {
  const baseMatches =
    String(a.manufacturerId) === String(b.manufacturerId) &&
    a.name === b.name &&
    a.option === b.option;
  if (!baseMatches) return false;
  if (a.group == null || b.group == null) return true;
  return a.group === b.group;
}

// Context type
interface OV25UIContextType {
  // Shadow DOM references
  shadowDOMs?: {
    mobileDrawer?: ShadowRoot;
    snap2CheckoutSheet?: ShadowRoot;
    configuratorViewControls?: ShadowRoot;
    popoverPortal?: ShadowRoot;
    modalPortal?: ShadowRoot;
    swatchbookPortal?: ShadowRoot;
    selectionDetailsPortal?: ShadowRoot;
  };
  cssString?: string;
  // State
  products: Product[];
  currentProductId?: string;
  configuratorState?: ConfiguratorState;
  selectedSelections: Array<{
    optionId: string;
    groupId?: string;
    selectionId: string;
  }>;
  activeOptionId: string | null;
  quantity: number;
  price: number;
  subtotal: number;
  formattedPrice: string;
  formattedSubtotal: string;
  /** False until the configurator's first normalized CURRENT_PRICE; price fields are placeholder zeros until then. */
  hasReceivedPrice: boolean;
  /** False until the configurator has supplied a usable CURRENT_SKU for the current configuration. */
  hasReceivedSku: boolean;
  /** Checkout callbacks are safe only once the current configuration has both a price and a SKU. */
  isCheckoutPayloadReady: boolean;
  discount: Discount;
  galleryIndex: number;
  currentSku: any;
  range: any;
  drawerSize: DrawerSizes;
  isVariantsOpen: boolean;
  isDrawerOrDialogOpen: boolean;
  galleryCarouselFullscreenImage: string | null;
  setGalleryCarouselFullscreenImage: React.Dispatch<React.SetStateAction<string | null>>;
  /** Last frame from the iframe shown in the gallery slot while the iframe moves to sheet/modal. */
  configuratorTransitionProxyBitmap: ImageBitmap | null;
  configuratorTransitionProxyMode: TransitionProxyMode;
  /** Captured sheet/modal iframe bounds; closing proxy is portaled here and slides/fades with the shell. */
  configuratorClosingProxyRect: ConfiguratorIframeScreenRect | null;
  useInstantIframeCloseRestore: boolean;
  setConfiguratorTransitionProxyBitmap: (bitmap: ImageBitmap | null) => void;
  setConfiguratorTransitionProxyMode: (mode: TransitionProxyMode) => void;
  setConfiguratorClosingProxyRect: (rect: ConfiguratorIframeScreenRect | null) => void;
  setUseInstantIframeCloseRestore: React.Dispatch<React.SetStateAction<boolean>>;
  releaseConfiguratorTransitionProxy: () => void;
  /** Stacked gallery: next close sync should skip the legacy 500ms wait (instant iframe restore). Set in useIframePositioning; consumed in ProductGallery. */
  stackedGalleryCloseSyncImmediateRef: React.MutableRefObject<boolean>;
  arPreviewLink: string | null;
  error: Error | null;
  canAnimate: boolean;
  animationState: AnimationState;
  iframeRef: React.RefObject<HTMLIFrameElement>;
  isMobile: boolean;
  /** Details use the mobile interaction/surface on touch-only tablets without changing the main shell layout. */
  selectionDetailsUsesMobileMode: boolean;
  deferThreeD: boolean;
  /** True when gallery mounts in the hidden preload container (no page slot): modal open should not wait on iframe ImageBitmap. */
  configuratorGalleryIsDeferred: boolean;
  showOptional: boolean;
  hidePricing: boolean;
  disableAddToCart: boolean;
  disableBuyNow: boolean;
  hideAr: boolean;
  hideGestureHint: boolean;
  // Coming from injectConfigurator options
  productLink: string | null;
  apiKey: string;
  configurationUuid: string | null;
  stringReplacements?: StringReplacementsConfig;
  /** OV25 bed iframe: `bedAllowNone` query segment (omit when all parts may use None). */
  bedAllowNoneQueryValue?: string;
  /** Dining iframe display option. Omitted unless explicitly false. */
  diningShowAttachmentPoints?: boolean;
  /** Bed iframe: latest size from `CURRENT_BED_SIZE` postMessage (`null` until first message or non-bed). */
  currentBedSize: string | null;
  /** When true for a part, selections in that option hide if `metadata.bedSize` ≠ {@link currentBedSize}. */
  bedFilterSelectionsByCurrentSize: BedPartSizeFilterFlags;
  /** Display symbol for prices; see inject `flags.currencySymbol`. */
  currencySymbol: string;
  buyNowFunction: (payload?: OnChangePayload) => void;
  addToBasketFunction: (payload?: OnChangePayload) => void;
  buySwatches: () => void;
  images?: ProductImageInput[];
  logoURL?: string;
  hideLogo: boolean;
  isProductGalleryStacked: boolean;
  carouselLayout: CarouselLayout;
  carouselLayoutMobile: CarouselLayout;
  carouselMaxImagesDesktop?: number;
  carouselMaxImagesMobile?: number;
  carouselAutoCutouts: boolean;
  /** Material shot + live cutouts for the shopper's current build; empty unless auto cutouts are on. */
  autoCutoutMaterialImages: ProductImageInput[];
  autoCutoutImages: ProductImageInput[];
  /** Gallery image URL -> the angle it was captured at, for cutout tiles only. */
  autoCutoutAngleByImage: Map<string, AutoCutoutAngle>;
  /** Orbits the live viewer to a captured angle; `null` restores free orbit. */
  selectAutoCutoutAngle: (yawDeg: number | null) => void;
  showCarousel: boolean;
  mobileLogoURL?: string;
  uniqueId?: string;
  initialiseMenuUsesExternalSelector?: boolean;

  // Computed values
  currentProduct?: Product;
  sizeOption: SizeOption;
  activeOption?: Option;
  availableProductFilters?: ProductFilters;
  optionHasVisibleFilters: (option: { id: string; name: string }) => boolean;
  showFilters?: boolean;
  allOptions: (Option | SizeOption)[];
  allOptionsWithoutModules: (Option | SizeOption)[];
  variantPanelOptions: (Option | SizeOption)[];
  galleryIndexToUse: number;
  filteredActiveOption?: Option | null;
  searchQueries: { [optionId: string]: string };
  selectedSwatches: Swatch[];
  swatchRulesData: SwatchRulesData;
  isSwatchBookOpen: boolean;
  swatchBookFlash: 'destructive' | 'cta' | null;
  setSwatchBookFlash: React.Dispatch<React.SetStateAction<'destructive' | 'cta' | null>>;
  hasSelectionsWithSwatches: boolean;
  availableCameras: Array<{
    id: string;
    displayName: string;
  }>;
  availableLights: Array<{
    id: string;
    displayName: string;
  }>;
  // Snap2 state
  isSnap2Mode: boolean;
  /** Latest normalized price payload from CURRENT_PRICE; drives Snap2 checkout sheet line items. */
  commercePriceSnapshot: UnifiedPricePayload | null;
  isSnap2CheckoutSheetOpen: boolean;
  setIsSnap2CheckoutSheetOpen: React.Dispatch<React.SetStateAction<boolean>>;
  snap2SaveResponse: { success: boolean; shareUrl?: string; error?: string } | null;
  isModalOpen: boolean;
  controlsHidden: boolean;
  hasConfigureButton: boolean;
  useInlineVariantControls: boolean;
  configuratorDisplayMode: DesktopConfiguratorDisplayMode;
  configuratorDisplayModeMobile: MobileConfiguratorDisplayMode;
  stickyLayoutActive: boolean;
  stickyLayoutSnapshot: StickyLayoutSnapshot | null;
  carouselTarget: HTMLElement | null;
  setStickyOptionHeader: (element: HTMLElement | null) => void;
  /** Registers the inline-sticky carousel host so its height can be measured. */
  setStickyCarouselHost: (element: HTMLElement | null) => void;
  useSimpleVariantsSelector: boolean;
  /** Drawer trigger: single Configure button or per-option buttons (ProductOptionsGroup). */
  configuratorTriggerStyle: 'single-button' | 'split-buttons';
  variantDisplayStyleMobile: VariantDisplayMode;
  variantDisplayStyleInline: VariantDisplayStyleOverlay;
  variantDisplayStyleInlineMobile: VariantDisplayStyleOverlay;
  variantDisplayStyleOverlay: VariantDisplayStyleOverlay;
  variantDisplayStyleOverlayMobile: VariantDisplayStyleOverlay;
  selectionDetailsDisplayMode: SelectionDetailsDisplayMode;
  selectionDetailsState: SelectionDetailsState | null;
  snap2VariantSheetSide: 'left' | 'right';
  snap2ModuleSheetPosition: 'left' | 'right' | 'bottom';
  snap2ModulesEmbedInVariantSheet: boolean;
  shareDialogTrigger: 'none' | 'save-button' | 'modal-close';
  skipNextDrawerCloseRef: React.MutableRefObject<boolean>;
  skipNextShareClickRef: React.MutableRefObject<boolean>;
  expandToOptionIdOnOpen: string | null;
  setExpandToOptionIdOnOpen: React.Dispatch<React.SetStateAction<string | null>>;
  preloading: boolean;
  setPreloading: (preloading: boolean) => void;
  resetIframe: () => void;
  iframeResetKey: number;
  configureHandlerRef: React.MutableRefObject<(() => void) | null>;
  // Module selection state
  compatibleModules: CompatibleModule[] | null;
  isModuleSelectionLoading: boolean;
  selectedModuleType: 'all' | 'middle' | 'corner' | 'end';
  isModulePanelOpen: boolean;
  // Methods
  setProducts: React.Dispatch<React.SetStateAction<Product[]>>;
  setCurrentProductId: React.Dispatch<React.SetStateAction<string | undefined>>;
  setConfiguratorState: React.Dispatch<React.SetStateAction<ConfiguratorState | undefined>>;
  setSelectedSelections: React.Dispatch<React.SetStateAction<Array<{
    optionId: string;
    groupId?: string;
    selectionId: string;
  }>>>;
  setActiveOptionId: React.Dispatch<React.SetStateAction<string | null>>;
  setQuantity: React.Dispatch<React.SetStateAction<number>>;
  setPrice: React.Dispatch<React.SetStateAction<number>>;
  setSubtotal: React.Dispatch<React.SetStateAction<number>>;
  setDiscount: React.Dispatch<React.SetStateAction<Discount>>;
  setGalleryIndex: React.Dispatch<React.SetStateAction<number>>;
  setCurrentSku: React.Dispatch<React.SetStateAction<any>>;
  setRange: React.Dispatch<React.SetStateAction<any>>;
  setDrawerSize: React.Dispatch<React.SetStateAction<DrawerSizes>>;
  setIsVariantsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setIsDrawerOrDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setArPreviewLink: React.Dispatch<React.SetStateAction<string | null>>;
  setError: React.Dispatch<React.SetStateAction<Error | null>>;
  setCanAnimate: React.Dispatch<React.SetStateAction<boolean>>;
  setAnimationState: React.Dispatch<React.SetStateAction<AnimationState>>;
  setAvailableProductFilters: React.Dispatch<React.SetStateAction<ProductFilters>>;
  setSearchQuery: (optionId: string, query: string) => void;
  setSelectedSwatches: React.Dispatch<React.SetStateAction<Swatch[]>>;
  setSwatchRulesData: React.Dispatch<React.SetStateAction<SwatchRulesData>>;
  toggleSwatch: (swatch: Swatch) => void;
  isSwatchSelected: (swatch: Swatch) => boolean;
  openSelectionDetails: (request: {
    item: SelectionDetailsItem;
    trigger: HTMLElement;
    onApply: () => void;
    pinned?: boolean;
    instant?: boolean;
  }) => void;
  /**
   * Starts iframe preloading only after SelectionDetailsSurface has displayed
   * its primary image. The request ID prevents stale image events from
   * preloading a selection that has since been closed or replaced.
   */
  preloadSelectionDetails: (requestId: number) => void;
  /**
   * Keeps an already-started tooltip preview warm when its card immediately
   * applies that same selection. This prevents its close path from cancelling
   * work that the selection action is about to use.
   */
  commitSelectionDetailsPreload: (requestId: number) => void;
  closeSelectionDetails: (returnFocus?: boolean) => void;
  pinSelectionDetails: () => void;
  scheduleSelectionDetailsClose: (delay?: number) => void;
  cancelSelectionDetailsClose: () => void;
  markSelectionDetailsApplied: (item: SelectionDetailsItem) => void;
  isSelectionDetailsApplied: (item: SelectionDetailsItem) => boolean;
  setIsSwatchBookOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setAvailableCameras: React.Dispatch<React.SetStateAction<Array<{
    id: string;
    displayName: string;
  }>>>;
  selectCamera: (cameraId: string) => void;
  setAvailableLights: React.Dispatch<React.SetStateAction<Array<{
    id: string;
    displayName: string;
  }>>>;
  selectLightGroup: (subGroupId: string) => void;
  setSnap2SaveResponse: React.Dispatch<React.SetStateAction<{ success: boolean; shareUrl?: string; error?: string } | null>>;
  setIsModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setControlsHidden: React.Dispatch<React.SetStateAction<boolean>>;
  setHasConfigureButton: React.Dispatch<React.SetStateAction<boolean>>;
  setShareDialogTrigger: React.Dispatch<React.SetStateAction<'none' | 'save-button' | 'modal-close'>>;
  toggleHideAll: () => void;
  // Module selection methods
  setCompatibleModules: React.Dispatch<React.SetStateAction<CompatibleModule[] | null>>;
  setIsModuleSelectionLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setSelectedModuleType: React.Dispatch<React.SetStateAction<'all' | 'middle' | 'corner' | 'end'>>;
  setIsModulePanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  // Actions
  handleSelectionSelect: (selection: Selection, optionId?: string) => void;
  handleOptionClick: (optionId: string) => void;
  handleNextOption: () => void;
  handlePreviousOption: () => void;
  getSelectedValue: (option: Option | SizeOption) => string;
  /** Selected value looked up by option id, falling back to option display name. Empty string when nothing is selected yet. */
  getSelectedValueForOption: (optionIdOrName: string) => string;
  toggleAR: () => void;
  cleanupConfigurator: () => void;
  applySearchAndFilters: (option: Option | SizeOption, optionId: string) => Option | SizeOption;
  /** Close the swatch book and show the variant controls. Optionally focus an option by name (case insensitive). */
  openConfigurator: (optionName?: string) => void;
  /** Open configurator or Snap2 modal based on product type. For useSimpleVariantsSelector single button. */
  openConfiguratorOrSnap2: () => void;
  /** Close the variant configurator drawer. For use by custom buttons. */
  closeConfigurator: () => void;
  /** Open the swatch book. Exposed for custom buttons. */
  openSwatchBook: () => void;
  /** Close the swatch book. Exposed for custom buttons. */
  closeSwatchBook: () => void;
  /** Resolve a configured replacement by key. */
  getString: (key: string, vars?: StringInterpolationVars, fallback?: string) => string;
}

// Create the context
const OV25UIContext = createContext<OV25UIContextType | undefined>(undefined);

// Create a function to create unique contexts for multiple configurators
export const createUniqueContext = (uniqueId: string) => {
  return createContext<OV25UIContextType | undefined>(undefined);
};

// Context provider component
export const OV25UIProvider: React.FC<{ 
  children: React.ReactNode, 
  productLink: string | null, 
  apiKey: string, 
  configurationUuid: string,
  stringReplacements?: StringReplacementsConfig,
  bedAllowNoneQueryValue?: string,
  diningShowAttachmentPoints?: boolean,
  bedFilterSelectionsByCurrentSize?: BedPartSizeFilterFlags,
  buyNowFunction: (payload?: OnChangePayload) => void,
  addToBasketFunction: (payload?: OnChangePayload) => void,
  buySwatchesFunction: (swatches: Swatch[], swatchRulesData: SwatchRulesData) => void,
  onChange?: (payload: OnChangePayload) => void,
  images?: ProductImageInput[],
  deferThreeD?: boolean,
  showOptional?: boolean,
  hidePricing?: boolean,
  disableAddToCart?: boolean,
  disableBuyNow?: boolean,
  hideAr?: boolean,
  hideGestureHint?: boolean,
  forceMobile?: boolean,
  /** Set by injection when flags.autoOpen applies; each new value opens this configurator once. */
  autoOpenRequestId?: number,
  logoURL?: string,
  hideLogo?: boolean,
  isProductGalleryStacked: boolean,
  carouselDisplayMode?: CarouselDisplayMode,
  carouselDisplayModeMobile?: CarouselDisplayMode,
  carouselMaxImagesDesktop?: number,
  carouselMaxImagesMobile?: number,
  carouselAutoCutouts?: boolean,
  /** @deprecated Use carouselDisplayMode */
  carouselLayout?: CarouselDisplayMode,
  showCarousel?: boolean,
  hasConfigureButton: boolean,
  mobileLogoURL?: string,
  uniqueId?: string,
  useInlineVariantControls?: boolean,
  useInlineVariantControlsMobile?: boolean,
  configuratorDisplayMode?: DesktopConfiguratorDisplayMode,
  configuratorDisplayModeMobile?: MobileConfiguratorDisplayMode,
  useSimpleVariantsSelector?: boolean,
  configuratorTriggerStyle?: 'single-button' | 'split-buttons',
  configuratorTriggerStyleMobile?: 'single-button' | 'split-buttons',
  variantDisplayStyle?: VariantDisplayMode,
  variantDisplayStyleMobile?: VariantDisplayMode,
  variantDisplayStyleInline?: VariantDisplayStyleOverlay,
  variantDisplayStyleInlineMobile?: VariantDisplayStyleOverlay,
  variantDisplayStyleOverlay?: VariantDisplayStyleOverlay,
  variantDisplayStyleOverlayMobile?: VariantDisplayStyleOverlay,
  selectionDetailsDisplayModeDesktop?: SelectionDetailsDesktopDisplayMode,
  selectionDetailsDisplayModeMobile?: SelectionDetailsMobileDisplayMode,
  /** Normalized option keys (id or name, lowercase) to hide from variant UI; defaults stay from iframe. */
  hideVariantOptions?: string[],
  shadowDOMs?: {
    mobileDrawer?: ShadowRoot;
    snap2CheckoutSheet?: ShadowRoot;
    configuratorViewControls?: ShadowRoot;
    popoverPortal?: ShadowRoot;
    modalPortal?: ShadowRoot;
    swatchbookPortal?: ShadowRoot;
    selectionDetailsPortal?: ShadowRoot;
  },
  cssString?: string,
  configuratorGalleryIsDeferred?: boolean,
  /** Display symbol for iframe price strings; default £. */
  currencySymbol?: string,
  snap2VariantSheetSideDesktop?: 'left' | 'right',
  snap2VariantSheetSideMobile?: 'left' | 'right',
  snap2ModulePanelPositionDesktop?: 'left' | 'right' | 'bottom',
  snap2ModulePanelPositionMobile?: 'left' | 'right' | 'bottom',
  initialiseMenuUsesExternalSelector?: boolean,
  galleryHost?: HTMLElement | null,
  variantsHost?: HTMLElement | null,
  headerSelector?: string,
  desktopCarouselTargetSelector?: ElementSelector,
  mobileCarouselTargetSelector?: ElementSelector,
}> = ({ 
  children,
  productLink,
  apiKey,
  configurationUuid,
  stringReplacements,
  bedAllowNoneQueryValue,
  diningShowAttachmentPoints,
  bedFilterSelectionsByCurrentSize: bedFilterSelectionsByCurrentSizeProp,
  buyNowFunction,
  addToBasketFunction,
  buySwatchesFunction,
  onChange,
  images,
  deferThreeD = false,
  configuratorGalleryIsDeferred = false,
  showOptional = false,
  hidePricing = false,
  disableAddToCart = false,
  disableBuyNow = false,
  hideAr = false,
  hideGestureHint = false,
  forceMobile = false,
  autoOpenRequestId,
  logoURL,
  hideLogo = false,
  isProductGalleryStacked,
  carouselDisplayMode: carouselDisplayModeProp,
  carouselDisplayModeMobile: carouselDisplayModeMobileProp,
  carouselMaxImagesDesktop,
  carouselMaxImagesMobile,
  carouselAutoCutouts = false,
  carouselLayout: carouselLayoutProp,
  showCarousel = true,
  hasConfigureButton,
  mobileLogoURL,
  uniqueId,
  useInlineVariantControls = false,
  useInlineVariantControlsMobile: useInlineVariantControlsMobileProp,
  configuratorDisplayMode = 'sheet',
  configuratorDisplayModeMobile: configuratorDisplayModeMobileProp,
  useSimpleVariantsSelector = true,
  configuratorTriggerStyle = 'single-button',
  configuratorTriggerStyleMobile: configuratorTriggerStyleMobileProp,
  variantDisplayStyle,
  variantDisplayStyleMobile: variantDisplayStyleMobileProp,
  variantDisplayStyleInline: variantDisplayStyleInlineProp,
  variantDisplayStyleInlineMobile: variantDisplayStyleInlineMobileProp,
  variantDisplayStyleOverlay: variantDisplayStyleOverlayProp,
  variantDisplayStyleOverlayMobile: variantDisplayStyleOverlayMobileProp,
  selectionDetailsDisplayModeDesktop = 'none',
  selectionDetailsDisplayModeMobile = 'none',
  hideVariantOptions = [],
  shadowDOMs,
  cssString,
  currencySymbol = DEFAULT_CURRENCY_SYMBOL,
  snap2VariantSheetSideDesktop: snap2VariantSheetSideDesktopProp = 'right',
  snap2VariantSheetSideMobile: snap2VariantSheetSideMobileProp,
  snap2ModulePanelPositionDesktop: snap2ModulePanelPositionDesktopProp = 'bottom',
  snap2ModulePanelPositionMobile: snap2ModulePanelPositionMobileProp,
  initialiseMenuUsesExternalSelector = false,
  galleryHost = null,
  variantsHost = null,
  headerSelector,
  desktopCarouselTargetSelector,
  mobileCarouselTargetSelector,
}) => {
  const effectiveCurrencySymbol =
    String(currencySymbol).trim() || DEFAULT_CURRENCY_SYMBOL;

  const carouselLayout = carouselDisplayModeProp ?? carouselLayoutProp ?? CarouselDisplayMode.Stacked;
  const carouselLayoutMobile = carouselDisplayModeMobileProp ?? carouselDisplayModeProp ?? carouselLayoutProp ?? CarouselDisplayMode.Stacked;
  const variantDisplayStyleMobile = variantDisplayStyleMobileProp ?? variantDisplayStyle ?? VariantDisplayMode.Tree;
  const listLikeStyles: VariantDisplayMode[] = [VariantDisplayMode.Wizard, VariantDisplayMode.GuidedOverview, VariantDisplayMode.List, VariantDisplayMode.Tabs, VariantDisplayMode.Accordion, VariantDisplayMode.Tree];
  const isListLike = variantDisplayStyle != null && listLikeStyles.includes(variantDisplayStyle);
  const isListLikeMobile = variantDisplayStyleMobile != null && listLikeStyles.includes(variantDisplayStyleMobile);
  const variantDisplayStyleInline: VariantDisplayStyleOverlay = isListLike ? (variantDisplayStyle as VariantDisplayStyleOverlay) : (variantDisplayStyleInlineProp ?? VariantDisplayStyleOverlay.Wizard);
  const variantDisplayStyleOverlay: VariantDisplayStyleOverlay = isListLike ? (variantDisplayStyle as VariantDisplayStyleOverlay) : (variantDisplayStyleOverlayProp ?? VariantDisplayStyleOverlay.Tree);
  const variantDisplayStyleInlineMobile: VariantDisplayStyleOverlay = variantDisplayStyleInlineMobileProp ?? (isListLikeMobile ? (variantDisplayStyleMobile as VariantDisplayStyleOverlay) : variantDisplayStyleInline);
  const variantDisplayStyleOverlayMobile: VariantDisplayStyleOverlay = variantDisplayStyleOverlayMobileProp ?? (isListLikeMobile ? (variantDisplayStyleMobile as VariantDisplayStyleOverlay) : variantDisplayStyleOverlay);
  const isSnap2ProductLink = productLink?.startsWith('snap2/') || false;
  const hideVariantOptionKeys = useMemo(
    () => new Set(hideVariantOptions.filter(Boolean)),
    [hideVariantOptions]
  );
  const isVariantOptionHidden = useCallback(
    (opt: { id: string; name: string }) => {
      if (hideVariantOptionKeys.size === 0) return false;
      const id = String(opt.id).toLowerCase();
      const name = String(opt.name).toLowerCase();
      return hideVariantOptionKeys.has(id) || hideVariantOptionKeys.has(name);
    },
    [hideVariantOptionKeys]
  );

  const bedFilterSelectionsByCurrentSize = useMemo<BedPartSizeFilterFlags>(
    () => ({
      headboard: Boolean(bedFilterSelectionsByCurrentSizeProp?.headboard),
      base: Boolean(bedFilterSelectionsByCurrentSizeProp?.base),
      mattress: Boolean(bedFilterSelectionsByCurrentSizeProp?.mattress),
    }),
    [
      bedFilterSelectionsByCurrentSizeProp?.headboard,
      bedFilterSelectionsByCurrentSizeProp?.base,
      bedFilterSelectionsByCurrentSizeProp?.mattress,
    ],
  );

  // State definitions
  const [products, setProducts] = useState<Product[]>([]);
  const [currentProductId, setCurrentProductId] = useState<string>();
  const currentProductIdRef = useRef<string | undefined>(currentProductId);
  currentProductIdRef.current = currentProductId;
  const [configuratorState, setConfiguratorState] = useState<ConfiguratorState>();
  // The message listener is installed once; read the live flag through a ref so turning auto
  // cutouts off mid-session drops incoming sets instead of leaking their bitmaps.
  const carouselAutoCutoutsRef = useRef(carouselAutoCutouts);
  carouselAutoCutoutsRef.current = carouselAutoCutouts;
  // Live angle thumbnails. The configurator sends the COMPLETE set every time the configuration
  // settles, so each arrival replaces the previous one and revokes its object URLs.
  const [autoCutoutThumbnails, setAutoCutoutThumbnails] = useState<AutoCutoutThumbnail[]>([]);
  const autoCutoutThumbnailsRef = useRef<AutoCutoutThumbnail[]>([]);
  const autoCutoutCaptureVersionRef = useRef(0);
  const replaceAutoCutoutThumbnails = useCallback((next: AutoCutoutThumbnail[]) => {
    const previous = autoCutoutThumbnailsRef.current;
    autoCutoutThumbnailsRef.current = next;
    setAutoCutoutThumbnails(next);
    previous.forEach(({ imageUrl }) => URL.revokeObjectURL(imageUrl));
  }, []);
  useEffect(() => () => {
    autoCutoutCaptureVersionRef.current += 1;
    autoCutoutThumbnailsRef.current.forEach(({ imageUrl }) => URL.revokeObjectURL(imageUrl));
    autoCutoutThumbnailsRef.current = [];
  }, []);
  const [selectedSelections, setSelectedSelections] = useState<Array<{
    optionId: string;
    groupId?: string;
    selectionId: string;
  }>>([]);
  const [activeOptionId, setActiveOptionId] = useState<string | null>(null);
  const [expandToOptionIdOnOpen, setExpandToOptionIdOnOpen] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [price, setPrice] = useState(0);
  const [subtotal, setSubtotal] = useState(0);
  const [discount, setDiscount] = useState<Discount>(() => ({
    percentage: 0,
    amount: 0,
    formattedAmount: `${effectiveCurrencySymbol}0.00`,
  }));
  const [formattedPrice, setFormattedPrice] = useState<string>(
    () => `${effectiveCurrencySymbol}0.00`,
  );
  /** Pricing lives in the configurator, so every price field above is a placeholder zero until a
   * normalized CURRENT_PRICE arrives. Consumers must hide that placeholder rather than show a
   * real-looking free-product price. */
  const [hasReceivedPrice, setHasReceivedPrice] = useState(false);
  const [hasReceivedSku, setHasReceivedSku] = useState(false);
  const [formattedSubtotal, setFormattedSubtotal] = useState<string>(
    () => `${effectiveCurrencySymbol}0.00`,
  );
  const [currentSku, setCurrentSku] = useState<any>(null);
  const [range, setRange] = useState<any>(null);
  const [currentBedSize, setCurrentBedSize] = useState<string | null>(null);
  const [drawerSize, setDrawerSize] = useState<DrawerSizes>("closed");
  const [isVariantsOpen, setIsVariantsOpen] = useState(false);
  const [isDrawerOrDialogOpen, setIsDrawerOrDialogOpen] = useState(false);
  const [galleryCarouselFullscreenImage, setGalleryCarouselFullscreenImage] = useState<string | null>(null);
  const [configuratorTransitionProxyBitmap, setConfiguratorTransitionProxyBitmapState] = useState<ImageBitmap | null>(null);
  const [configuratorTransitionProxyMode, setConfiguratorTransitionProxyModeState] = useState<TransitionProxyMode>(null);
  const [configuratorClosingProxyRect, setConfiguratorClosingProxyRectState] = useState<ConfiguratorIframeScreenRect | null>(null);
  const [useInstantIframeCloseRestore, setUseInstantIframeCloseRestore] = useState(false);

  const setConfiguratorTransitionProxyMode = useCallback((mode: TransitionProxyMode) => {
    if (mode === 'opening') {
      setConfiguratorClosingProxyRectState(null);
    }
    setConfiguratorTransitionProxyModeState(mode);
  }, []);

  const setConfiguratorClosingProxyRect = useCallback((rect: ConfiguratorIframeScreenRect | null) => {
    setConfiguratorClosingProxyRectState(rect);
  }, []);
  const [arPreviewLink, setArPreviewLink] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [canAnimate, setCanAnimate] = useState<boolean>(false);
  const [animationState, setAnimationState] = useState<AnimationState>('unavailable');
  const iframeRef = useRef<HTMLIFrameElement>(null!);
  const [isMobile, setIsMobile] = useState(
    computeIsMobileViewport({
      width: window.innerWidth,
      height: window.innerHeight,
      forceMobile,
      isSnap2: isSnap2ProductLink,
    })
  );
  const selectionDetailsCanHoverRef = useRef(
    window.matchMedia?.(ANY_HOVER_CAPABILITY_MEDIA_QUERY).matches ?? true,
  );
  const showCarouselForViewport =
    showCarousel &&
    (isMobile ? carouselLayoutMobile : carouselLayout) !== CarouselDisplayMode.None;
  useLayoutEffect(() => {
    if (!showCarouselForViewport && galleryCarouselFullscreenImage != null) {
      setGalleryCarouselFullscreenImage(null);
    }
  }, [showCarouselForViewport, galleryCarouselFullscreenImage]);
  const [pendingProductId, setPendingProductId] = useState<string | null>(null);
  const [availableProductFilters, setAvailableProductFilters] = useState<ProductFilters>({});
  const [showFilters, setShowFilters] = useState<boolean>(false);
  const [searchQueries, setSearchQueries] = useState<{ [optionId: string]: string }>({});
  const [availableCameras, setAvailableCameras] = useState<Array<{
    id: string;
    displayName: string;
  }>>([]);
  const [availableLights, setAvailableLights] = useState<Array<{
    id: string;
    displayName: string;
  }>>([]);
  const isSelectingProduct = useRef(false);

  const [selectedSwatches, setSelectedSwatches] = useLocalStorage<Swatch[]>('ov25-selected-swatches', []);
  const selectionDetailsUsesMobileMode = computeSelectionDetailsUsesMobileMode({
    isMobile,
    canHover: selectionDetailsCanHoverRef.current,
  });
  const selectionDetailsDisplayMode: SelectionDetailsDisplayMode = selectionDetailsUsesMobileMode
    ? selectionDetailsDisplayModeMobile
    : selectionDetailsDisplayModeDesktop;
  const [selectionDetailsState, setSelectionDetailsState] = useState<SelectionDetailsState | null>(null);
  const [selectionDetailsAppliedByScope, setSelectionDetailsAppliedByScope] = useState<Record<string, {
    selectionId: string;
    previousSelectionId?: string;
    optionId?: string;
    groupId?: string;
  }>>({});
  const selectionDetailsAppliedByScopeRef = useRef(selectionDetailsAppliedByScope);
  selectionDetailsAppliedByScopeRef.current = selectionDetailsAppliedByScope;
  const selectionDetailsAppliedTimersRef = useRef<Record<string, number>>({});
  const selectionDetailsStateRef = useRef<SelectionDetailsState | null>(null);
  selectionDetailsStateRef.current = selectionDetailsState;
  const selectionDetailsRequestIdRef = useRef(0);
  const selectionDetailsPreloadRequestRef = useRef<{
    requestId: number;
    productId?: string;
    optionId: string;
    groupId: string;
    selectionId: string;
    displayMode: Exclude<SelectionDetailsDisplayMode, 'none'>;
    committed: boolean;
  } | null>(null);
  const selectionDetailsCloseTimerRef = useRef<number | null>(null);
  const selectionDetailsFocusRestoreRef = useRef<{
    trigger: HTMLElement;
    observer: MutationObserver | null;
    frame: number | null;
  } | null>(null);
  const [isSwatchBookOpen, setIsSwatchBookOpen] = useState<boolean>(false);
  const [swatchBookFlash, setSwatchBookFlash] = useState<'destructive' | 'cta' | null>(null);
  const [swatchRulesData, setSwatchRulesData] = useState<SwatchRulesData>({
    freeSwatchLimit: 0,
    canExeedFreeLimit: false,
    pricePerSwatch: 0,
    minSwatches: 0,
    maxSwatches: 0,
    enabled: false,
  });
  const [commercePriceSnapshot, setCommercePriceSnapshot] = useState<UnifiedPricePayload | null>(null);
  const [isSnap2CheckoutSheetOpen, setIsSnap2CheckoutSheetOpen] = useState(false);
  const [snap2SaveResponse, setSnap2SaveResponse] = useState<{ success: boolean; shareUrl?: string; error?: string } | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [controlsHidden, setControlsHidden] = useState(false);
  const [hasConfigureButtonState, setHasConfigureButton] = useState(hasConfigureButton);
  const [shareDialogTrigger, setShareDialogTrigger] = useState<'none' | 'save-button' | 'modal-close'>('none');
  const skipNextDrawerCloseRef = useRef(false);
  const skipNextShareClickRef = useRef(false);
  const stackedGalleryCloseSyncImmediateRef = useRef(false);
  const [preloading, setPreloading] = useState(
    computeIsMobileViewport({
      width: window.innerWidth,
      height: window.innerHeight,
      forceMobile,
      isSnap2: isSnap2ProductLink,
    })
  );
  const [iframeResetKey, setIframeResetKey] = useState(0);
  const stickyLayoutControllerRef = useRef<StickyLayoutController | null>(null);
  const carouselTargetControllerRef = useRef<CarouselTargetController | null>(null);
  const stickyOptionHeaderRef = useRef<HTMLElement | null>(null);
  const stickyCarouselHostRef = useRef<HTMLElement | null>(null);
  const stickyHostRelocatedRef = useRef(false);
  const restoreStickyHostStylesRef = useRef<(() => void) | null>(null);
  const [stickyLayoutSnapshot, setStickyLayoutSnapshot] = useState<StickyLayoutSnapshot | null>(null);
  const [carouselTarget, setCarouselTarget] = useState<HTMLElement | null>(null);

  const mobileDisplayModeFallback =
    configuratorDisplayMode === 'inline' ||
    configuratorDisplayMode === 'inline-sticky' ||
    configuratorDisplayMode === 'modal'
      ? configuratorDisplayMode
      : 'drawer';
  const effectiveConfiguratorDisplayModeMobile =
    configuratorDisplayModeMobileProp ?? mobileDisplayModeFallback;
  const effectiveUseInlineVariantControls = isMobile
    ? (useInlineVariantControlsMobileProp ??
      configuratorDisplayModeUsesInlineVariants(effectiveConfiguratorDisplayModeMobile))
    : (useInlineVariantControls || configuratorDisplayModeUsesInlineVariants(configuratorDisplayMode));
  const currentConfiguratorDisplayMode = isMobile
    ? effectiveConfiguratorDisplayModeMobile
    : configuratorDisplayMode;
  const stickyLayoutActive =
    currentConfiguratorDisplayMode === 'inline-sticky' && !isSnap2ProductLink;
  const carouselTargetSelector = resolveCarouselTargetSelectorForViewport({
    desktopSelector: desktopCarouselTargetSelector,
    mobileSelector: mobileCarouselTargetSelector,
    isMobile,
    mobileInlineSticky: stickyLayoutActive && isMobile,
    isSnap2: isSnap2ProductLink,
  });

  // Carousel placement has its own scoped observer so target lifecycle follows the rendered
  // non-Snap2 carousel across every display mode, independently of sticky controller teardown.
  useLayoutEffect(() => {
    if (isSnap2ProductLink || !showCarouselForViewport || !carouselTargetSelector) {
      setCarouselTarget(null);
      return;
    }

    const documentObject = galleryHost?.ownerDocument ?? variantsHost?.ownerDocument ?? document;
    const controller = createCarouselTargetController({
      document: documentObject,
      selector: carouselTargetSelector,
      galleryHost,
      variantsHost,
      onChange: ({ target }) => setCarouselTarget(target),
      onDiagnostic: (message, error) => {
        if (error) console.warn(message, error);
        else console.warn(message);
      },
    });
    carouselTargetControllerRef.current = controller;
    setCarouselTarget(null);
    controller.start();

    return () => {
      controller.destroy();
      if (carouselTargetControllerRef.current === controller) {
        carouselTargetControllerRef.current = null;
      }
      setCarouselTarget(null);
    };
  }, [
    isSnap2ProductLink,
    showCarouselForViewport,
    carouselTargetSelector,
    galleryHost,
    variantsHost,
  ]);

  const setStickyOptionHeader = useCallback((element: HTMLElement | null) => {
    if (stickyOptionHeaderRef.current === element) return;
    stickyOptionHeaderRef.current = element;
    stickyLayoutControllerRef.current?.setElements({ optionHeader: element });
  }, []);

  const setStickyCarouselHost = useCallback((element: HTMLElement | null) => {
    if (stickyCarouselHostRef.current === element) return;
    stickyCarouselHostRef.current = element;
    stickyLayoutControllerRef.current?.setElements({ carouselHost: element });
  }, []);

  // Mobile inline-sticky variants must remain in document flow. Some storefront themes reuse the
  // variants target as a fixed bottom sheet; because OV25 mounts its ShadowRoot directly on that
  // target, the merchant rule otherwise turns the released page-scroll list into a viewport overlay.
  useLayoutEffect(() => {
    if (
      !stickyLayoutActive ||
      !isMobile ||
      !effectiveUseInlineVariantControls ||
      !variantsHost ||
      variantsHost === galleryHost
    ) {
      return;
    }

    const computedPosition = variantsHost.ownerDocument.defaultView
      ?.getComputedStyle(variantsHost)
      .getPropertyValue('position');
    if (computedPosition !== 'fixed' && computedPosition !== 'absolute') return;

    const ownedStyles: Array<readonly [string, string]> = [
      ['position', 'relative'],
      ['top', 'auto'],
      ['right', 'auto'],
      ['bottom', 'auto'],
      ['left', 'auto'],
      ['z-index', 'auto'],
    ];
    const previousStyles = new Map(
      ownedStyles.map(([property]) => [
        property,
        {
          value: variantsHost.style.getPropertyValue(property),
          priority: variantsHost.style.getPropertyPriority(property),
        },
      ]),
    );
    const appliedStyles = new Map<string, { value: string; priority: string }>();

    for (const [property, value] of ownedStyles) {
      variantsHost.style.setProperty(property, value, 'important');
      appliedStyles.set(property, {
        value: variantsHost.style.getPropertyValue(property),
        priority: variantsHost.style.getPropertyPriority(property),
      });
    }
    stickyLayoutControllerRef.current?.scheduleMeasure({ afterCurrentFrame: true });

    return () => {
      for (const [property, previous] of previousStyles) {
        const applied = appliedStyles.get(property);
        if (
          !applied ||
          variantsHost.style.getPropertyValue(property) !== applied.value ||
          variantsHost.style.getPropertyPriority(property) !== applied.priority
        ) {
          continue;
        }
        if (previous.value) {
          variantsHost.style.setProperty(property, previous.value, previous.priority);
        } else {
          variantsHost.style.removeProperty(property);
        }
      }
    };
  }, [
    stickyLayoutActive,
    isMobile,
    effectiveUseInlineVariantControls,
    variantsHost,
    galleryHost,
  ]);

  // Keep one controller per active host/configuration so responsive changes remeasure current targets;
  // destroy releases observers/listeners and restores controller-owned CSS properties.
  useLayoutEffect(() => {
    if (!stickyLayoutActive) {
      setStickyLayoutSnapshot(null);
      return;
    }

    const documentObject =
      galleryHost?.ownerDocument ?? variantsHost?.ownerDocument ?? document;
    const controller = createStickyLayoutController({
      document: documentObject,
      galleryHost,
      variantsHost,
      optionHeader: stickyOptionHeaderRef.current,
      carouselHost: stickyCarouselHostRef.current,
      headerSelector,
      ...(isMobile ? { topGapOverride: 0, bottomGapOverride: 0 } : {}),
      onChange: (nextSnapshot) => {
        setStickyLayoutSnapshot((previousSnapshot) => {
          // Body-layer relocation hides the original ancestor chain from later measurements.
          // Popover keeps that chain intact, so it can recover when async layout gains native travel.
          if (
            galleryHost?.parentElement?.hasAttribute('data-ov25-sticky-body-layer') &&
            previousSnapshot?.requiresBodyFallback &&
            !nextSnapshot.requiresBodyFallback
          ) {
            return {
              ...nextSnapshot,
              requiresBodyFallback: true,
              fallbackBoundary: previousSnapshot.fallbackBoundary,
              ancestorBlockers: previousSnapshot.ancestorBlockers,
            };
          }
          return nextSnapshot;
        });
      },
    });
    stickyLayoutControllerRef.current = controller;
    setStickyLayoutSnapshot(null);
    controller.start();

    return () => {
      controller.destroy();
      if (stickyLayoutControllerRef.current === controller) {
        stickyLayoutControllerRef.current = null;
      }
    };
  }, [
    stickyLayoutActive,
    galleryHost,
    variantsHost,
    headerSelector,
    isMobile,
  ]);

  // Temporarily own the host's sticky geometry, class, and mode markers; snapshot restoration keeps
  // merchant inline styles intact across mobile/desktop transitions, host replacement, and teardown.
  useLayoutEffect(() => {
    if (!stickyLayoutActive || !galleryHost) return;
    const hadClass = galleryHost.classList.contains('ov25-inline-sticky-gallery-host');
    const previousActive = galleryHost.getAttribute('data-ov25-inline-sticky-active');
    const previousMobile = galleryHost.getAttribute('data-ov25-inline-sticky-mobile');
    const stickyStyles: Array<readonly [string, string]> = [
      ['position', 'sticky'],
      ['top', 'var(--ov25-sticky-top)'],
      ['align-self', 'flex-start'],
      ['display', 'flex'],
      ['flex-direction', 'column'],
      ['width', isMobile ? 'var(--ov25-sticky-viewport-width, 100dvw)' : '100%'],
      ['box-sizing', 'border-box'],
      ['min-height', '0'],
      ['max-height', 'var(--ov25-sticky-available-height)'],
      ['height', 'auto'],
      ['overflow', 'visible'],
      ['z-index', '1'],
    ];
    if (isMobile) {
      // Mobile sticky owns the viewport edge, so merchant insets cannot expose scrolling content.
      stickyStyles.push(
        ['max-width', 'none'],
        [
          'margin-inline',
          'calc((100% - var(--ov25-sticky-viewport-width, 100dvw)) / 2)',
        ],
        ['border-top-width', '0'],
        ['border-right-width', '0'],
        ['border-bottom-width', '0'],
        ['border-left-width', '0'],
        ['padding-top', '0'],
        ['padding-right', '0'],
        ['padding-bottom', '0'],
        ['padding-left', '0'],
      );
    }
    const previousStyles = stickyStyles.map(([property]) => ({
      property,
      value: galleryHost.style.getPropertyValue(property),
      priority: galleryHost.style.getPropertyPriority(property),
    }));
    const restoreStyles = () => {
      previousStyles.forEach(({ property, value, priority }) => {
        if (value) galleryHost.style.setProperty(property, value, priority);
        else galleryHost.style.removeProperty(property);
      });
    };
    restoreStickyHostStylesRef.current = restoreStyles;

    galleryHost.classList.add('ov25-inline-sticky-gallery-host');
    stickyStyles.forEach(([property, value]) => {
      galleryHost.style.setProperty(property, value, 'important');
    });
    galleryHost.setAttribute('data-ov25-inline-sticky-active', 'true');
    galleryHost.setAttribute('data-ov25-inline-sticky-mobile', isMobile ? 'true' : 'false');
    stickyLayoutControllerRef.current?.scheduleMeasure({ afterCurrentFrame: true });

    return () => {
      if (!hadClass) galleryHost.classList.remove('ov25-inline-sticky-gallery-host');
      if (previousActive === null) galleryHost.removeAttribute('data-ov25-inline-sticky-active');
      else galleryHost.setAttribute('data-ov25-inline-sticky-active', previousActive);
      if (previousMobile === null) galleryHost.removeAttribute('data-ov25-inline-sticky-mobile');
      else galleryHost.setAttribute('data-ov25-inline-sticky-mobile', previousMobile);
      restoreStyles();
    };
  }, [stickyLayoutActive, galleryHost, isMobile]);

  // Expose fullscreen state to sticky CSS and lift only an in-place host; relocated hosts own their
  // top-layer z-index separately, and cleanup restores the previous marker and inline z-index.
  useLayoutEffect(() => {
    if (!stickyLayoutActive || !galleryHost) return;
    const previousFullscreen = galleryHost.getAttribute('data-ov25-inline-sticky-fullscreen');
    const fullscreen = galleryCarouselFullscreenImage != null;
    const shouldSetZIndex = fullscreen && !stickyHostRelocatedRef.current;
    const previousZIndex = shouldSetZIndex
      ? {
          value: galleryHost.style.getPropertyValue('z-index'),
          priority: galleryHost.style.getPropertyPriority('z-index'),
        }
      : null;

    galleryHost.setAttribute(
      'data-ov25-inline-sticky-fullscreen',
      fullscreen ? 'true' : 'false',
    );
    if (shouldSetZIndex) {
      galleryHost.style.setProperty('z-index', '2147483646', 'important');
    }

    return () => {
      if (previousFullscreen === null) galleryHost.removeAttribute('data-ov25-inline-sticky-fullscreen');
      else galleryHost.setAttribute('data-ov25-inline-sticky-fullscreen', previousFullscreen);
      if (previousZIndex) {
        if (previousZIndex.value) {
          galleryHost.style.setProperty(
            'z-index',
            previousZIndex.value,
            previousZIndex.priority,
          );
        } else {
          galleryHost.style.removeProperty('z-index');
        }
      }
    };
  }, [stickyLayoutActive, galleryHost, galleryCarouselFullscreenImage]);

  const stickyTopGap = stickyLayoutSnapshot?.topGap ?? DEFAULT_STICKY_GAP;
  const onStickyRelocationModeChange = useCallback((mode: StickyHostRelocationMode) => {
    stickyHostRelocatedRef.current = mode !== 'normal';
  }, []);

  useStickyHostRelocation({
    host: galleryHost,
    active: stickyLayoutActive,
    requiresBodyFallback: stickyLayoutSnapshot?.requiresBodyFallback ?? false,
    stickyTop: (stickyLayoutSnapshot?.headerOffset ?? 0) + stickyTopGap,
    occlusionTop: stickyLayoutSnapshot?.headerOffset ?? 0,
    headerElements: stickyLayoutSnapshot?.headerElements,
    boundary: stickyLayoutSnapshot?.fallbackBoundary ?? null,
    // The sticky Popover's top layer otherwise sits above the swatch book's body portal.
    overlayOpen: isDrawerOrDialogOpen || isModalOpen || isSwatchBookOpen,
    fullscreenOpen: galleryCarouselFullscreenImage != null,
    layerKey: uniqueId ?? 'default',
    fullViewportWidth: isMobile,
    resetKey: isMobile,
    onModeChange: onStickyRelocationModeChange,
  });

  // Final idempotent guard reapplies the captured host snapshot on disable or host unmount, covering
  // cleanup paths beyond the primary ownership effect.
  useLayoutEffect(() => {
    if (!stickyLayoutActive) restoreStickyHostStylesRef.current?.();
    return () => restoreStickyHostStylesRef.current?.();
  }, [stickyLayoutActive, galleryHost]);

  // Module selection state
  const [compatibleModules, setCompatibleModules] = useState<CompatibleModule[] | null>(null);
  const [isModuleSelectionLoading, setIsModuleSelectionLoading] = useState<boolean>(false);
  const [selectedModuleType, setSelectedModuleType] = useState<'all' | 'middle' | 'corner' | 'end'>('all');
  const [isModulePanelOpen, setIsModulePanelOpen] = useState<boolean>(false);

  // Configure handler ref for external access
  const configureHandlerRef = useRef<(() => void) | null>(null);

  const latestPriceRef = useRef<UnifiedPricePayload | null>(null);
  const latestSkuRef = useRef<UnifiedSkuPayload | null>(null);
  const configuratorStateRef = useRef<ConfiguratorState | undefined>(configuratorState);
  configuratorStateRef.current = configuratorState;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const resetCommerceSnapshots = useCallback(() => {
    latestPriceRef.current = null;
    latestSkuRef.current = null;
    setCommercePriceSnapshot(null);
    setCurrentSku(null);
    setPrice(0);
    setSubtotal(0);
    setFormattedPrice(`${effectiveCurrencySymbol}0.00`);
    setFormattedSubtotal(`${effectiveCurrencySymbol}0.00`);
    setDiscount({ percentage: 0, amount: 0, formattedAmount: `${effectiveCurrencySymbol}0.00` });
    setHasReceivedPrice(false);
    setHasReceivedSku(false);
  }, [effectiveCurrencySymbol]);

  const prevSnap2ObjectCountRef = useRef(0);

  const addToBasketWithPayload = useCallback(() => {
    addToBasketFunction({ skus: latestSkuRef.current ?? null, price: latestPriceRef.current ?? null });
  }, [addToBasketFunction]);

  const buyNowWithPayload = useCallback(() => {
    buyNowFunction({ skus: latestSkuRef.current ?? null, price: latestPriceRef.current ?? null });
  }, [buyNowFunction]);

  const releaseConfiguratorTransitionProxy = useCallback(() => {
    setConfiguratorTransitionProxyBitmapState((prev) => {
      prev?.close();
      return null;
    });
    setConfiguratorTransitionProxyModeState(null);
    setConfiguratorClosingProxyRectState(null);
  }, []);

  const setConfiguratorTransitionProxyBitmap = useCallback((bitmap: ImageBitmap | null) => {
    setConfiguratorTransitionProxyBitmapState((prev) => {
      prev?.close();
      return bitmap;
    });
  }, []);

  const cancelSelectionDetailsClose = useCallback(() => {
    if (selectionDetailsCloseTimerRef.current != null) {
      window.clearTimeout(selectionDetailsCloseTimerRef.current);
      selectionDetailsCloseTimerRef.current = null;
    }
  }, []);

  const cancelSelectionDetailsFocusRestore = useCallback(() => {
    const pending = selectionDetailsFocusRestoreRef.current;
    if (!pending) return;

    selectionDetailsFocusRestoreRef.current = null;
    pending.observer?.disconnect();
    if (pending.frame != null) window.cancelAnimationFrame(pending.frame);
  }, []);

  const restoreSelectionDetailsFocusWhenAvailable = useCallback((trigger: HTMLElement) => {
    cancelSelectionDetailsFocusRestore();

    const pending: NonNullable<typeof selectionDetailsFocusRestoreRef.current> = {
      trigger,
      observer: null,
      frame: null,
    };
    const finish = () => {
      if (selectionDetailsFocusRestoreRef.current !== pending) return;
      if (!pending.trigger.isConnected) {
        cancelSelectionDetailsFocusRestore();
        return;
      }
      if (hasInertComposedAncestor(pending.trigger)) return;

      selectionDetailsFocusRestoreRef.current = null;
      pending.observer?.disconnect();
      if (pending.frame != null) window.cancelAnimationFrame(pending.frame);

      // DefaultVariantCard ignores this programmatic focus so tooltip mode
      // does not immediately reopen the details surface being closed.
      pending.trigger.dataset.ov25SelectionDetailsRestoringFocus = 'true';
      try {
        pending.trigger.focus({ preventScroll: true });
      } finally {
        delete pending.trigger.dataset.ov25SelectionDetailsRestoringFocus;
      }
    };

    pending.observer = new MutationObserver(finish);
    pending.observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['inert'],
      childList: true,
      subtree: true,
    });
    const triggerRoot = trigger.getRootNode();
    if (triggerRoot instanceof ShadowRoot) {
      pending.observer.observe(triggerRoot, {
        attributes: true,
        attributeFilter: ['inert'],
        childList: true,
        subtree: true,
      });
    }
    selectionDetailsFocusRestoreRef.current = pending;
    pending.frame = window.requestAnimationFrame(finish);
  }, [cancelSelectionDetailsFocusRestore]);

  const disposeSelectionDetailsPreload = useCallback((state: SelectionDetailsState | null) => {
    if (!state) return;
    const preload = selectionDetailsPreloadRequestRef.current;
    if (!preload || preload.requestId !== state.requestId) return;

    selectionDetailsPreloadRequestRef.current = null;
    if (state.displayMode !== 'tooltip' || preload.committed) return;

    sendMessageToIframe('CANCEL_PRELOAD_SELECTION', {
      requestId: preload.requestId,
      ...(preload.productId ? { productId: preload.productId } : {}),
      optionId: preload.optionId,
      groupId: preload.groupId,
      selectionId: preload.selectionId,
    }, uniqueId);
  }, [uniqueId]);

  const closeSelectionDetails = useCallback((returnFocus = true) => {
    cancelSelectionDetailsClose();
    const current = selectionDetailsStateRef.current;
    disposeSelectionDetailsPreload(current);
    // Invalidate delayed image decode/paint callbacks immediately, rather
    // than waiting for React to commit the state update below.
    selectionDetailsStateRef.current = null;
    setSelectionDetailsState(null);
    if (returnFocus && current?.trigger.isConnected) {
      restoreSelectionDetailsFocusWhenAvailable(current.trigger);
    } else if (!returnFocus) {
      cancelSelectionDetailsFocusRestore();
    }
  }, [
    cancelSelectionDetailsClose,
    cancelSelectionDetailsFocusRestore,
    disposeSelectionDetailsPreload,
    restoreSelectionDetailsFocusWhenAvailable,
  ]);

  const scheduleSelectionDetailsClose = useCallback((delay = 160) => {
    cancelSelectionDetailsClose();
    selectionDetailsCloseTimerRef.current = window.setTimeout(() => {
      selectionDetailsCloseTimerRef.current = null;
      const current = selectionDetailsStateRef.current;
      if (!current || current.pinned) return;
      disposeSelectionDetailsPreload(current);
      selectionDetailsStateRef.current = null;
      setSelectionDetailsState(null);
    }, delay);
  }, [cancelSelectionDetailsClose, disposeSelectionDetailsPreload]);

  const openSelectionDetails = useCallback((request: {
    item: SelectionDetailsItem;
    trigger: HTMLElement;
    onApply: () => void;
    pinned?: boolean;
    instant?: boolean;
  }) => {
    if (selectionDetailsDisplayMode === 'none') return;
    cancelSelectionDetailsClose();
    cancelSelectionDetailsFocusRestore();
    disposeSelectionDetailsPreload(selectionDetailsStateRef.current);
    selectionDetailsRequestIdRef.current += 1;
    const requestId = selectionDetailsRequestIdRef.current;
    const nextState: SelectionDetailsState = {
      item: request.item,
      trigger: request.trigger,
      onApply: request.onApply,
      productId: currentProductId,
      displayMode: selectionDetailsDisplayMode,
      pinned: request.pinned ?? selectionDetailsDisplayMode !== 'tooltip',
      instant: request.instant ?? false,
      requestId,
    };
    selectionDetailsStateRef.current = nextState;
    setSelectionDetailsState(nextState);
  }, [
    cancelSelectionDetailsClose,
    cancelSelectionDetailsFocusRestore,
    currentProductId,
    disposeSelectionDetailsPreload,
    selectionDetailsDisplayMode,
  ]);

  const preloadSelectionDetails = useCallback((requestId: number) => {
    const current = selectionDetailsStateRef.current;
    if (!current || current.requestId !== requestId) return;
    if (selectionDetailsPreloadRequestRef.current?.requestId === requestId) return;
    // Product changes close details, but this also protects the gap before
    // that effect commits if an image finishes loading at the same time.
    if (current.productId != null && current.productId !== currentProductId) return;

    const optionId = current.item.optionId?.trim();
    const groupId = (current.item.groupId ?? current.item.selection.groupId)?.trim();
    const selectionId = current.item.id?.trim();
    if (!optionId || !groupId || !selectionId) return;

    const sent = sendMessageToIframe('PRELOAD_SELECTION', {
      requestId,
      ...(current.productId ? { productId: current.productId } : {}),
      optionId,
      groupId,
      selectionId,
    }, uniqueId);
    if (sent) {
      selectionDetailsPreloadRequestRef.current = {
        requestId,
        ...(current.productId ? { productId: current.productId } : {}),
        optionId,
        groupId,
        selectionId,
        displayMode: current.displayMode,
        committed: false,
      };
    }
  }, [currentProductId, uniqueId]);

  const commitSelectionDetailsPreload = useCallback((requestId: number) => {
    const current = selectionDetailsStateRef.current;
    const preload = selectionDetailsPreloadRequestRef.current;
    if (
      !current ||
      current.displayMode !== 'tooltip' ||
      current.requestId !== requestId ||
      preload?.requestId !== requestId
    ) {
      return;
    }
    preload.committed = true;
  }, []);

  const selectionDetailsScopeKey = useCallback((item: SelectionDetailsItem) => JSON.stringify([
    currentProductId ?? '',
    item.optionId ?? '',
    item.groupId ?? '',
  ]), [currentProductId]);

  const markSelectionDetailsApplied = useCallback((item: SelectionDetailsItem) => {
    const scope = selectionDetailsScopeKey(item);
    const previousSelection = selectedSelections.find((selected) =>
      selected.optionId === item.optionId &&
      (item.groupId == null || selected.groupId == null || selected.groupId === item.groupId)
    );
    const selectionId = String(item.id);
    setSelectionDetailsAppliedByScope((current) => ({
      ...current,
      [scope]: {
        selectionId,
        previousSelectionId: previousSelection ? String(previousSelection.selectionId) : undefined,
        optionId: item.optionId,
        groupId: item.groupId,
      },
    }));

    if (selectionDetailsAppliedTimersRef.current[scope] != null) {
      window.clearTimeout(selectionDetailsAppliedTimersRef.current[scope]);
    }
    selectionDetailsAppliedTimersRef.current[scope] = window.setTimeout(() => {
      delete selectionDetailsAppliedTimersRef.current[scope];
      setSelectionDetailsAppliedByScope((current) => {
        if (current[scope]?.selectionId !== selectionId) return current;
        const next = { ...current };
        delete next[scope];
        return next;
      });
    }, 5000);
  }, [selectedSelections, selectionDetailsScopeKey]);

  const isSelectionDetailsApplied = useCallback((item: SelectionDetailsItem) =>
    selectionDetailsAppliedByScope[selectionDetailsScopeKey(item)]?.selectionId === String(item.id),
  [selectionDetailsAppliedByScope, selectionDetailsScopeKey]);

  useEffect(() => {
    const current = selectionDetailsAppliedByScopeRef.current;
    let next = current;

    for (const [scope, pending] of Object.entries(current)) {
      const externalSelection = selectedSelections.find((selected) =>
        selected.optionId === pending.optionId &&
        (pending.groupId == null || selected.groupId == null || selected.groupId === pending.groupId)
      );
      const externalSelectionId = externalSelection
        ? String(externalSelection.selectionId)
        : undefined;
      // On a cold load the iframe's initial selection can arrive after Apply.
      // Without a known previous value, that first payload is not evidence of an override.
      const overridden =
        pending.previousSelectionId !== undefined &&
        externalSelectionId !== pending.previousSelectionId &&
        externalSelectionId !== pending.selectionId;

      // Keep the optimistic marker through the five-second confirmation window.
      // The local optimistic selectedSelections update is indistinguishable here
      // from an iframe confirmation, and clearing on it lets a later stale iframe
      // payload make the just-applied card appear unapplied.
      if (!overridden) continue;
      if (next === current) next = { ...current };
      delete next[scope];
      if (selectionDetailsAppliedTimersRef.current[scope] != null) {
        window.clearTimeout(selectionDetailsAppliedTimersRef.current[scope]);
        delete selectionDetailsAppliedTimersRef.current[scope];
      }
    }

    if (next !== current) setSelectionDetailsAppliedByScope(next);
  }, [selectedSelections]);

  useEffect(() => () => {
    for (const timer of Object.values(selectionDetailsAppliedTimersRef.current)) {
      window.clearTimeout(timer);
    }
    selectionDetailsAppliedTimersRef.current = {};
  }, []);

  const pinSelectionDetails = useCallback(() => {
    cancelSelectionDetailsClose();
    setSelectionDetailsState((current) => current ? { ...current, pinned: true } : current);
  }, [cancelSelectionDetailsClose]);

  useEffect(() => () => {
    cancelSelectionDetailsClose();
    cancelSelectionDetailsFocusRestore();
    disposeSelectionDetailsPreload(selectionDetailsStateRef.current);
    selectionDetailsStateRef.current = null;
  }, [
    cancelSelectionDetailsClose,
    cancelSelectionDetailsFocusRestore,
    disposeSelectionDetailsPreload,
  ]);

  const previousSelectionDetailsModeRef = useRef(selectionDetailsDisplayMode);
  const previousSelectionDetailsMobileRef = useRef(selectionDetailsUsesMobileMode);
  useEffect(() => {
    if (
      previousSelectionDetailsModeRef.current !== selectionDetailsDisplayMode ||
      previousSelectionDetailsMobileRef.current !== selectionDetailsUsesMobileMode
    ) {
      closeSelectionDetails(false);
      previousSelectionDetailsModeRef.current = selectionDetailsDisplayMode;
      previousSelectionDetailsMobileRef.current = selectionDetailsUsesMobileMode;
    }
  }, [closeSelectionDetails, selectionDetailsDisplayMode, selectionDetailsUsesMobileMode]);

  const previousDetailsProductIdRef = useRef(currentProductId);
  useEffect(() => {
    if (
      previousDetailsProductIdRef.current != null &&
      previousDetailsProductIdRef.current !== currentProductId
    ) {
      closeSelectionDetails(false);
    }
    previousDetailsProductIdRef.current = currentProductId;
  }, [closeSelectionDetails, currentProductId]);

  useEffect(() => {
    for (const timer of Object.values(selectionDetailsAppliedTimersRef.current)) {
      window.clearTimeout(timer);
    }
    selectionDetailsAppliedTimersRef.current = {};
    setSelectionDetailsAppliedByScope({});
  }, [currentProductId]);

  const previousVariantsOpenForDetailsRef = useRef(isVariantsOpen);
  useEffect(() => {
    if (previousVariantsOpenForDetailsRef.current && !isVariantsOpen) {
      closeSelectionDetails(false);
    }
    previousVariantsOpenForDetailsRef.current = isVariantsOpen;
  }, [closeSelectionDetails, isVariantsOpen]);

  // Cleanup function for switching between configurators
  const cleanupConfigurator = useCallback(() => {
    closeSelectionDetails(false);
    releaseConfiguratorTransitionProxy();
    setUseInstantIframeCloseRestore(false);
    // Start a new product-ID epoch for the replacement iframe. Its first CURRENT_PRODUCT_ID is
    // initial state, even when its SKU and price have already arrived.
    currentProductIdRef.current = undefined;
    setCurrentProductId(undefined);
    // Close any open modal/drawer
    setIsModalOpen(false);
    setIsVariantsOpen(false);
    
    // Reset snap2-specific state
    setConfiguratorState(undefined);
    setCompatibleModules(null);
    setSnap2SaveResponse(null);
    setShareDialogTrigger('none');
    setControlsHidden(false);
    setIsModulePanelOpen(false);
    setIsModuleSelectionLoading(false);
    setIsSnap2CheckoutSheetOpen(false);
    resetCommerceSnapshots();
    setCurrentBedSize(null);

    // Reset iframe
    setIframeResetKey(prev => prev + 1);
    
    // Reset other relevant state
    setActiveOptionId(null);
    setSelectedSelections([]);
    setError(null);
    setArPreviewLink(null);
    setPreloading(false);
    setGalleryCarouselFullscreenImage(null);
  }, [
    releaseConfiguratorTransitionProxy,
    closeSelectionDetails,
    setUseInstantIframeCloseRestore,
    setIsModalOpen,
    setIsVariantsOpen,
    setConfiguratorState,
    setCompatibleModules,
    setSnap2SaveResponse,
    setShareDialogTrigger,
    setControlsHidden,
    setIsModulePanelOpen,
    setIsModuleSelectionLoading,
    setIsSnap2CheckoutSheetOpen,
    resetCommerceSnapshots,
    setIframeResetKey,
    setActiveOptionId,
    setSelectedSelections,
    setError,
    setArPreviewLink,
    setPreloading,
    setGalleryCarouselFullscreenImage,
  ]);

  // When variants open, auto-close bottom modules panel and Snap2 checkout sheet (one surface at a time).
  useEffect(() => {
    if (isVariantsOpen) {
      setIsModulePanelOpen(false);
      setIsSnap2CheckoutSheetOpen(false);
    }
  }, [isVariantsOpen]);

  useEffect(() => {
    if (!isVariantsOpen) setExpandToOptionIdOnOpen(null);
  }, [isVariantsOpen]);

  useEffect(() => {
    if (isSnap2CheckoutSheetOpen) {
      setIsModulePanelOpen(false);
    }
  }, [isSnap2CheckoutSheetOpen]);

  useEffect(() => {
    // auto-close variants and checkout when module panel opens on desktop
    if (isModulePanelOpen && !isMobile) {
      setIsVariantsOpen(false);
      setIsSnap2CheckoutSheetOpen(false);
    }
  }, [isModulePanelOpen, isMobile]);

  useEffect(() => {
    if (isModalOpen) skipNextShareClickRef.current = false;
  }, [isModalOpen]);

  useEffect(() => {
    if (!isModalOpen) setIsSnap2CheckoutSheetOpen(false);
  }, [isModalOpen]);

  // Effect: Clear pending product ID when current product ID updates
  useEffect(() => {
    if (currentProductId && pendingProductId === currentProductId) {
      setPendingProductId(null);
      isSelectingProduct.current = false;
    }
  }, [currentProductId, pendingProductId]);

  // Effect for detecting mobile devices (skip when forceMobile)
  useEffect(() => {
    if (forceMobile) {
      setIsMobile(true);
      return;
    }
    const checkIfMobile = () => {
      setIsMobile(
        computeIsMobileViewport({
          width: window.innerWidth,
          height: window.innerHeight,
          forceMobile,
          isSnap2: isSnap2ProductLink,
        })
      );
    };
    checkIfMobile();
    window.addEventListener('resize', checkIfMobile);
    return () => window.removeEventListener('resize', checkIfMobile);
  }, [forceMobile, isSnap2ProductLink]);

  const setSearchQuery = useCallback((optionId: string, query: string) => {
    setSearchQueries(prev => ({
      ...prev,
      [optionId]: query
    }));
  }, []);

  const toggleSwatch = useCallback((swatch: Swatch) => {
    setSelectedSwatches(prev => {
      const index = prev.findIndex(s => swatchesMatch(s, swatch));
      if (index === -1) {
        return [...prev, swatch];
      }
      return prev.filter(s => !swatchesMatch(s, swatch));
    });
  }, []);

  const isSwatchSelected = useCallback((swatch: Swatch) => {
    return selectedSwatches.some(s => swatchesMatch(s, swatch));
  }, [selectedSwatches]);

  const buySwatches = () => {
    buySwatchesFunction(selectedSwatches, swatchRulesData);
    setSelectedSwatches([]);
  };

  const selectCamera = (cameraId: string) => {
    sendMessageToIframe('SELECT_CAMERA', cameraId, uniqueId);
  }

  const selectLightGroup = (subGroupId: string) => {
    sendMessageToIframe('SELECT_LIGHT', subGroupId, uniqueId);
  }

  const handleToggleAR = () => {
    toggleAR(uniqueId);
  }

  // Computed values
  const currentProduct = products?.find(p => p.id === currentProductId);
  
  // Check if we're in snap2 mode based on productLink
  const isSnap2Mode = useMemo(() => {
    return isSnap2ProductLink;
  }, [isSnap2ProductLink]);

  const snap2VariantSheetSideDesktop = snap2VariantSheetSideDesktopProp;
  const snap2VariantSheetSideMobile =
    snap2VariantSheetSideMobileProp ?? snap2VariantSheetSideDesktop;
  const snap2ModulePanelPositionDesktop = snap2ModulePanelPositionDesktopProp;
  const snap2ModulePanelPositionMobile =
    snap2ModulePanelPositionMobileProp ?? snap2ModulePanelPositionDesktop;

  const snap2VariantSheetSide = useMemo(
    () => (isMobile ? snap2VariantSheetSideMobile : snap2VariantSheetSideDesktop),
    [isMobile, snap2VariantSheetSideDesktop, snap2VariantSheetSideMobile]
  );

  const snap2ModuleSheetPosition = useMemo(
    () => (isMobile ? snap2ModulePanelPositionMobile : snap2ModulePanelPositionDesktop),
    [isMobile, snap2ModulePanelPositionDesktop, snap2ModulePanelPositionMobile]
  );

  const snap2ModulesEmbedInVariantSheet = useMemo(() => {
    if (!isSnap2Mode) return false;
    // Inline / inline-sheet: modules always use the variants column (PIECES / OPTIONS); `modules.position` is for sheet / drawer / modal only.
    if (
      configuratorDisplayMode === 'inline' ||
      configuratorDisplayMode === 'inline-sheet' ||
      (isMobile && effectiveConfiguratorDisplayModeMobile === 'inline')
    ) {
      return true;
    }
    // Mobile Snap2 sheet/drawer/modal: the variants surface is the primary navigation; keep modules there too
    // (especially when `modules.position` is `bottom`, where a separate bottom chrome is easy to miss / overlap).
    if (isMobile && effectiveConfiguratorDisplayModeMobile !== 'inline') {
      return true;
    }
    if (snap2ModuleSheetPosition === 'bottom') return false;
    return snap2VariantSheetSide === snap2ModuleSheetPosition;
  }, [
    isSnap2Mode,
    configuratorDisplayMode,
    isMobile,
    effectiveConfiguratorDisplayModeMobile,
    snap2ModuleSheetPosition,
    snap2VariantSheetSide,
  ]);

  // Helper function to apply search and filter logic to any option
  const applySearchAndFilters = useCallback((option: Option | SizeOption, optionId: string) => {
    if (!option) return option;

    // For size options, just return as-is since they don't have complex filtering
    if (option.id === 'size' || optionId === 'size') {
      return option;
    }

    const searchFilter = (text: string) => {
      const currentSearchQuery = searchQueries[optionId];
      if (!currentSearchQuery) return true;
      const similarity = stringSimilarity(text.toLowerCase(), currentSearchQuery.toLowerCase());
      const containsQuery = text.toLowerCase().includes(currentSearchQuery.toLowerCase());
      return similarity > 0.4 || containsQuery; // Lower the threshold for better matches
    };

    // Checks a selection against the filters and returns true if it matches any of the filters.
    const checkSelectionFilters = (selection: any) => {
      const optionFilters = availableProductFilters?.[option.name];
      if (!optionFilters) return true;
      
      let hasAnyCheckedFilters = false;
      let matchesAnyCheckedFilter = false;

      for (const filterName in optionFilters) {
        if (filterName === 'Collections') {
          continue;
        }
        const filterValues = optionFilters[filterName];
        const checkedFilterValues = filterValues
          .filter(filterValue => filterValue.checked)
          .map(filterValue => filterValue.value);
        if (checkedFilterValues.length > 0) {
          hasAnyCheckedFilters = true;
          const selectionFilterValues = selection.filter?.[filterName];
          
          if (selectionFilterValues?.some((value: string) => checkedFilterValues.includes(value))) {
            matchesAnyCheckedFilter = true;
            break;
          }
        }
      }

      return !hasAnyCheckedFilters || matchesAnyCheckedFilter;
    };

    // Checks a selection against the search query and returns true if it matches the search query.
    const checkSelectionSearch = (selection: any) => {
      const currentSearchQuery = searchQueries[optionId];
      if (!currentSearchQuery) return true;
      
      // Check selection name
      if (searchFilter(selection.name)) {
        return true;
      }
      
      // Check all filter values
      for (const filterName in selection.filter) {
        const filterValues = selection.filter[filterName];
        if (filterValues?.some((value: string) => {
          const matches = searchFilter(value);
          return matches;
        })) {
          return true;
        }
      }
      return false;
    };

    const checkBedSizeFilter = (selection: any) =>
      selectionVisibleForBedSizeFilter({
        selection,
        optionDisplayName: option.name,
        currentBedSize,
        flags: bedFilterSelectionsByCurrentSize,
      });

    return {
      ...option,
      groups: (option.groups as Group[])
        .filter((group) => group.isVisible !== false)
        .filter((group) => {
        const currentSearchQuery = searchQueries[optionId];
        // First check if group name matches search
        if (currentSearchQuery && searchFilter(group.name)) {
          return true;
        }

        // If group name doesn't match, check if any selections in this group match
        if (currentSearchQuery) {
          const hasMatchingSelections = group.selections.some(
            (selection) => checkSelectionSearch(selection) && checkBedSizeFilter(selection),
          );
          if (hasMatchingSelections) {
            return true;
          }
        }

        // If no search query, check category filters
        if (availableProductFilters?.[option.name]?.['Collections']?.some(filter => filter.checked)) {
          return availableProductFilters?.[option.name]['Collections']
            .filter(filter => filter.checked)
            .map(filter => filter.value)
            .includes(group.name);
        }

        return !currentSearchQuery; // Only return true if there's no search query
      }).map(group => ({
        ...group,
          selections: (searchQueries[optionId] && !searchFilter(group.name)
            ? group.selections.filter(selection => {
                const matchesSearch = checkSelectionSearch(selection);
                const matchesFilters = checkSelectionFilters(selection);

                return matchesSearch && matchesFilters && checkBedSizeFilter(selection);
              })
            : group.selections.filter(
                (selection) =>
                  checkSelectionFilters(selection) && checkBedSizeFilter(selection),
              )
          ).filter(selection => selection.isVisible !== false),
      }))
    } as Option;
  }, [
    availableProductFilters,
    searchQueries,
    currentBedSize,
    bedFilterSelectionsByCurrentSize,
  ]);

  // Active option based on activeOptionId
  const baseActiveOption = configuratorState?.options?.find(opt => opt.id === activeOptionId);
  const activeOption = useMemo(() => {
    if (!baseActiveOption) return undefined;
    // Only apply search and filters for regular options, not size options
    if (activeOptionId === 'size') {
      return baseActiveOption;
    }
    return applySearchAndFilters(baseActiveOption, activeOptionId || '') as Option;
  }, [baseActiveOption, activeOptionId, applySearchAndFilters]);

  const sizeOption: SizeOption = useMemo(() => ({
    id: 'size',
    name: 'size',
    groups: [{
      id: 'size-group',
      selections: products?.map(p => ({
        id: p?.id,
        name: p?.name,
        price: p?.price,
        discount: p?.discount,
        thumbnail: (() => {
          const cutout = getProductCutoutImage(p?.metadata)
          const cutoutUrl = cutout && resolveImageUrl(cutout, 'carousel')
          if (cutoutUrl) return cutoutUrl

          const configuratorThumbnailUrl = p?.configuratorThumbnail
            ? resolveImageUrl(p.configuratorThumbnail, 'carousel')
            : ''
          if (configuratorThumbnailUrl) return configuratorThumbnailUrl

          const imgs = p?.metadata?.images
          if (!imgs?.length) return undefined
          const last = imgs[imgs.length - 1]
          return resolveImageUrl(last as any, 'carousel') || undefined
        })()
      })) || []
    }]
  }), [products]);

  const allOptions = useMemo(() => {
    const modulesOption = {
      id: 'modules',
      name: 'Modules',
      groups: [{ id: 'modules-group', name: 'Compatible Modules', selections: [] }]
    };
    const snap2Blocked = isSnap2Mode && (!configuratorState?.snap2Objects || configuratorState.snap2Objects.length === 0);
    const sizeEntries = products?.length > 1 && !isSnap2Mode ? [sizeOption] : [];
    const configEntries = snap2Blocked
      ? []
      : (configuratorState?.options || [])
          .filter(option => option.isVisible !== false)
          .map(option => ({
            ...option,
            groups: option.groups
              .filter(group => group.isVisible !== false)
              .map(group => ({
                ...group,
                selections: group.selections.filter(selection => selection.isVisible !== false)
              }))
          }));

    const rawList: (Option | SizeOption)[] = [
      ...(isSnap2Mode && !isVariantOptionHidden(modulesOption) ? [modulesOption] : []),
      ...sizeEntries.filter(opt => !isVariantOptionHidden(opt)),
      ...configEntries.filter(opt => !isVariantOptionHidden(opt)),
    ];
    rawList.forEach((option: Option | SizeOption) => {
      (option as Option).hasNonOption = option.groups.some(group =>
        group.selections.some(selection => selection.name.toLowerCase() === 'none')
      );
    });
    return rawList;
  }, [isSnap2Mode, products, configuratorState, sizeOption, isVariantOptionHidden]);

  const allOptionsWithoutModules = useMemo(
    () => allOptions.filter((option) => option.id !== 'modules'),
    [allOptions]
  );

  /** Snap2 lists modules under PIECES, not as a variant option — always omit `modules` here. */
  const variantPanelOptions = useMemo(
    () => (isSnap2Mode ? allOptionsWithoutModules : allOptions),
    [isSnap2Mode, allOptions, allOptionsWithoutModules]
  );

  useEffect(() => {
    if (activeOptionId == null) return;
    if (allOptions.some(o => o.id === activeOptionId)) return;
    const fallback = allOptions.find(o => o.id !== 'modules') ?? allOptions[0];
    setActiveOptionId(fallback ? fallback.id : null);
  }, [activeOptionId, allOptions, setActiveOptionId]);

  const optionHasVisibleFilters = useCallback(
    (option: { id: string; name: string }) => {
      const optionFilters = availableProductFilters?.[option.name];
      if (!optionFilters || Object.keys(optionFilters).length === 0) return false;
      const fullOption = allOptions?.find((o) => o.id === option.id);
      const groupCount = fullOption?.groups?.length ?? 0;
      return Object.keys(optionFilters).some((key) => {
        if (key === 'Collections') return groupCount > 1 && (optionFilters[key]?.length ?? 0) > 0;
        return (optionFilters[key]?.length ?? 0) > 0;
      });
    },
    [availableProductFilters, allOptions]
  );

  useEffect(() => {
    if (!configuratorState?.options?.length) return;
    const availableFilters = configuratorState.configuratorSettings?.availableProductFilters || {};
    const allFilterSets: ProductFilters = {};

    configuratorState.options.forEach(option => {
      if (option.name && availableFilters[option.name]) {
        const filterSets: { [key: string]: Set<string> } = {};
        availableFilters[option.name].forEach((filter: string) => {
          filterSets[filter] = new Set<string>();
        });

        option.groups.forEach(group => {
          group.selections.forEach(selection => {
            Object.keys(selection.filter || {}).forEach((key: string) => {
              const filterValues = selection.filter?.[key as keyof typeof selection.filter] as string[] | undefined;
              if (Array.isArray(filterValues) && filterSets[key]) {
                filterValues.forEach(filterValue => filterSets[key].add(filterValue));
              }
            });
          });
        });

        allFilterSets[option.name] = {};
        Object.keys(filterSets).forEach(key => {
          if (!allFilterSets[option.name]) {
            allFilterSets[option.name] = {};
          }
          allFilterSets[option.name][key] = Array.from(filterSets[key]).map(value => ({ value, checked: false }));
        });
      }
      if (option.groups && option.groups.length > 1) {
        if (!allFilterSets[option.name]) {
          allFilterSets[option.name] = {};
        }
        allFilterSets[option.name]['Collections'] = option.groups.map(group => ({ value: group.name, checked: false }));
      }
    });

    setAvailableProductFilters(prev => {
      const merged: ProductFilters = {};
      Object.keys(allFilterSets).forEach(optionName => {
        merged[optionName] = {};
        Object.keys(allFilterSets[optionName]).forEach(filterKey => {
          const prevOptions = prev?.[optionName]?.[filterKey];
          merged[optionName][filterKey] = allFilterSets[optionName][filterKey].map(
            item => ({
              ...item,
              checked: prevOptions?.find(p => p.value === item.value)?.checked ?? item.checked
            })
          );
        });
      });
      return merged;
    });
    setShowFilters(Object.keys(allFilterSets).length > 0 && Object.keys(allFilterSets).some(key => Object.keys(allFilterSets[key]).some(key2 => Object.keys(allFilterSets[key][key2]).length > 0)));
  }, [configuratorState?.options, configuratorState?.configuratorSettings?.availableProductFilters]);

  useEffect(() => {
    if (configuratorState?.selectedSelections) {
      setSelectedSelections(configuratorState.selectedSelections);
    }
    if (configuratorState?.configuratorSettings?.swatchSettings) {
      setSwatchRulesData(configuratorState.configuratorSettings.swatchSettings);
    }
    const snapCount = configuratorState?.snap2Objects?.length ?? 0;
    if (snapCount > 0 && prevSnap2ObjectCountRef.current === 0) {
      const firstNonModulesOption = allOptions.find(opt => opt.id !== 'modules');
      if (firstNonModulesOption) {
        setActiveOptionId((prev) => (prev === 'modules' ? prev : firstNonModulesOption.id));
      }
    }
    prevSnap2ObjectCountRef.current = snapCount;
  }, [configuratorState, allOptions]);

  // Check if any selection in the current product has a swatch
  const hasSelectionsWithSwatches = useMemo(() => {
    if (!configuratorState?.options) return false;
    return configuratorState.options.some(option =>
      option.groups.some(group =>
        group.selections.some(selection => selection.swatch !== undefined)
      )
    );
  }, [configuratorState]);

  // Helper function to get the selected value for an option
  const getSelectedValue = (option: Option | SizeOption) => {
    if (option.id === 'size') {
      return currentProduct?.name || '';
    }

    const selectedSelection = selectedSelections.find(
      sel => sel.optionId === option.id
    );
    if (!selectedSelection) return '';

    const group = option.groups.find(g => g.id === selectedSelection.groupId);
    const selection = group?.selections.find(s => s.id === selectedSelection.selectionId);
    return selection?.name || '';
  };

  // Header call sites know an option by id (list/tabs) or by display name
  // (accordion/tree/snap2), so accept either and resolve to the same value.
  const getSelectedValueForOption = (optionIdOrName: string) => {
    const needle = optionIdOrName?.trim().toLowerCase();
    if (!needle) return '';
    const option =
      allOptions.find(o => o.id.toLowerCase() === needle) ??
      allOptions.find(o => o.name?.trim().toLowerCase() === needle);
    return option ? getSelectedValue(option) : '';
  };

  // Action handlers
  const handleOptionClick = (optionId: string) => {
    setExpandToOptionIdOnOpen(optionId);
    setActiveOptionId(optionId);
    if (
      isSnap2Mode &&
      optionId === 'modules' &&
      !snap2ModulesEmbedInVariantSheet &&
      !isMobile
    ) {
      setIsModulePanelOpen(true);
      return;
    }
    if (!effectiveUseInlineVariantControls) {
      setIsVariantsOpen(true);
    }
  };

  const toggleHideAll = useCallback(() => {
    const newHiddenState = !controlsHidden;
    setControlsHidden(newHiddenState);
    sendMessageToIframe('TOGGLE_HIDE_ALL', { hideAll: newHiddenState }, uniqueId);
  }, [controlsHidden, setControlsHidden]);

  const handleSelectionSelectRef = useRef<(selection: Selection, optionId?: string) => void>(() => {});
  const handleSelectionSelect = useMemo(
    () => throttle((selection: Selection, optionId?: string) => handleSelectionSelectRef.current(selection, optionId), 500),
    []
  );

  // Navigation functions
  const handleNextOption = () => {
    const options = isSnap2Mode ? allOptionsWithoutModules : allOptions;
    if (!options.length) return;
    const findIndex = options.findIndex((opt) => opt.id === activeOptionId);
    const idx = findIndex >= 0 ? findIndex : 0;
    const newIndex = (idx + 1) % options.length;
    setActiveOptionId(options[newIndex].id);
  };

  const handlePreviousOption = () => {
    const options = isSnap2Mode ? allOptionsWithoutModules : allOptions;
    if (!options.length) return;
    const currentIndex = options.findIndex((opt) => opt.id === activeOptionId);
    const idx = currentIndex >= 0 ? currentIndex : 0;
    const newIndex = (idx - 1 + options.length) % options.length;
    setActiveOptionId(options[newIndex].id);
  };

  // Configure button handler for Snap2 mode
  const handleConfigureClick = useCallback(() => {
    if (isMobile) {
      setPreloading(false);
      setExpandToOptionIdOnOpen(null);
      // On mobile/tablet, open variants drawer.
      // Prefer first non-modules option; otherwise fall back to 'modules' so user can pick in the drawer.
      const firstNonModulesOption = allOptions.find(opt => opt.id !== 'modules');
      if (firstNonModulesOption) {
        setActiveOptionId(firstNonModulesOption.id);
      } else {
        setActiveOptionId('modules');
      }
      setIsVariantsOpen(true);
      if (isSnap2Mode && effectiveConfiguratorDisplayModeMobile === 'modal') {
        setIsModalOpen(true);
      }
    } else {
      setIsModalOpen(true);
      setIsVariantsOpen(true);
    }
  }, [
    allOptions,
    isMobile,
    isSnap2Mode,
    effectiveConfiguratorDisplayModeMobile,
    setPreloading,
    setActiveOptionId,
    setIsVariantsOpen,
    setIsModalOpen,
  ]);

  useEffect(() => {
    if (!isVariantsOpen && isSnap2Mode && isMobile && effectiveConfiguratorDisplayModeMobile === 'modal') {
      setIsModalOpen(false);
    }
  }, [
    isVariantsOpen,
    isSnap2Mode,
    isMobile,
    effectiveConfiguratorDisplayModeMobile,
    setIsModalOpen,
  ]);

  /** Return to the variants and optionally focus a named option (falling back to the first). */
  const openConfigurator = useCallback((optionName?: string) => {
    setIsSwatchBookOpen(false);
    if (allOptions.length > 0) {
      const name = optionName?.trim();
      let targetId: string | undefined;
      if (name) {
        const withSimilarity = allOptions.map((opt) => ({
          id: opt.id,
          similarity: stringSimilarity(opt.name.toLowerCase(), name.toLowerCase()),
        }));
        const best = withSimilarity.reduce((a, b) => (a.similarity >= b.similarity ? a : b));
        targetId = best.similarity > 0.4 ? best.id : undefined;
      }
      const resolved = targetId ?? allOptions[0].id;
      setExpandToOptionIdOnOpen(name ? resolved : null);
      setActiveOptionId(resolved);
    } else {
      setExpandToOptionIdOnOpen(null);
    }
    // Standard inline variants are already visible. Snap2 also uses this state for its settings sheet.
    if (!effectiveUseInlineVariantControls || isSnap2Mode) {
      setIsVariantsOpen(true);
    }
  }, [allOptions, effectiveUseInlineVariantControls, isSnap2Mode, setIsSwatchBookOpen, setActiveOptionId, setIsVariantsOpen]);

  /** Close variant configurator drawer. Exposed for custom buttons. */
  const closeConfigurator = useCallback(() => {
    closeSelectionDetails(false);
    setIsSwatchBookOpen(false);
    setIsVariantsOpen(false);
  }, [closeSelectionDetails, setIsVariantsOpen]);

  /** Open the swatch book. Exposed for custom buttons. */
  const openSwatchBook = useCallback(() => {
    setIsSwatchBookOpen(true);
  },[setIsSwatchBookOpen])

  /** Close the swatch book. Exposed for custom buttons. */
  const closeSwatchBook = useCallback(() => {
    setIsSwatchBookOpen(false);
  },[setIsSwatchBookOpen])

  const getString = useCallback(
    (key: string, vars?: StringInterpolationVars, fallback: string = '') =>{
      return resolveStringReplacement({
        rules: stringReplacements?.[key],
        vars,
        fallback,
      });
    },
    [stringReplacements],
  );

  const openConfiguratorOrSnap2 = useCallback(() => {
    if (isSnap2Mode) {
      handleConfigureClick();
    } else {
      openConfigurator();
    }
  }, [isSnap2Mode, handleConfigureClick, openConfigurator]);

  configureHandlerRef.current = openConfiguratorOrSnap2;
  const configureHandlerWindowRef = (window as any).ov25ConfigureHandlerRef;
  if (configureHandlerWindowRef) {
    configureHandlerWindowRef.current = openConfiguratorOrSnap2;
  }

  // flags.autoOpen opens this configurator once per injection, unless the viewport shows it inline:
  // opening an inline configurator shows nothing, yet would pop the drawer open after a resize.
  const usesInlineVariantControlsRef = useRef(effectiveUseInlineVariantControls);
  usesInlineVariantControlsRef.current = effectiveUseInlineVariantControls;
  useEffect(() => {
    if (!autoOpenRequestId) return;
    const timer = window.setTimeout(() => {
      if (!usesInlineVariantControlsRef.current) configureHandlerRef.current?.();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [autoOpenRequestId]);

  const openRef = (window as any).ov25OpenConfiguratorRef;
  const closeRef = (window as any).ov25CloseConfiguratorRef;
  const openSwatchRef = (window as any).ov25OpenSwatchBookRef;
  const closeSwatchRef = (window as any).ov25CloseSwatchBookRef;
  if (openRef) openRef.current = isSnap2Mode ? handleConfigureClick : openConfigurator;
  if (closeRef) closeRef.current = closeConfigurator;
  if (openSwatchRef) openSwatchRef.current = openSwatchBook;
  if (closeSwatchRef) closeSwatchRef.current = closeSwatchBook;

  useEffect(() => () => {
    const r1 = (window as any).ov25OpenConfiguratorRef;
    const r2 = (window as any).ov25CloseConfiguratorRef;
    const r3 = (window as any).ov25OpenSwatchBookRef;
    const r4 = (window as any).ov25CloseSwatchBookRef;
    if (r1) r1.current = null;
    if (r2) r2.current = null;
    if (r3) r3.current = null;
    if (r4) r4.current = null;
  }, []);

  // Expose cleanup function via window object
  useEffect(() => {
    (window as any).ov25CleanupConfigurator = cleanupConfigurator;
  }, [cleanupConfigurator]);

  // Handler for AR GLB data
  const handleARGLBData = useCallback(async (base64Data: string) => {
    try {
      const binaryString = atob(base64Data);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      
      const blob = new Blob([bytes], { type: 'model/gltf-binary' });
      await launchARWithGLBBlob(blob, undefined, 'ar-model-viewer-overlay');
    } catch (error) {
      console.error('Error handling AR GLB data:', error);
    }
  }, []);

  // Install the listener during the commit phase. A cached iframe can emit its one-shot initial
  // commerce messages before passive effects run, especially on Safari/iOS.
  useLayoutEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      try {
        const { type, payload } = event.data;
        
        // Skip if no payload or type
        if (!type) {
          return;
        }

        // Every instance, including the default/no-uniqueId instance, must accept messages only
        // from its currently mounted iframe. A retired iframe can otherwise repopulate checkout
        // state after cleanup while its replacement is still starting.
        const iframe = findIframeWithUniqueId(uniqueId) as HTMLIFrameElement | null;
        if (!iframe || event.source !== iframe.contentWindow) {
          return;
        }

        if (type === IFRAME_MSG_TRANSITION_SNAPSHOT || type === IFRAME_MSG_TRANSITION_SNAPSHOT_ERROR) {
          return;
        }

        // Not JSON: the renders arrive as transferred ImageBitmaps alongside their angles.
        if (type === AUTO_CUTOUT_THUMBNAILS_MESSAGE) {
          const { bitmaps, yaws } = event.data as { bitmaps?: unknown; yaws?: unknown };
          const incomingBitmaps = Array.isArray(bitmaps) ? (bitmaps as ImageBitmap[]) : [];
          const incomingYaws = Array.isArray(yaws) ? (yaws as number[]) : [];
          if (!carouselAutoCutoutsRef.current) {
            incomingBitmaps.forEach((bitmap) => bitmap.close());
            return;
          }
          const captureVersion = ++autoCutoutCaptureVersionRef.current;
          const accepted: Array<{ bitmap: ImageBitmap; yaw: AutoCutoutAngle }> = [];
          incomingBitmaps.forEach((bitmap, index) => {
            const yaw = incomingYaws[index];
            if (isAutoCutoutAngle(yaw)) accepted.push({ bitmap, yaw });
            else bitmap.close();
          });
          void Promise.all(
            accepted.map(async ({ bitmap, yaw }) => ({
              imageUrl: await imageBitmapToObjectUrl(bitmap),
              yaw,
            })),
          ).then((converted) => {
            const next = converted.filter(
              (thumbnail): thumbnail is AutoCutoutThumbnail => thumbnail.imageUrl !== null,
            );
            // A newer set (or teardown) won the race while we were copying pixels out.
            if (captureVersion !== autoCutoutCaptureVersionRef.current) {
              next.forEach(({ imageUrl }) => URL.revokeObjectURL(imageUrl));
              return;
            }
            replaceAutoCutoutThumbnails(next);
          });
          return;
        }

        
        // AR_GLB_DATA sends raw base64 string, don't parse it
        const data = (type === 'AR_GLB_DATA' || !payload) ? {} : JSON.parse(payload);
        switch (type) {
          case 'ALL_PRODUCTS':
            console.log('[ov25-ui] ALL_PRODUCTS received:', data);
            data?.forEach?.((p: any, i: number) => {
              console.log(`[ov25-ui] Product ${i} (id=${p?.id}) metadata:`, p?.metadata);
            });
            setProducts(data);
            break;
          case 'CURRENT_PRODUCT_ID': {
            // The initial ID can arrive after the first state messages. It describes the same
            // initial configuration, so only clear snapshots for an actual product transition.
            // OV25 emits numeric DB IDs while selections and legacy integrations may use strings;
            // normalize both forms before comparison so an equivalent ID cannot clear a quote.
            const comparableProductId =
              data == null ? undefined : String(data);
            const previousProductId =
              currentProductIdRef.current == null
                ? undefined
                : String(currentProductIdRef.current);
            if (
              previousProductId != null &&
              comparableProductId != null &&
              comparableProductId !== previousProductId
            ) {
              resetCommerceSnapshots();
            }
            if (data != null) {
              currentProductIdRef.current = data;
            }
            setCurrentProductId(data);
            break;
          }
          case 'SELECTED_SELECTIONS': {
            const raw = Array.isArray(data)
              ? data.filter(
                  (r: unknown): r is { optionId: string; groupId: string; selectionId: string } =>
                    !!r &&
                    typeof r === 'object' &&
                    typeof (r as { optionId?: unknown }).optionId === 'string' &&
                    typeof (r as { groupId?: unknown }).groupId === 'string' &&
                    typeof (r as { selectionId?: unknown }).selectionId === 'string'
                )
              : [];
            const byOptionId = new Map<
              string,
              { optionId: string; groupId: string; selectionId: string }
            >();
            for (const r of raw) {
              byOptionId.set(r.optionId, {
                optionId: r.optionId,
                groupId: r.groupId,
                selectionId: r.selectionId,
              });
            }
            const fromIframe = Array.from(byOptionId.values());
            setSelectedSelections(fromIframe);
            setConfiguratorState((prev) => {
              if (!prev) return prev;
              return {
                options: prev.options,
                configuratorSettings: prev.configuratorSettings,
                snap2Objects: prev.snap2Objects,
                selectedSelections: fromIframe,
              };
            });
            break;
          }
          case 'ANIMATION_STATE':
            setCanAnimate(data !== 'unavailable');
            setAnimationState(data);
            break;
          case 'CONFIGURATOR_STATE':
            if (isSnap2Mode) {
              setIsModuleSelectionLoading(false);
            }
            // Preserve existing visibility state when CONFIGURATOR_STATE is received
            setConfiguratorState(prev => {
              // Create a map of existing visibility states for quick lookup
              const existingVisibility = new Map<string, { option?: boolean; groups: Map<string, { group?: boolean; selections: Map<string, boolean> }> }>();
              
              if (prev) {
                prev.options.forEach(option => {
                  const groupMap = new Map<string, { group?: boolean; selections: Map<string, boolean> }>();
                  option.groups.forEach(group => {
                    const selectionMap = new Map<string, boolean>();
                    group.selections.forEach(selection => {
                      if (selection.isVisible !== undefined) {
                        selectionMap.set(selection.id, selection.isVisible);
                      }
                    });
                    groupMap.set(group.id, {
                      group: group.isVisible,
                      selections: selectionMap
                    });
                  });
                  existingVisibility.set(option.id, {
                    option: option.isVisible,
                    groups: groupMap
                  });
                });
              }
              
              // Merge incoming data with existing visibility state
              const initializedData = {
                ...data,
                options: (data.options || []).map((option: Option) => {
                  const existing = existingVisibility.get(option.id);
                  return {
                    ...option,
                    isVisible: option.isVisible !== undefined 
                      ? option.isVisible 
                      : (existing?.option !== undefined ? existing.option : true),
                    groups: (option.groups || []).map((group: Group) => {
                      const existingGroup = existing?.groups.get(group.id);
                      return {
                        ...group,
                        isVisible: group.isVisible !== undefined
                          ? group.isVisible
                          : (existingGroup?.group !== undefined ? existingGroup.group : true),
                        selections: orderConfiguratorSelectionsWithNoneFirst(
                          (group.selections || []).map((selection: Selection) => ({
                            ...selection,
                            isVisible: selection.isVisible !== undefined
                              ? selection.isVisible
                              : (existingGroup?.selections.get(selection.id) !== undefined
                                  ? existingGroup.selections.get(selection.id)
                                  : true),
                          })),
                        )
                      };
                    }).filter(group => group.selections.length > 0)
                  };
                })
              };
              return initializedData;
            });
            break;
          case 'CURRENT_PRICE': {
            const normalizedPrice = normalizePricePayload(data);
            if (!normalizedPrice) break;
            const pricePayload = applyDisplayCurrencySymbolToPricePayload(
              normalizedPrice,
              effectiveCurrencySymbol,
            );
            latestPriceRef.current = pricePayload;
            setCommercePriceSnapshot(pricePayload);
            setPrice(pricePayload.totalPrice);
            setSubtotal(pricePayload.subtotal);
            setFormattedSubtotal(pricePayload.formattedSubtotal);
            setFormattedPrice(pricePayload.formattedPrice);
            setDiscount(pricePayload.discount);
            setHasReceivedPrice(true);
            onChangeRef.current?.({ skus: latestSkuRef.current ?? null, price: pricePayload });
            break;
          }
          case 'CURRENT_SKU': {
            const skuPayload = normalizeSkuPayload(data);
            if (!isUsableIframeSkuPayload(skuPayload)) break;
            latestSkuRef.current = skuPayload;
            setCurrentSku(skuPayload);
            setHasReceivedSku(true);
            onChangeRef.current?.({ skus: skuPayload, price: latestPriceRef.current ?? null });
            break;
          }
          case 'RANGE':
            setRange(data);
            break;
          case 'AR_PREVIEW_LINK':
            const userAgent = detectUserAgent();
            if (userAgent !== 'windows' && userAgent !== 'mac') {
              window.location.href = data;
            } else {
              setArPreviewLink(data);
            }
            break;
          case 'AVAILABLE_CAMERAS':
            setAvailableCameras(data);
            break;
          case 'AVAILABLE_LIGHTS':
            setAvailableLights(data);
            break;
          case 'AR_GLB_DATA':
            handleARGLBData(payload);
            break;
          case 'CURRENT_QUERY_STRING':
            const currentUrl = new URL(window.location.href);
            currentUrl.search = data;
            window.history.replaceState(window.history.state, '', currentUrl.toString());
            break;
          case 'CURRENT_BED_SIZE': {
            const raw = data?.size;
            const next =
              typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;
            setCurrentBedSize(next);
            break;
          }
          case 'ERROR':
            setError(new Error(data));
            break;
          case 'SNAP2_SAVE_RESPONSE':
            if (data.success) {
              const currentUrl = window.location.origin + window.location.pathname;
              const urlParams = new URLSearchParams();
              urlParams.set('configuration_uuid', data.uuid);
              urlParams.set('product_link', productLink || '');
              const shareableUrl = `${currentUrl}?${urlParams.toString()}`;
              setSnap2SaveResponse({ success: true, shareUrl: shareableUrl });
            } else {
              setSnap2SaveResponse({ success: false, error: data.error || 'Failed to save configuration' });
            }
            break;
          case 'COMPATIBLE_MODULES': {
            const modulesList = Array.isArray(data?.modules) ? data.modules : [];
            setCompatibleModules((prev) =>
              compatibleModuleListsEqual(prev, modulesList) ? prev : modulesList
            );
            if (modulesList.length > 0) {
              setIsModuleSelectionLoading(false);
              setIsSnap2CheckoutSheetOpen(false);
              const openModulesInVariantSheet =
                effectiveUseInlineVariantControls || snap2ModulesEmbedInVariantSheet;
              if (isMobile) {
                setExpandToOptionIdOnOpen(openModulesInVariantSheet ? 'modules' : null);
                setActiveOptionId('modules');
                if (!hasConfigureButtonState && !data.isInitialLoad) {
                  setIsVariantsOpen(true);
                }
              } else if (openModulesInVariantSheet) {
                setExpandToOptionIdOnOpen('modules');
                setActiveOptionId('modules');
                if (data?.isInitialLoad !== true) {
                  setIsVariantsOpen(true);
                }
              } else if (data?.isInitialLoad !== true) {
                setIsModulePanelOpen(true);
              }
            } else if (isMobile && configuratorStateRef.current?.snap2Objects?.length) {
              const firstVariant = configuratorStateRef.current.options?.[0];
              if (firstVariant) {
                setActiveOptionId(firstVariant.id);
              }
            }
            break;
          }
          case 'SELECT_MODULE_RECEIVED':
            // Loading state is now managed by InitialiseMenu component (when configuratorState.snap2Objects.length > 0). this is too early to set it to false, since 3D scene is not yet loaded.
            break;
          case 'SHOW_OPTION':
          case 'HIDE_OPTION':
            setConfiguratorState(prev => {
              if (!prev) return prev;
              const isVisible = type === 'SHOW_OPTION';
              const optionExists = prev.options.some(opt => opt.id === data.optionId);
              if (!optionExists) {
                console.warn(`Visibility message received for unknown option ID: ${data.optionId}`);
                return prev;
              }
              return {
                ...prev,
                options: prev.options.map(option => 
                  option.id === data.optionId 
                    ? { ...option, isVisible }
                    : option
                )
              };
            });
            break;
          case 'SHOW_GROUP':
          case 'HIDE_GROUP':
            setConfiguratorState(prev => {
              if (!prev) return prev;
              const isVisible = type === 'SHOW_GROUP';
              const option = prev.options.find(opt => opt.id === data.optionId);
              if (!option) {
                console.warn(`Visibility message received for unknown option ID: ${data.optionId}`);
                return prev;
              }
              const groupExists = option.groups.some(grp => grp.id === data.groupId);
              if (!groupExists) {
                console.warn(`Visibility message received for unknown group ID: ${data.groupId} in option: ${data.optionId}`);
                return prev;
              }
              return {
                ...prev,
                options: prev.options.map(option => 
                  option.id === data.optionId
                    ? {
                        ...option,
                        groups: option.groups.map(group =>
                          group.id === data.groupId
                            ? { ...group, isVisible }
                            : group
                        )
                      }
                    : option
                )
              };
            });
            break;
          case 'SHOW_SELECTION':
          case 'HIDE_SELECTION':
            setConfiguratorState(prev => {
              if (!prev) return prev;
              const isVisible = type === 'SHOW_SELECTION';
              const option = prev.options.find(opt => opt.id === data.optionId);
              if (!option) {
                console.warn(`Visibility message received for unknown option ID: ${data.optionId}`);
                return prev;
              }
              const group = option.groups.find(grp => grp.id === data.groupId);
              if (!group) {
                console.warn(`Visibility message received for unknown group ID: ${data.groupId} in option: ${data.optionId}`);
                return prev;
              }
              const selectionExists = group.selections.some(sel => sel.id === data.selectionId);
              if (!selectionExists) {
                console.warn(`Visibility message received for unknown selection ID: ${data.selectionId} in group: ${data.groupId}, option: ${data.optionId}`);
                return prev;
              }
              return {
                ...prev,
                options: prev.options.map(option => 
                  option.id === data.optionId
                    ? {
                        ...option,
                        groups: option.groups.map(group =>
                          group.id === data.groupId
                            ? {
                                ...group,
                                selections: group.selections.map(selection =>
                                  selection.id === data.selectionId
                                    ? { ...selection, isVisible }
                                    : selection
                                )
                              }
                            : group
                        )
                      }
                    : option
                )
              };
            });
            break;
        }
      } catch (error) {
        console.error('Error handling message:', error, 'Event data:', event.data);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    handleARGLBData,
    effectiveCurrencySymbol,
    isMobile,
    effectiveUseInlineVariantControls,
    hasConfigureButtonState,
    resetCommerceSnapshots,
    snap2ModulesEmbedInVariantSheet,
    replaceAutoCutoutThumbnails,
  ]);

  const hasCutout = !!(currentProduct?.metadata as any)?.cutoutImage
  const cutoutFirst = hasCutout && (isMobile || !deferThreeD)
  const cutoutBacksThreeD =
    showCarousel &&
    (carouselLayout === CarouselDisplayMode.Carousel ||
      carouselLayoutMobile === CarouselDisplayMode.Carousel)
  const productImages = getProductGalleryImages(currentProduct?.metadata, {
    cutoutFirst,
    includeCutout: !cutoutBacksThreeD,
  })
  const { materialImages: autoCutoutMaterialImages, cutoutImages: autoCutoutImages } =
    composeAutoCutoutGalleryImages({
      enabled: carouselAutoCutouts,
      materialThumbnail: materialThumbnailFromConfiguratorState(configuratorState),
      cutouts: autoCutoutThumbnails,
    })
  const autoCutoutAngleByImage = useMemo(
    () => autoCutoutAngleByImageUrl(autoCutoutThumbnails),
    [autoCutoutThumbnails],
  )
  // A cutout tile is an angle shortcut inside the 360 viewer, not a still to swap in, so selecting
  // one orbits the live camera instead. `null` gives the shopper free orbit back.
  const selectAutoCutoutAngle = useCallback((yawDeg: number | null) => {
    sendMessageToIframe(AUTO_CUTOUT_SELECT_ANGLE_MESSAGE, { yawDeg }, uniqueId)
  }, [uniqueId])
  const {
    images: allImages,
    threeDIndex: galleryIndexToUse,
    initialIndex: initialGalleryIndex,
  } = composeGalleryOrder({
    materialImages: autoCutoutMaterialImages,
    cutoutImages: autoCutoutImages,
    galleryImages: [...(images || []), ...productImages],
    deferThreeD,
  })

  const [galleryIndex, setGalleryIndex] = useState(0);

  /**
   * `galleryIndex` starts at 0, which used to *be* the tile we wanted: the 360, or the first
   * gallery image when deferring. Auto cutouts push both along — the material shot takes index
   * 0 — so the raw default would now open on the swatch. Snap the untouched default across to
   * whatever the strip says it should be. Only index 0 is moved, so once the shopper has picked
   * a tile their choice stands; the material shot arriving late is what makes this necessary.
   */
  useEffect(() => {
    setGalleryIndex((current) => (current === 0 ? initialGalleryIndex : current));
  }, [initialGalleryIndex]);

  const shouldRestoreInlineGalleryToIframe =
    allImages.length > 0 &&
    configuratorDisplayModeUsesInlineVariants(
      isMobile ? effectiveConfiguratorDisplayModeMobile : configuratorDisplayMode,
    );

  const restoreInlineGalleryToIframe = useCallback(() => {
    if (!shouldRestoreInlineGalleryToIframe) return;
    if (galleryIndex !== galleryIndexToUse) {
      setGalleryIndex(galleryIndexToUse);
    }
  }, [galleryIndex, galleryIndexToUse, shouldRestoreInlineGalleryToIframe]);

  const handleSelectionSelectImpl = useCallback((selection: Selection, optionId?: string) => {
    const currentOptionId = optionId || activeOptionId;
    if (currentOptionId === 'size') {
      restoreInlineGalleryToIframe();
      if (currentProductId !== selection.id) {
        if (isSelectingProduct.current) return;
        isSelectingProduct.current = true;
        resetCommerceSnapshots();
        currentProductIdRef.current = selection.id;
        setPendingProductId(selection.id);
        setSelectedSelections(prev => {
          const newSelections = prev.filter(sel => sel.optionId !== 'size');
          return [...newSelections, { optionId: 'size', selectionId: selection.id }];
        });
        sendMessageToIframe('SELECT_PRODUCT', selection.id, uniqueId);
        setCurrentProductId(selection.id);
      }
      return;
    }
    setSelectedSelections(prev => {
      const newSelections = prev.filter(sel => sel.optionId !== currentOptionId);
      return [...newSelections, { optionId: currentOptionId || '', groupId: selection.groupId, selectionId: selection.id }];
    });
    sendMessageToIframe('SELECT_SELECTION', {
      optionId: currentOptionId,
      groupId: selection.groupId,
      selectionId: selection.id
    }, uniqueId);
    restoreInlineGalleryToIframe();
  }, [activeOptionId, currentProductId, resetCommerceSnapshots, restoreInlineGalleryToIframe, uniqueId]);
  handleSelectionSelectRef.current = handleSelectionSelectImpl;

  const contextValue: OV25UIContextType = {
    // Shadow DOM references
    shadowDOMs,
    cssString,
    // State
    products,
    currentProductId,
    configuratorState,
    selectedSelections,
    activeOptionId,
    quantity,
    price,
    subtotal,
    formattedPrice,
    hasReceivedPrice,
    hasReceivedSku,
    isCheckoutPayloadReady: isCheckoutPayloadReady(hasReceivedPrice, hasReceivedSku),
    discount,
    formattedSubtotal,
    galleryIndex,
    currentSku,
    range,
    drawerSize,
    isVariantsOpen,
    isDrawerOrDialogOpen,
    galleryCarouselFullscreenImage,
    setGalleryCarouselFullscreenImage,
    configuratorTransitionProxyBitmap,
    configuratorTransitionProxyMode,
    configuratorClosingProxyRect,
    useInstantIframeCloseRestore,
    setConfiguratorTransitionProxyBitmap,
    setConfiguratorTransitionProxyMode,
    setConfiguratorClosingProxyRect,
    setUseInstantIframeCloseRestore,
    releaseConfiguratorTransitionProxy,
    stackedGalleryCloseSyncImmediateRef,
    arPreviewLink,
    error,
    canAnimate,
    animationState,
    iframeRef,
    isMobile,
    selectionDetailsUsesMobileMode,
    isProductGalleryStacked,
  carouselLayout,
  carouselLayoutMobile,
  carouselMaxImagesDesktop,
  carouselMaxImagesMobile,
  carouselAutoCutouts,
  autoCutoutMaterialImages,
  autoCutoutImages,
  autoCutoutAngleByImage,
  selectAutoCutoutAngle,
  showCarousel: showCarouselForViewport,
    deferThreeD,
    configuratorGalleryIsDeferred,
    showOptional,
    hidePricing,
    disableAddToCart,
    disableBuyNow,
    hideAr,
    hideGestureHint,
    galleryIndexToUse,
    // Coming from injectConfigurator options
    productLink,
    apiKey,
    configurationUuid,
    stringReplacements,
    bedAllowNoneQueryValue,
    diningShowAttachmentPoints,
    currentBedSize,
    bedFilterSelectionsByCurrentSize,
    currencySymbol: effectiveCurrencySymbol,
    buyNowFunction: buyNowWithPayload,
    addToBasketFunction: addToBasketWithPayload,
    buySwatches,
    images,
    logoURL,
    hideLogo,
    mobileLogoURL,
    uniqueId,
    initialiseMenuUsesExternalSelector,
    // Computed values
    currentProduct,
    sizeOption,
    activeOption: activeOption,
    availableProductFilters,
    optionHasVisibleFilters,
    showFilters,
    allOptions,
    allOptionsWithoutModules,
    variantPanelOptions,
    searchQueries,
    selectedSwatches,
    swatchRulesData,
    isSwatchBookOpen,
    swatchBookFlash,
    setSwatchBookFlash,
    hasSelectionsWithSwatches,
    availableCameras,
    availableLights,
    isSnap2Mode,
    commercePriceSnapshot,
    isSnap2CheckoutSheetOpen,
    setIsSnap2CheckoutSheetOpen,
    snap2SaveResponse,
    isModalOpen,
    controlsHidden,
    hasConfigureButton: hasConfigureButtonState,
    useInlineVariantControls: effectiveUseInlineVariantControls,
    configuratorDisplayMode,
    configuratorDisplayModeMobile: effectiveConfiguratorDisplayModeMobile,
    stickyLayoutActive,
    stickyLayoutSnapshot,
    carouselTarget,
    setStickyOptionHeader,
    setStickyCarouselHost,
    useSimpleVariantsSelector,
    configuratorTriggerStyle: isMobile ? (configuratorTriggerStyleMobileProp ?? configuratorTriggerStyle) : configuratorTriggerStyle,
    variantDisplayStyleMobile,
    variantDisplayStyleInline,
    variantDisplayStyleInlineMobile,
    variantDisplayStyleOverlay,
    variantDisplayStyleOverlayMobile,
    selectionDetailsDisplayMode,
    selectionDetailsState,
    snap2VariantSheetSide,
    snap2ModuleSheetPosition,
    snap2ModulesEmbedInVariantSheet,
    shareDialogTrigger,
    skipNextDrawerCloseRef,
    skipNextShareClickRef,
    expandToOptionIdOnOpen,
    setExpandToOptionIdOnOpen,
    preloading,
    setPreloading,
    resetIframe: () => setIframeResetKey(prev => prev + 1),
    iframeResetKey,
    configureHandlerRef,
    // Module selection state
    compatibleModules,
    isModuleSelectionLoading,
    selectedModuleType,
    isModulePanelOpen,
    // Methods
    setProducts,
    setCurrentProductId,
    setConfiguratorState,
    setSelectedSelections,
    setActiveOptionId,
    setQuantity,
    setPrice,
    setSubtotal,
    setDiscount,
    setGalleryIndex,
    setCurrentSku,
    setRange,
    setDrawerSize,
    setIsVariantsOpen,
    setIsDrawerOrDialogOpen,
    setArPreviewLink,
    setError,
    setCanAnimate,
    setAnimationState,
    setAvailableProductFilters,
    setSearchQuery,
    setSelectedSwatches,
    toggleSwatch,
    isSwatchSelected,
    openSelectionDetails,
    preloadSelectionDetails,
    commitSelectionDetailsPreload,
    closeSelectionDetails,
    pinSelectionDetails,
    scheduleSelectionDetailsClose,
    cancelSelectionDetailsClose,
    markSelectionDetailsApplied,
    isSelectionDetailsApplied,
    setSwatchRulesData,
    setIsSwatchBookOpen,
    setAvailableCameras,
    selectCamera,
    setAvailableLights,
    selectLightGroup,
    setSnap2SaveResponse,
    setIsModalOpen,
    setControlsHidden,
    setHasConfigureButton,
    setShareDialogTrigger,
    toggleHideAll,
    // Module selection methods
    setCompatibleModules,
    setIsModuleSelectionLoading,
    setSelectedModuleType,
    setIsModulePanelOpen,
    // Actions
    handleSelectionSelect,
    handleOptionClick,
    handleNextOption,
    handlePreviousOption,
    getSelectedValue,
    getSelectedValueForOption,
    toggleAR: handleToggleAR,
    cleanupConfigurator,
    applySearchAndFilters,
    openConfigurator,
    openConfiguratorOrSnap2,
    closeConfigurator,
    openSwatchBook,
    closeSwatchBook,
    getString,
  };

  return (
    <OV25UIContext.Provider value={contextValue}>
      {children}
      {isSnap2Mode && <SaveSnap2Dialog />}
    </OV25UIContext.Provider>
  );
};

// Custom hook to use the context
export const useOV25UI = () => {
  const context = useContext(OV25UIContext);
  if (context === undefined) {
    throw new Error('useOV25UI must be used within an OV25UIProvider');
  }
  return context;
}; 
