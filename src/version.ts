// Vite replaces this constant from package.json in development, tests and builds.
declare const __APP_VERSION__: string;
export const APP_VERSION = __APP_VERSION__;
declare const __APP_BUILD__: import('./build-identity').BuildIdentity;
export const APP_BUILD = __APP_BUILD__;
