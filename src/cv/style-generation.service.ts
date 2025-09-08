import { Injectable } from '@nestjs/common';

// Define a type corresponding to the IStyleVariables interface from the frontend
// This ensures backend and frontend styling contracts are aligned.
export interface IStyleVariables {
  typography: {
    fontFamily: string;
    fontSize: {
      base: string;
      heading1: string;
      heading2: string;
      heading3: string;
      small: string;
    };
    fontWeight: {
      normal: string;
      bold: string;
      semibold: string;
      light: string;
    };
    lineHeight: string;
    letterSpacing: string;
  };
  colors: {
    primary: string;
    secondary: string;
    accent: string;
    text: {
      primary: string;
      secondary: string;
      disabled: string;
    };
    background: {
      primary: string;
      secondary: string;
      paper: string;
    };
    border: string;
  };
  layout: {
    margin: {
      page: string;
      section: string;
      element: string;
    };
    padding: {
      page: string;
      section: string;
      element: string;
    };
    spacing: {
      xs: string;
      sm: string;
      md: string;
      lg: string;
      xl: string;
    };
    borderRadius: string;
    borderWidth: string;
  };
  breakpoints: {
    mobile: string;
    tablet: string;
    desktop: string;
  };
}

@Injectable()
export class StyleGenerationService {
  /**
   * Converts a JSON object adhering to IStyleVariables into a CSS string.
   * The generated CSS uses CSS custom properties (variables) for dynamic theming.
   *
   * @param styleVariables The style variables as a JSON object.
   * @returns A string containing the generated CSS.
   */
  generateCssFromVariables(styleVariables: IStyleVariables): string {
    if (!styleVariables || typeof styleVariables !== 'object') {
      console.warn(
        'Style variables are not a valid object. Returning empty CSS.',
      );
      return '';
    }

    // Helper to ensure values are strings
    const toCssValue = (value: string | number | null | undefined): string =>
      value !== null && value !== undefined ? String(value) : '';

    let css = ':root {\n';

    // Typography
    css += `  --font-family: ${toCssValue(styleVariables.typography.fontFamily)};\n`;
    css += `  --font-size-base: ${toCssValue(styleVariables.typography.fontSize.base)};\n`;
    css += `  --font-size-heading1: ${toCssValue(styleVariables.typography.fontSize.heading1)};\n`;
    css += `  --font-size-heading2: ${toCssValue(styleVariables.typography.fontSize.heading2)};\n`;
    css += `  --font-size-heading3: ${toCssValue(styleVariables.typography.fontSize.heading3)};\n`;
    css += `  --font-size-small: ${toCssValue(styleVariables.typography.fontSize.small)};\n`;
    css += `  --font-weight-normal: ${toCssValue(styleVariables.typography.fontWeight.normal)};\n`;
    css += `  --font-weight-bold: ${toCssValue(styleVariables.typography.fontWeight.bold)};\n`;
    css += `  --font-weight-semibold: ${toCssValue(styleVariables.typography.fontWeight.semibold)};\n`;
    css += `  --font-weight-light: ${toCssValue(styleVariables.typography.fontWeight.light)};\n`;
    css += `  --line-height: ${toCssValue(styleVariables.typography.lineHeight)};\n`;
    css += `  --letter-spacing: ${toCssValue(styleVariables.typography.letterSpacing)};\n`;

    // Colors
    css += `  --color-primary: ${toCssValue(styleVariables.colors.primary)};\n`;
    css += `  --color-secondary: ${toCssValue(styleVariables.colors.secondary)};\n`;
    css += `  --color-accent: ${toCssValue(styleVariables.colors.accent)};\n`;
    css += `  --color-text-primary: ${toCssValue(styleVariables.colors.text.primary)};\n`;
    css += `  --color-text-secondary: ${toCssValue(styleVariables.colors.text.secondary)};\n`;
    css += `  --color-text-disabled: ${toCssValue(styleVariables.colors.text.disabled)};\n`;
    css += `  --color-background-primary: ${toCssValue(styleVariables.colors.background.primary)};\n`;
    css += `  --color-background-secondary: ${toCssValue(styleVariables.colors.background.secondary)};\n`;
    css += `  --color-background-paper: ${toCssValue(styleVariables.colors.background.paper)};\n`;
    css += `  --color-border: ${toCssValue(styleVariables.colors.border)};\n`;

    // Layout
    css += `  --margin-page: ${toCssValue(styleVariables.layout.margin.page)};\n`;
    css += `  --margin-section: ${toCssValue(styleVariables.layout.margin.section)};\n`;
    css += `  --margin-element: ${toCssValue(styleVariables.layout.margin.element)};\n`;
    css += `  --padding-page: ${toCssValue(styleVariables.layout.padding.page)};\n`;
    css += `  --padding-section: ${toCssValue(styleVariables.layout.padding.section)};\n`;
    css += `  --padding-element: ${toCssValue(styleVariables.layout.padding.element)};\n`;
    css += `  --spacing-xs: ${toCssValue(styleVariables.layout.spacing.xs)};\n`;
    css += `  --spacing-sm: ${toCssValue(styleVariables.layout.spacing.sm)};\n`;
    css += `  --spacing-md: ${toCssValue(styleVariables.layout.spacing.md)};\n`;
    css += `  --spacing-lg: ${toCssValue(styleVariables.layout.spacing.lg)};\n`;
    css += `  --spacing-xl: ${toCssValue(styleVariables.layout.spacing.xl)};\n`;
    css += `  --border-radius: ${toCssValue(styleVariables.layout.borderRadius)};\n`;
    css += `  --border-width: ${toCssValue(styleVariables.layout.borderWidth)};\n`;

    // Breakpoints (less commonly used in print, but good to have)
    css += `  --breakpoint-mobile: ${toCssValue(styleVariables.breakpoints.mobile)};\n`;
    css += `  --breakpoint-tablet: ${toCssValue(styleVariables.breakpoints.tablet)};\n`;
    css += `  --breakpoint-desktop: ${toCssValue(styleVariables.breakpoints.desktop)};\n`;

    css += '}\n';
    return css;
  }

  public isValidStyleVariables(
    variables: unknown,
  ): variables is IStyleVariables {
    if (!variables || typeof variables !== 'object') return false;

    const variablesObj = variables as Record<string, unknown>;

    // Validate each section only if it exists. This allows for partial updates.
    if (variablesObj.colors && !this.validateColors(variablesObj.colors)) {
      return false;
    }
    if (
      variablesObj.typography &&
      !this.validateTypography(variablesObj.typography)
    ) {
      return false;
    }
    if (variablesObj.layout && !this.validateLayout(variablesObj.layout)) {
      return false;
    }
    if (
      variablesObj.breakpoints &&
      !this.validateBreakpoints(variablesObj.breakpoints)
    ) {
      return false;
    }

    return true;
  }

  private validateColors(colors: unknown): colors is IStyleVariables['colors'] {
    const colorsObj = colors as Record<string, unknown>;
    const textObj = colorsObj?.text as Record<string, unknown>;
    const backgroundObj = colorsObj?.background as Record<string, unknown>;

    return (
      colorsObj &&
      typeof colorsObj.primary === 'string' &&
      typeof colorsObj.secondary === 'string' &&
      typeof colorsObj.accent === 'string' &&
      typeof colorsObj.text === 'object' &&
      textObj &&
      typeof textObj.primary === 'string' &&
      typeof textObj.secondary === 'string' &&
      typeof textObj.disabled === 'string' &&
      typeof colorsObj.background === 'object' &&
      backgroundObj &&
      typeof backgroundObj.primary === 'string' &&
      typeof backgroundObj.secondary === 'string' &&
      typeof backgroundObj.paper === 'string' &&
      typeof colorsObj.border === 'string'
    );
  }

  private validateTypography(
    typography: unknown,
  ): typography is IStyleVariables['typography'] {
    const typographyObj = typography as Record<string, unknown>;
    const fontSizeObj = typographyObj?.fontSize as Record<string, unknown>;
    const fontWeightObj = typographyObj?.fontWeight as Record<string, unknown>;

    return (
      typographyObj &&
      typeof typographyObj.fontFamily === 'string' &&
      typeof typographyObj.fontSize === 'object' &&
      fontSizeObj &&
      typeof fontSizeObj.base === 'string' &&
      typeof fontSizeObj.heading1 === 'string' &&
      typeof fontSizeObj.heading2 === 'string' &&
      typeof fontSizeObj.heading3 === 'string' &&
      typeof fontSizeObj.small === 'string' &&
      typeof typographyObj.fontWeight === 'object' &&
      fontWeightObj &&
      typeof fontWeightObj.normal === 'string' &&
      typeof fontWeightObj.bold === 'string' &&
      typeof fontWeightObj.light === 'string' &&
      typeof typographyObj.lineHeight === 'string' &&
      typeof typographyObj.letterSpacing === 'string'
    );
  }

  private validateLayout(layout: unknown): layout is IStyleVariables['layout'] {
    const layoutObj = layout as Record<string, unknown>;
    const marginObj = layoutObj?.margin as Record<string, unknown>;
    const paddingObj = layoutObj?.padding as Record<string, unknown>;
    const spacingObj = layoutObj?.spacing as Record<string, unknown>;

    return (
      layoutObj &&
      typeof layoutObj.margin === 'object' &&
      marginObj &&
      typeof marginObj.page === 'string' &&
      typeof marginObj.section === 'string' &&
      typeof marginObj.element === 'string' &&
      typeof layoutObj.padding === 'object' &&
      paddingObj &&
      typeof paddingObj.page === 'string' &&
      typeof paddingObj.section === 'string' &&
      typeof paddingObj.element === 'string' &&
      typeof layoutObj.spacing === 'object' &&
      spacingObj &&
      typeof spacingObj.xs === 'string' &&
      typeof spacingObj.sm === 'string' &&
      typeof spacingObj.md === 'string' &&
      typeof spacingObj.lg === 'string' &&
      typeof spacingObj.xl === 'string' &&
      typeof layoutObj.borderRadius === 'string' &&
      typeof layoutObj.borderWidth === 'string'
    );
  }

  private validateBreakpoints(
    breakpoints: unknown,
  ): breakpoints is IStyleVariables['breakpoints'] {
    const breakpointsObj = breakpoints as Record<string, unknown>;

    return (
      breakpointsObj &&
      typeof breakpointsObj.mobile === 'string' &&
      typeof breakpointsObj.tablet === 'string' &&
      typeof breakpointsObj.desktop === 'string'
    );
  }
}
