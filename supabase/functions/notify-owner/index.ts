// Supabase Edge Function: notify-owner
// Sends the owner an email when someone asks to join (quiz failed or skipped).
// It is called by the database (pg_net) with a shared secret header,
// so "Verify JWT" must be OFF for this function.
//
// Secrets to set (Dashboard → Edge Functions → Secrets):
//   RESEND_API_KEY  your Resend API key (https://resend.com → API Keys)
//   OWNER_EMAIL     where the email goes (with Resend's free test sender this
//                   must be the same email you signed up to Resend with)
//   NOTIFY_SECRET   the value of:  select notify_secret from app_private.config;
//   APP_URL         (optional) your site, e.g. https://you.github.io/our-little-home/
//   FROM_EMAIL      (optional) e.g. "Our Little Home <hello@yourdomain.com>"
//                   (default: Resend's test sender onboarding@resend.dev)

type Payload = {
  type: string;
  user_id: string;
  display_name: string;
  email: string;
  note?: string | null;
  correct?: number;
  wrong?: number;
  requested_at?: string;
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Escape everything that came from users before putting it in HTML.
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Constant-time comparison so the secret can't be guessed by timing. */
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });

  const secret = Deno.env.get('NOTIFY_SECRET') ?? '';
  const given = req.headers.get('x-notify-secret') ?? '';
  if (!secret || !safeEqual(given, secret)) return json(401, { error: 'unauthorized' });

  const apiKey = Deno.env.get('RESEND_API_KEY');
  const to = Deno.env.get('OWNER_EMAIL');
  if (!apiKey || !to) return json(500, { error: 'RESEND_API_KEY and OWNER_EMAIL must be set' });

  let p: Payload;
  try { p = await req.json(); } catch { return json(400, { error: 'bad json' }); }
  if (p?.type !== 'approval_request' || !p.user_id) return json(400, { error: 'unknown payload' });

  const appUrl = (Deno.env.get('APP_URL') ?? '').replace(/\/?$/, '/');
  const adminLink = appUrl !== '/' ? `${appUrl}#/admin` : '';
  const from = Deno.env.get('FROM_EMAIL') ?? 'Our Little Home <onboarding@resend.dev>';
  const subject = `💌 ${String(p.display_name || 'Someone').slice(0, 40)} wants to join Our Little Home`;

  const html = `
  <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:520px;margin:auto;padding:24px;background:#fff7fb;border-radius:20px;color:#3b2238">
    <h1 style="margin:0 0 6px;font-size:22px;color:#f0507f">New request 💖</h1>
    <p style="margin:0 0 16px">Someone would like to move into <b>Our Little Home</b>.</p>
    <table style="width:100%;border-collapse:collapse;background:#fff;border-radius:14px">
      <tr><td style="padding:10px 14px;color:#8f7290">Name</td><td style="padding:10px 14px"><b>${esc(p.display_name)}</b></td></tr>
      <tr><td style="padding:10px 14px;color:#8f7290">Email</td><td style="padding:10px 14px">${esc(p.email)}</td></tr>
      <tr><td style="padding:10px 14px;color:#8f7290">Quiz</td><td style="padding:10px 14px">${Number(p.correct ?? 0)} right, ${Number(p.wrong ?? 0)} wrong</td></tr>
      ${p.note ? `<tr><td style="padding:10px 14px;color:#8f7290">Note</td><td style="padding:10px 14px">${esc(p.note)}</td></tr>` : ''}
    </table>
    ${adminLink ? `<p style="margin:20px 0 0;text-align:center"><a href="${esc(adminLink)}" style="display:inline-block;padding:12px 22px;border-radius:14px;background:linear-gradient(135deg,#ff7eb3,#f0507f,#9b6bff);color:#fff;text-decoration:none;font-weight:700">Review in the app</a></p>` : '<p>Open the app → Profile → Settings → Admin to approve or decline.</p>'}
  </div>`;
  const text = `New request for Our Little Home\nName: ${p.display_name}\nEmail: ${p.email}\nQuiz: ${p.correct ?? 0} right, ${p.wrong ?? 0} wrong\n${p.note ? `Note: ${p.note}\n` : ''}${adminLink ? `Review: ${adminLink}` : 'Review it on the Admin page in the app.'}`;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('Resend error', res.status, out);
    return json(502, { error: 'email failed', detail: out });
  }
  return json(200, { ok: true, id: out?.id });
});
