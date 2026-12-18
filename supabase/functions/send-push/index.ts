// Supabase Edge Function: send-push
// Sends a web push notification to every device of the person a notification is for.
// Called by the database (pg_net) right after a notification row is created, with a shared
// secret header — so "Verify JWT" must be OFF for this function.
//
// Secrets to set (Dashboard → Edge Functions → Secrets):
//   VAPID_PUBLIC_KEY   from:  npx web-push generate-vapid-keys   (also goes in js/config.js)
//   VAPID_PRIVATE_KEY  from the same command — keep it secret, never put it in the site
//   VAPID_SUBJECT      mailto:you@example.com  (any contact address)
//   NOTIFY_SECRET      the value of:  select notify_secret from app_private.config;
// Provided automatically by Supabase: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Which on/off switch (Settings → Notifications) each kind belongs to. Missing = always sent.
const PREF: Record<string, string | null> = {
  message: 'messages', like: 'likes', story_reaction: 'likes', comment_like: 'comments',
  comment: 'comments', reply: 'comments', follow: 'follows', follow_request: 'follows', tag: 'tags',
  story_view: 'skip',
};

const TEXT: Record<string, (n: Row) => string> = {
  like: () => 'liked your post.',
  comment: (n) => `commented: ${n.body ?? ''}`,
  reply: (n) => `replied to your comment: ${n.body ?? ''}`,
  comment_like: () => 'liked your comment.',
  follow: () => 'started following you.',
  follow_request: () => 'wants to follow you.',
  tag: () => 'tagged you in a post.',
  story_reaction: (n) => `reacted ${n.body ?? ''} to your story.`,
  new_member: () => 'just joined. Say hi!',
  request: () => 'wants to join. Tap to review.',
  approved: () => 'Your account was approved. Welcome!',
  report: (n) => `sent a report: ${n.body ?? ''}`,
};

type Row = { id: string; user_id: string; actor_id: string | null; type: string; post_id: string | null; conversation_id: string | null; body: string | null; count: number };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  const secret = Deno.env.get('NOTIFY_SECRET') ?? '';
  if (!secret || !safeEqual(req.headers.get('x-notify-secret') ?? '', secret)) return json(401, { error: 'unauthorized' });

  const pub = Deno.env.get('VAPID_PUBLIC_KEY'), priv = Deno.env.get('VAPID_PRIVATE_KEY');
  if (!pub || !priv) return json(500, { error: 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set' });
  webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.com', pub, priv);

  let id: string;
  try { id = (await req.json())?.notification_id; } catch { return json(400, { error: 'bad json' }); }
  if (!id) return json(400, { error: 'notification_id missing' });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: n } = await db.from('notifications').select('*').eq('id', id).maybeSingle<Row>();
  if (!n) return json(200, { skipped: 'gone' });

  // Respect the person's choices.
  const pref = PREF[n.type];
  if (pref === 'skip') return json(200, { skipped: 'type' });
  const { data: settings } = await db.from('user_settings').select('push').eq('user_id', n.user_id).maybeSingle();
  if (pref && settings?.push && settings.push[pref] === false) return json(200, { skipped: 'turned off' });

  const [{ data: subs }, { data: actor }, { data: who }] = await Promise.all([
    db.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', n.user_id),
    n.actor_id ? db.from('profiles').select('display_name').eq('id', n.actor_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('profiles').select('role, status').eq('id', n.user_id).maybeSingle(),
  ]);
  if (!subs?.length) return json(200, { skipped: 'no devices' });

  const appName = who?.status === 'approved' && (who.role === 'owner' || who.role === 'partner') ? 'Our Little Home' : 'Orbi';
  const name = actor?.display_name ?? 'Someone';
  const isMsg = n.type === 'message';
  const payload = JSON.stringify({
    title: isMsg ? name : appName,
    body: isMsg ? (n.count > 1 ? `${n.body ?? 'New message'} (+${n.count - 1} more)` : (n.body ?? 'New message')) : `${name} ${(TEXT[n.type] ?? (() => n.body ?? ''))(n)}`.trim(),
    tag: n.conversation_id ?? n.id,
    url: isMsg ? `#/chat/${n.conversation_id}` : n.post_id ? `#/post/${n.post_id}`
      : (n.type === 'request' || n.type === 'report') ? '#/admin' : n.type === 'follow_request' ? `#/people/${n.user_id}/followers`
      : n.actor_id ? `#/profile/${n.actor_id}` : '#/notifications',
    brand: appName === 'Orbi' ? 'orbi' : 'olh',
  });

  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 24, urgency: isMsg ? 'high' : 'normal' });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('id', s.id);   // device unsubscribed
      else console.error('push failed', code, (e as Error).message);
    }
  }));
  return json(200, { sent });
});
