/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** https://<project-ref>.supabase.co */
  readonly VITE_SUPABASE_URL?: string;
  /** The project's publishable (anon) key. Safe to ship: row level security does the guarding. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Newer name for the same key; either works. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
