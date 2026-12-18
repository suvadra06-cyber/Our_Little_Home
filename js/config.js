// ---------------------------------------------------------------------------
// Orbi / Our Little Home — connection settings. This is the only file you edit.
//
// The publishable key is meant to be public (it only works together with the
// Row Level Security rules in supabase.sql). NEVER put a "secret" or
// "service_role" key here.
// ---------------------------------------------------------------------------
export const SUPABASE_URL = 'https://wzrbiochvwimmvmwiilx.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_UtShfyTHaMekctFDfMxq_A_O3bXoAjf';

// Storage bucket created by supabase.sql
export const MEDIA_BUCKET = 'media';

// Photo settings (photos are compressed in the browser before upload)
export const PHOTO = {
  maxSide: 1600,          // long side of the full photo, in pixels
  targetBytes: 300_000,   // aim for about 300 KB
  thumbSide: 480,         // grids, chat bubbles and story circles
  maxPostPhotos: 10,
  maxInputBytes: 40_000_000,
};

// Web push (notifications when the app is closed). Paste the PUBLIC key from
//   npx web-push generate-vapid-keys
// The PRIVATE key goes only into the Edge Function secrets, never here. Leave empty to switch push off.
export const VAPID_PUBLIC_KEY = '';
