// src/config/supabase.js

import { createClient } from '@supabase/supabase-js';
import { env } from './env.js';

export const supabase = createClient(
  env.SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession:   false,
    },
  }
);

// signInWithPassword stores the signed-in user's session on the client it is called on. Doing that on the
// shared client above made every later query run as that user (RLS applied) instead of as the service role.
// Sign-in checks must use a throwaway client like this one.
export const newAuthClient = () => createClient(
  env.SUPABASE_URL,
  env.SUPABASE_ANON_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } }
);