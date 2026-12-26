/// <reference types="vite/client" />

/** A hash of the converter's source, from vite.config.ts. */
declare const __CONVERTER_VERSION__: string;

/** The version of TombEngine's converter this build has, from vite.config.ts; null without it. */
declare const __TEN_CONVERTER_VERSION__: string | null;

/** When this build was made, from vite.config.ts: pages of one build share it. */
declare const __BUILD_ID__: string;

/** The app's version, from package.json, as players see it: 1.0. */
declare const __APP_VERSION__: string;
