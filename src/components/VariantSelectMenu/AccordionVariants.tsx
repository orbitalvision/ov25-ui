import React, { useMemo, useCallback, useState, useEffect } from 'react';
import { AccordionTrigger } from './AccordionTrigger.js';
import { VariantsContent } from './VariantsContent.js';
import { GroupedVariantsList } from './GroupedVariantsList.js';
import { SizeVariantCard } from './variant-cards/SizeVariantCard.js';
import { DefaultVariantCard } from './variant-cards/DefaultVariantCard.js';
import { useOV25UI } from '../../contexts/ov25-ui-context.js';
import { Variant } from './ProductVariants.js';
import { getGridColsClass } from './DesktopVariants.js';
import { FilterControls } from './FilterControls.js';
import { FilterContent } from './FilterContent.js';
import { Snap2ModulesOptionBody } from './Snap2ModulesOptionBody.js';
import {
  selectionBedSizeFromMetadata,
  type ConfiguratorSelectionBedMetadata,
} from '../../utils/configurator-utils.js';

const capitalizeWords = (str: string) =>
  str.split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');

export type AccordionVariantsMode = 'inline' | 'drawer';

export interface AccordionVariantsProps {
  mode: AccordionVariantsMode;
  reserveCheckoutSpace?: boolean;
}

export const AccordionVariants: React.FC<AccordionVariantsProps> = ({ mode, reserveCheckoutSpace }) => {
  const {
    sizeOption,
    handleSelectionSelect,
    currentProductId,
    selectedSelections,
    products,
    variantPanelOptions,
    applySearchAndFilters,
    searchQueries,
    availableProductFilters,
    isMobile,
    isVariantsOpen,
    isSnap2Mode,
    setActiveOptionId,
    expandToOptionIdOnOpen,
    setExpandToOptionIdOnOpen,
    hidePricing,
    getString,
    getSelectedValueForOption,
  } = useOV25UI();

  const [expandedAccordion, setExpandedAccordion] = useState<string | null>(null);
  const [isFilterOpen, setIsFilterOpen] = useState<Record<string, boolean>>({});

  const toggleFilter = useCallback((optionId: string) => {
    setIsFilterOpen(prev => ({ ...prev, [optionId]: !prev[optionId] }));
  }, []);


  const handleVariantSelect = useCallback((variant: Variant) => {
    const selection = variant.selection ? {
      ...variant.selection,
      groupId: variant.groupId ?? variant.selection.groupId,
    } : {
      id: variant.id,
      name: variant.name,
      price: variant.price,
      blurHash: variant.blurHash || '',
      groupId: variant.groupId,
      thumbnail: variant.image,
      miniThumbnails: variant.image ? { medium: variant.image } : undefined,
    };
    handleSelectionSelect(selection as any, variant.optionId);
  }, [handleSelectionSelect]);

  const filteredOptions = useMemo(() => {
    return variantPanelOptions.map((option) => {
      if (option.id === 'size' || option.id === 'modules') return option;
      return applySearchAndFilters(option, option.id);
    });
  }, [variantPanelOptions, applySearchAndFilters, searchQueries, availableProductFilters]);

  const sizeVariants = useMemo(() => {
    if (!sizeOption?.groups?.[0]?.selections) return [];
    return sizeOption.groups[0].selections.map(selection => ({
      id: selection?.id,
      optionId: 'size',
      name: selection?.name,
      bedSize: selectionBedSizeFromMetadata(selection as { metadata?: ConfiguratorSelectionBedMetadata }),
      price: selection?.price,
      image: selection?.thumbnail || '',
      blurHash: (selection as any)?.blurHash,
      data: products?.find(p => p?.id === selection?.id),
      isSelected: selection.id === currentProductId || selectedSelections.some(
        sel => sel.optionId === 'size' && sel.selectionId === selection.id
      )
    }));
  }, [sizeOption, currentProductId, selectedSelections, products]);

  const allOptionsVariants = useMemo(() => {
    return filteredOptions
      .map((filteredOption, index) => {
        const option = variantPanelOptions[index];
        if (option.id === 'size') return null;
        if (option.id === 'modules') {
          return { optionId: 'modules', optionName: option.name, variants: [] as any[] };
        }
        return {
          optionId: option.id,
          optionName: option.name,
          variants: filteredOption.groups
            ?.filter(group => 'name' in group && group.name)
            ?.map(group => ({
              groupName: 'name' in group ? group.name : 'Default Group',
                priceSummary: 'priceSummary' in group ? group.priceSummary : undefined,
              variants: group?.selections?.map(selection => ({
                id: selection?.id,
                groupId: group?.id,
                optionId: option.id,
                name: selection?.name,
                bedSize: selectionBedSizeFromMetadata(selection as { metadata?: ConfiguratorSelectionBedMetadata }),
                price: selection?.price,
                image: (selection as any)?.miniThumbnails?.medium || selection.thumbnail || '',
                blurHash: (selection as any).blurHash,
                isSelected: selectedSelections.some(
                  sel => sel.optionId === option.id &&
                    sel.groupId === group.id &&
                    sel.selectionId === selection.id
                ),
                swatch: (selection as any)?.swatch,
                selection,
              })) ?? []
            })) || []
        };
      })
      .filter((item): item is { optionId: string; optionName: string; variants: any[] } => item !== null);
  }, [filteredOptions, variantPanelOptions, selectedSelections]);

  const showSize = variantPanelOptions.some((o) => o.id === 'size') && sizeVariants.length > 0;

  const tabIds = useMemo(() => {
    return showSize ? ['size', ...allOptionsVariants.map((o) => o.optionId)] : allOptionsVariants.map((o) => o.optionId);
  }, [showSize, allOptionsVariants]);

  const prevOpenRef = React.useRef(false);
  useEffect(() => {
    const justOpened = isVariantsOpen && !prevOpenRef.current;
    prevOpenRef.current = isVariantsOpen;
    if (mode === 'inline' && !isSnap2Mode) {
      // Inline has no drawer-open transition. Consume the request once so a
      // manual collapse sticks and the same button can reopen the section.
      if (expandToOptionIdOnOpen && tabIds.includes(expandToOptionIdOnOpen)) {
        setExpandedAccordion(expandToOptionIdOnOpen);
        setExpandToOptionIdOnOpen(null);
      }
    } else if (justOpened) {
      setExpandedAccordion(expandToOptionIdOnOpen && tabIds.includes(expandToOptionIdOnOpen) ? expandToOptionIdOnOpen : null);
    }
  }, [mode, isSnap2Mode, isVariantsOpen, expandToOptionIdOnOpen, setExpandToOptionIdOnOpen, tabIds]);

  const handleAccordionClick = useCallback((optionId: string) => {
    const next = expandedAccordion === optionId ? null : optionId;
    setExpandedAccordion(next);
    setActiveOptionId(next);
  }, [expandedAccordion, setActiveOptionId]);

  const getOptionHeaderLabel = useCallback(
    (optionName: string) =>
      capitalizeWords(
        getString(
          'optionHeader',
          { OPTION_NAME: optionName, SELECTED_VARIANT_NAME: getSelectedValueForOption(optionName) },
          optionName
        )
      ),
    [getString, getSelectedValueForOption]
  );

  return (
    <div
      data-ov25-accordion-variants-mode={mode}
      className="ov25-accordion-variants-container ov:flex ov:flex-col ov:min-h-0 ov:h-full ov:overflow-hidden  ov:pb-0"
    >
      {showSize && (
        <>
          <AccordionTrigger
            label={getOptionHeaderLabel('Size')}
            isExpanded={expandedAccordion === 'size'}
            onClick={() => handleAccordionClick('size')}
          />
          {expandedAccordion === 'size' && (
            <div
              className={`ov:min-h-0 ov:max-h-full ov:overflow-y-auto  ov:pt-4 ov:pb-4 ${(reserveCheckoutSpace ?? (mode === 'drawer' && isMobile && !hidePricing)) ? 'ov:pb-20' : ''}`}
              {...(mode === 'inline' ? { 'data-ov25-list-variants-content': true as const } : {})}
            >
              <div className={`ov25-size-variant-card-grid ov:grid ${getGridColsClass(2)}`}>
                <VariantsContent
                  variantsToRender={sizeVariants}
                  VariantCard={SizeVariantCard}
                  isMobile={isMobile}
                  onSelect={handleVariantSelect}
                />
              </div>
            </div>
          )}
        </>
      )}
      {allOptionsVariants.map(({ optionId, optionName, variants }) => {
        const isExpanded = expandedAccordion === optionId;
        return (
          <React.Fragment key={optionId}>
            <AccordionTrigger
              label={getOptionHeaderLabel(optionName)}
              isExpanded={isExpanded}
              onClick={() => handleAccordionClick(optionId)}
            />
            {isExpanded && (
              <div className="ov:relative ov:min-h-0 ov:max-h-full ov:flex ov:flex-col">
                {optionId !== 'modules' && (
                  <FilterControls
                    isFilterOpen={!!isFilterOpen[optionId]}
                    setIsFilterOpen={() => toggleFilter(optionId)}
                    isGrouped={false}
                    optionId={optionId}
                  />
                )}
                <div className="ov:relative ov:min-h-0 ov:flex-1 ov:flex ov:flex-col ov:pb-4">
                  <div
                    className={`ov:min-h-0 ov:flex-1 ${(reserveCheckoutSpace ?? (mode === 'drawer' && isMobile && !hidePricing)) ? 'ov:pb-20' : ''} ${optionId !== 'modules' && isFilterOpen[optionId] ? 'ov:overflow-hidden' : 'ov:overflow-y-auto'}`}
                    {...(mode === 'inline' ? { 'data-ov25-list-variants-content': true as const } : {})}
                  >
                    {optionId === 'modules' ? (
                      <Snap2ModulesOptionBody />
                    ) : (
                      <GroupedVariantsList
                        groups={variants}
                        optionName={optionName}
                        VariantCard={DefaultVariantCard}
                        isMobile={isMobile}
                        onSelect={handleVariantSelect}
                        showGroupHeaders={variants.length > 1}
                        compactSpacing
                      />
                    )}
                  </div>
                  {optionId !== 'modules' && isFilterOpen[optionId] && (
                    <FilterContent optionId={optionId} wrapperVariant="accordion" />
                  )}
                </div>
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
