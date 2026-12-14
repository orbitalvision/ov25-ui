import { useState, useCallback, useMemo } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import type { StringReplacementRule } from 'ov25-ui';
import { ScrollArea } from '../../ui/scroll-area';
import { CSSEditor } from '../../ui/css-editor';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import { STYLE_GROUPS } from '../../../lib/config/configurator-style-variables';
import { OV25_VARIANT_RING_MODE_SOLID, OV25_VARIANT_THUMB_RING_MODE_VAR } from '../../../lib/config/variant-selection-style';
import { formStringReplacementsToSerializable } from '../../../lib/string-replacements-config';
import type { TypeSettings } from '../types';
import { NEW_THEME_STYLE_VARIABLES } from '../theme-style';
import { SectionHeader, SectionDivider, SwitchRow } from '../shared-ui';
import { StyleControl } from './controls';
import { FontSourcesEditor } from './FontSourcesEditor';
import { ElementRuleBuilder } from './ElementRuleBuilder';
import { StringReplacementsEditor } from './StringReplacementsEditor';

interface StylePanelProps {
  currentSettings: TypeSettings;
  /** Omitted for the full editor. Null means a legacy store with no saved settings. */
  legacyStyleBaseline?: TypeSettings | null;
  updateSettings: <K extends keyof TypeSettings>(key: K, value: TypeSettings[K]) => void;
  updateNested: (section: keyof TypeSettings, key: string, value: unknown) => void;
}

function CollapsibleGroup({ label, description, defaultOpen = true, children }: {
  label: string; description: string; defaultOpen?: boolean; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="min-w-0 space-y-2.5">
      <button type="button" onClick={() => setOpen(!open)} className="flex min-w-0 w-full items-center gap-1.5 text-left">
        <span className="min-w-0 flex-1">
          <SectionHeader description={description}>{label}</SectionHeader>
        </span>
        {open ? <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />}
      </button>
      {open && <div className="min-w-0 max-w-full space-y-2.5">{children}</div>}
    </div>
  );
}

export function StylePanel({ currentSettings, legacyStyleBaseline, updateSettings, updateNested }: StylePanelProps) {
  const legacy = legacyStyleBaseline !== undefined;
  const hasOverrides = useMemo(() => {
    return (
      Object.keys(currentSettings.style).some(key => !legacy || !NEW_THEME_STYLE_VARIABLES.has(key) || !legacyStyleBaseline?.style[key]) ||
      Boolean(currentSettings.branding.fonts?.length && (!legacy || !legacyStyleBaseline?.branding.fonts?.length)) ||
      Object.keys(currentSettings.elementStyles).length > 0 ||
      formStringReplacementsToSerializable(currentSettings.stringReplacements) != null
    );
  }, [currentSettings.style, currentSettings.elementStyles, currentSettings.stringReplacements, currentSettings.branding.fonts, legacy, legacyStyleBaseline]);

  const handleResetAll = useCallback(() => {
    // Reset editable styles and discard unsupported local additions without erasing
    // hidden styles the store had already saved before a downgrade.
    const retained = Object.entries(legacyStyleBaseline?.style ?? {}).filter(([key]) => NEW_THEME_STYLE_VARIABLES.has(key));
    updateSettings('style', Object.fromEntries(retained));
    updateSettings('elementStyles', {});
    updateSettings('stringReplacements', {});
    updateNested('branding', 'fonts', legacyStyleBaseline?.branding.fonts ?? []);
  }, [updateSettings, updateNested, legacyStyleBaseline]);

  const handleStyleChange = useCallback((variable: string, value: string) => {
    if (!value) {
      const next = { ...currentSettings.style };
      delete next[variable];
      updateSettings('style', next);
      return;
    }
    updateNested('style', variable, value);
  }, [currentSettings.style, updateSettings, updateNested]);

  const handleElementStyleUpdate = useCallback((selector: string, properties: Record<string, string>) => {
    if (Object.keys(properties).length === 0) {
      const next = { ...currentSettings.elementStyles };
      delete next[selector];
      updateSettings('elementStyles', next);
    } else {
      updateNested('elementStyles', selector, properties);
    }
  }, [currentSettings.elementStyles, updateSettings, updateNested]);

  const handleStringReplacementsRulesChange = useCallback(
    (key: string, rules: StringReplacementRule[]) => {
      const next = { ...currentSettings.stringReplacements };
      if (rules.length === 0) delete next[key];
      else next[key] = rules;
      updateSettings('stringReplacements', next);
    },
    [currentSettings.stringReplacements, updateSettings],
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ScrollArea className="min-h-0 flex-1 min-w-0">
      <div className="min-w-0 max-w-full space-y-6 py-2">
        <section
          className="min-w-0 rounded-xl border border-border bg-muted/20 p-3.5"
          data-ov25-setup-section="brand-identity"
        >
          <SectionHeader description="Add the logo shown in the configurator header, or hide it entirely.">
            Brand identity
          </SectionHeader>
          <div className="mt-3 space-y-3">
            <div>
              <Label htmlFor="ov25-setup-logo-url" className="text-[10px] text-muted-foreground">
                Logo URL
              </Label>
              <Input
                id="ov25-setup-logo-url"
                placeholder="https://..."
                value={currentSettings.branding.logoURL}
                onChange={(event) => updateNested('branding', 'logoURL', event.target.value)}
                className="mt-0.5 h-8 text-xs"
              />
            </div>
            <div>
              <Label htmlFor="ov25-setup-mobile-logo-url" className="text-[10px] text-muted-foreground">
                Mobile logo URL
              </Label>
              <Input
                id="ov25-setup-mobile-logo-url"
                placeholder="https://..."
                value={currentSettings.branding.mobileLogoURL}
                onChange={(event) => updateNested('branding', 'mobileLogoURL', event.target.value)}
                className="mt-0.5 h-8 text-xs"
              />
            </div>
            <SwitchRow
              label="Hide logo"
              checked={currentSettings.branding.hideLogo}
              onCheckedChange={(value) => updateNested('branding', 'hideLogo', value)}
            />
          </div>
        </section>
        <SectionDivider />
        {hasOverrides && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleResetAll}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <RotateCcw className="h-3 w-3" />
              Reset all styles
            </button>
          </div>
        )}
        {STYLE_GROUPS.map((group, i) => {
          const outlineColorVariable = group.variables.find((v) => v.variable === '--ov25-highlight-color');
          const useCustomOutline =
            (currentSettings.style[OV25_VARIANT_THUMB_RING_MODE_VAR]?.trim().toLowerCase() || '') ===
            OV25_VARIANT_RING_MODE_SOLID;
          const variantControls =
            group.id === 'variants'
              ? group.variables.filter((v) => v.variable !== '--ov25-highlight-color')
              : group.variables;

          return (
            <div key={group.id}>
              <CollapsibleGroup label={group.label} description={group.description} defaultOpen={i < 2}>
                {group.id === 'variants' && outlineColorVariable && (
                  <div className="rounded-md border border-border bg-muted/40 p-3 space-y-3 mb-2.5">
                    <SectionHeader description="Padding around the selected thumb shows this frame: gradient by default, or outline color when custom is on.">
                      Variant outline
                    </SectionHeader>
                    <SwitchRow
                      label="Use custom outline color"
                      checked={useCustomOutline}
                      onCheckedChange={(on) =>
                        handleStyleChange(OV25_VARIANT_THUMB_RING_MODE_VAR, on ? OV25_VARIANT_RING_MODE_SOLID : '')
                      }
                    />
                    <StyleControl
                      variable={outlineColorVariable}
                      value={currentSettings.style[outlineColorVariable.variable]}
                      onChange={(val) => handleStyleChange(outlineColorVariable.variable, val)}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Off: multi-color gradient frame. On: solid fill for that padded frame. Does not change the default OV logo.
                    </p>
                  </div>
                )}
                {!legacy && group.id === 'typography' && (
                  <FontSourcesEditor
                    fonts={currentSettings.branding.fonts}
                    onChange={fonts => updateNested('branding', 'fonts', fonts)}
                  />
                )}
                {variantControls.filter(v => !legacy || !NEW_THEME_STYLE_VARIABLES.has(v.variable)).map((v) => (
                  <div key={v.variable} className="space-y-2.5">
                    <StyleControl
                      variable={v}
                      fontOptions={legacy ? undefined : currentSettings.branding.fonts?.map(font => ({
                        value: currentSettings.style[v.variable]?.split(',')[0].replace(/['"]/g, '').trim() === font.family
                          ? currentSettings.style[v.variable]
                          : `'${font.family}', sans-serif`,
                        label: font.family,
                      }))}
                      value={currentSettings.style[v.variable]}
                      onChange={(val) => handleStyleChange(v.variable, val)}
                    />
                  </div>
                ))}
              </CollapsibleGroup>
              {i < STYLE_GROUPS.length - 1 && <div className="mt-6"><SectionDivider /></div>}
            </div>
          );
        })}
        <SectionDivider />
        <ElementRuleBuilder elementStyles={currentSettings.elementStyles} onUpdate={handleElementStyleUpdate} />
        <SectionDivider />
        <StringReplacementsEditor
          stringReplacements={currentSettings.stringReplacements}
          onRulesChange={handleStringReplacementsRulesChange}
        />
        <SectionDivider />
        <div className="space-y-2" data-ov25-setup-section="custom-css">
          <SectionHeader description="Raw CSS that overrides everything above">Custom CSS</SectionHeader>
          <CSSEditor
            placeholder=".ov25-variant-control { ... }"
            value={currentSettings.branding.cssString}
            onChange={(val) => updateNested('branding', 'cssString', val)}
          />
        </div>
        <div className="h-4" />
      </div>
    </ScrollArea>
    </div>
  );
}
