// The §11 palette for MapLibre paint properties, which are not CSS. Keep in step with
// the @theme tokens in index.css.
export const COLORS = {
  flagBlack: '#000000',
  flagWhite: '#ffffff',
  flagGreen: '#007a4d',
  flagGold: '#ffb612',
  routeBlue: '#002395',
  /** Map data colours outside the brand palette (§11 [S]): a detour leg, and a leg with no legal way. */
  legDetour: '#f28c28',
  legNoPath: '#d62828',
} as const;
