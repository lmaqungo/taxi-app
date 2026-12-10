/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** MapTiler key for the base map (apps/web/.env.local). */
  readonly VITE_MAPTILER_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
