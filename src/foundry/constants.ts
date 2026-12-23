export const MODULE_ID = "express-painter";
/** The layer is `canvas.expressPainter`, and its scene control has the same name. Foundry needs them to match. */
export const LAYER_NAME = "expressPainter";
export const SOCKET = `module.${MODULE_ID}`;

export const t = (key: string, data?: Record<string, string>): string =>
  data ? game.i18n.format(`EXPRESS_PAINTER.${key}`, data) : game.i18n.localize(`EXPRESS_PAINTER.${key}`);
