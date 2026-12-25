/// <reference types="vite/client" />

interface ImportMetaEnv {
  // App behavior, authored in .env / .env.<mode>. The app's identity is not
  // here: it is read at start-up from /__primitive/app.json.
  /** The name the app shows; `primitive init` sets it in .env. */
  readonly VITE_APP_NAME?: string;
  readonly VITE_OAUTH_REDIRECT_URI: string;
  readonly VITE_LOG_LEVEL?: string;

  // Defined at build time by vite-plugins/appVersion.ts — do not author
  // these in a .env file.
  /** The app's package.json `version`; empty when it has none. */
  readonly VITE_APP_VERSION?: string;
  /** This build's id, also written to version.json; empty in `vite` dev. */
  readonly VITE_APP_BUILD_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<
    Record<string, unknown>,
    Record<string, unknown>,
    unknown
  >;
  export default component;
}

declare module "*.png" {
  const src: string;
  export default src;
}

declare module "*.toml?raw" {
  const content: string;
  export default content;
}
