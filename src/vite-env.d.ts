/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" to include the /e2e-test harness in a build. */
  readonly VITE_E2E?: string;
}
