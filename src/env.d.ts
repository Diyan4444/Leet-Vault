/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Client ID of your GitHub OAuth app (Device Flow enabled). Required at build time. */
  readonly VITE_GITHUB_CLIENT_ID?: string;
}
