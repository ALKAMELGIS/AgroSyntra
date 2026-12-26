// Values fixed at build time by next.config.ts (env)
declare namespace NodeJS {
  interface ProcessEnv {
    /** where the app is served, always ending in "/": "/", "/app/", "/AgroSyntra/app/" */
    readonly AGS_BASE_URL: string;
    readonly AGS_CHANNEL: string;
    readonly AGS_ROOTS_PHOTO: string;
    readonly VITE_API_URL?: string;
    readonly VITE_APP_URL?: string;
    readonly VITE_SITE_URL?: string;
    readonly VITE_BASEMAP_URL?: string;
    readonly VITE_BASEMAP_ATTRIBUTION?: string;
    readonly VITE_DEMO_URL?: string;
    readonly VITE_OPEN_METEO_URL?: string;
    readonly VITE_PUBLIC_DEMO?: string;
    readonly VITE_RELEASE?: string;
    readonly VITE_MAPBOX_ACCESS_TOKEN?: string;
    readonly MAPBOX_ACCESS_TOKEN?: string;
    readonly VITE_DEFAULT_BASEMAP?: string;
  }
}
