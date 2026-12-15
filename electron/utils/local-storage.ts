import { getMainWindow } from "../main-window";

/**
 * @description LocalStorage wrapper for the main window
 * @example
 * import { localStorage } from "./utils/local-storage";
 *
 * // Get a value (returns a Promise)
 * const value = await localStorage.get<string>("key", true);
 *
 * // Set a value
 * localStorage.set("key", value);
 */
export const localStorage = {
  get: async <T>(key: string, parse: boolean = false): Promise<T | null> => {
    const mainWindow = getMainWindow();
    if (!mainWindow) return null;
    const localStorageValue = await mainWindow.webContents.executeJavaScript(
      `localStorage.getItem("${key}");`,
      true,
    );
    if (!localStorageValue) return null;
    return parse ? (JSON.parse(localStorageValue) as T) : (localStorageValue as T);
  },
  set: (key: string, value: any) => {
    const mainWindow = getMainWindow();
    if (!mainWindow) return;
    mainWindow.webContents.executeJavaScript(
      `localStorage.setItem("${key}", ${JSON.stringify(value)});`,
      true,
    );
  },
};
