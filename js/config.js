// ---------------------------------------------------------------------------
// Our Little Home — connection settings. This is the only file you edit.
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
