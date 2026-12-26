// Values fixed at build time by next.config.ts (env)
declare namespace NodeJS {
  interface ProcessEnv {
    /** where the site is served, always ending in "/" */
    readonly AGS_BASE_URL: string;
    readonly AGS_SITE_ORIGIN?: string;
    readonly VITE_API_URL?: string;
    readonly VITE_APP_URL?: string;
    readonly VITE_DEMO_URL?: string;
    readonly VITE_PUBLIC_DEMO?: string;
    readonly VITE_SOCIAL_X?: string;
    readonly VITE_SOCIAL_FACEBOOK?: string;
    readonly VITE_SOCIAL_GITHUB?: string;
    readonly VITE_SOCIAL_WHATSAPP?: string;
    readonly VITE_SOCIAL_LINKEDIN?: string;
  }
}
declare module "*.css";
