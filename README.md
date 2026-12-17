# Our Little Home 💖

A private, Instagram-style photo feed plus a real-time messenger for you, your partner and a few close friends.
The front end is plain static files for **GitHub Pages**; everything on the server side runs in **Supabase**
(Postgres + Row Level Security, Auth, Realtime, Storage, one Edge Function).

---

## What's in this zip

```
index.html, sw.js, manifest.webmanifest   ← the app (upload these to GitHub Pages)
css/  js/  assets/                         ← the app's folders
.nojekyll                                  ← tells GitHub Pages to serve files as they are
supabase/supabase.sql                      ← run once in the Supabase SQL editor
supabase/functions/notify-owner/index.ts   ← Edge Function that emails you about join requests
supabase/config.toml                       ← only used if you deploy with the Supabase CLI
README.md                                  ← this guide
```

There is **no build step**: the files are the finished app. `js/config.js` already contains your project URL and
publishable key (`sb_publishable_…`). That key is safe in public; it works only together with the database rules.
**Never put a `secret` / `service_role` key in any front-end file.**

---

## Setup, step by step (about 20 minutes)

### 1. Run the database script
1. Open your project at <https://supabase.com/dashboard> → **SQL Editor** → **New query**.
2. Open `supabase/supabase.sql`, copy everything, paste it, press **Run**.
3. You should see "Success. No rows returned". (It is safe to run again later; it never deletes data.)

This creates every table, index, function, Row Level Security policy, the private `media` storage bucket
(WebP/JPEG only, 2 MB max per file) and the Realtime settings.

### 2. Auth settings
In **Authentication**:
1. **Sign In / Providers → Email**: keep it enabled. Set the minimum password length to **8**.
   *Confirm email* ON is recommended (people click a link before they can log in). The app handles both.
2. **URL Configuration**:
   - **Site URL**: your GitHub Pages address, for example `https://YOUR-USERNAME.github.io/our-little-home/`
     (with the trailing slash).
   - **Redirect URLs**: add the same address again. These are needed for the confirm-email and
     "Forgot password" links to come back to the app.
3. Supabase's built-in email sender only allows a small number of emails per hour, which is fine for a few friends.
   If sign-up or reset emails stop arriving, connect Resend as your SMTP server under
   **Authentication → Emails → SMTP Settings** (Resend shows the SMTP details on its website).

### 3. Upload the app to GitHub Pages
1. On GitHub, create a new repository named `our-little-home` (Public, or Private if your plan allows Pages for private repos).
2. **Add file → Upload files**. Unzip the zip on your computer and drag **everything inside it**
   (`index.html`, `sw.js`, `css`, `js`, `assets`, …) into the page, so that `index.html` is at the top level
   of the repository, not inside another folder. Commit.
3. **Settings → Pages → Build and deployment**: Source = *Deploy from a branch*, Branch = `main`, folder `/ (root)` → **Save**.
4. After a minute your app is live at `https://YOUR-USERNAME.github.io/our-little-home/`.
   All paths are relative, so it works in this sub-folder (or any other).

### 4. Make yourself the owner
1. Open the app, tap **Create account ✨** and sign up with your own email.
   (You'll land on "Waiting for a yes"; that's expected.)
2. In the Supabase **SQL Editor**, run (with your email):
   ```sql
   select public.make_owner('you@example.com');
   ```
3. Back in the app, the waiting screen lets you in by itself (or tap **Check again**).

### 5. Set the quiz questions
In the app: **Profile tab → ⚙ Settings → Admin → ❓ Quiz → Add question**.
- Add at least **2** questions (more is better; each person gets them in random order).
- Answers are stored only as secure hashes and compared ignoring capital letters and extra spaces
  ("The  Rooftop" = "the rooftop"). Because they're hashed, a saved answer can't be shown again, only replaced.
- You can also change how many right answers are needed (default 2) and how many wrong tries are allowed
  before the request goes to you (default 3).
- With **no** questions, every new sign-up goes straight to you for review.

### 6. Make your wife the partner
When she has joined: **Admin → 💕 Members → Make partner 💞**. Only the owner and the partner can open the
**Us** space (💞 at the top of the feed). The database enforces this, not just the buttons.

### 7. Approval emails (Resend + Edge Function)
When someone fails the quiz or taps "Ask the owner instead", the database calls the `notify-owner` Edge Function,
which emails you through **Resend** (free tier).

1. **Resend key**: sign up at <https://resend.com> **with the same email address you want the notifications sent to**
   (Resend's free test sender `onboarding@resend.dev` can only send to your own account email, unless you verify a domain).
   Then **API Keys → Create API Key** and copy it (starts with `re_`).
2. **The shared secret**: in the Supabase SQL Editor run
   ```sql
   select notify_secret from app_private.config;
   ```
   and copy the long value.
3. **Deploy the function (dashboard, no tools needed)**:
   Supabase → **Edge Functions → Deploy a new function → Via Editor**. Name it exactly `notify-owner`,
   replace the example code with the contents of `supabase/functions/notify-owner/index.ts`, press **Deploy**.
   Then open the function's **Details / Settings** and turn **Verify JWT** (JWT verification) **OFF** and save.
   The function checks its own secret header instead.
4. **Secrets**: **Edge Functions → Secrets → Add new secret**, add these:
   | Name | Value |
   |---|---|
   | `RESEND_API_KEY` | your `re_…` key |
   | `OWNER_EMAIL` | your email (the one you used for Resend) |
   | `NOTIFY_SECRET` | the value from step 2 |
   | `APP_URL` | `https://YOUR-USERNAME.github.io/our-little-home/` (adds a "Review in the app" button) |
   | `FROM_EMAIL` *(optional)* | e.g. `Our Little Home <hello@your-domain.com>`, once you verify a domain in Resend |
5. **pg_net**: the SQL script turns it on. If the script said it could not, enable it under
   **Database → Extensions → pg_net**.

The function address is already set in the database (`https://wzrbiochvwimmvmwiilx.supabase.co/functions/v1/notify-owner`).

*Using the Supabase CLI instead of the dashboard?*
```bash
supabase login
supabase functions deploy notify-owner --project-ref wzrbiochvwimmvmwiilx --no-verify-jwt
supabase secrets set --project-ref wzrbiochvwimmvmwiilx RESEND_API_KEY=re_xxx OWNER_EMAIL=you@example.com NOTIFY_SECRET=paste_value APP_URL=https://YOUR-USERNAME.github.io/our-little-home/
```
(run from the folder that contains `supabase/`).

### 8. Test that everything works
Use a second browser or a private window as "a friend":
1. **Sign up** a test account → the quiz appears. Answer wrong 3 times → "Waiting for a yes".
2. Within a minute you get the **email**. In your app, the feed's 🔔 shows a request; open **Admin → 💌 Requests → ✓ Approve**.
   The friend's window lets them in by itself, with confetti 🎉.
3. Sign up another test account and answer both questions right → approved automatically.
4. **Post** 2–3 photos with a caption; check the progress bar, the swipeable carousel, double-tap ❤️, comments and replies.
5. **Story**: tap *Your story* → add a photo. Open it from the other account, then check **Seen by** on yours.
6. **Chat** from the other account's profile → **Message**: watch typing dots, the message arriving instantly,
   ✓ Sent → ✓✓ Seen, a reaction (double-tap a bubble or long-press / right-click), reply, delete, a photo, and the unread badge.
7. **Group**: Chats → ✏️ → New group, add a photo and members; then remove someone and leave.
8. **Us**: as owner/partner set the date, add photos and a love note. As a friend, `#/us` must say it's locked.
9. Settings: change avatar, bio, dark mode, turn on browser notifications, install the app (Chrome menu → *Install app* / iPhone Share → *Add to Home Screen*).
10. Delete the test accounts afterwards: **Authentication → Users → … → Delete user** (this also removes their profile and posts).

If the email doesn't arrive: **Edge Functions → notify-owner → Logs**, and in SQL
`select status_code, content from net._http_response order by created desc limit 5;`
(401 = NOTIFY_SECRET doesn't match, 500 = a secret is missing, 502 = Resend refused, often the wrong OWNER_EMAIL).

---

## Choices I made on my own

**Approval & roles**
- **Wrong quiz answer**: the person can try again (shown "2 tries left") *or* tap "Ask the owner instead" at any time,
  which sends you the request right away. After 3 wrong answers it goes to you automatically. Each question
  stays the same until answered correctly, so a typo isn't punished harshly.
- If no quiz questions exist, everyone goes straight to owner review.
- **Removing a member** sets them to "declined": they lose all access instantly (even mid-session), are removed from groups,
  but one-to-one chat history stays. You can approve them again from **Admin → 🚪 Declined**, or let them retry the quiz.
- There is exactly one owner and at most one partner (enforced by the database). Making someone else partner
  turns the previous partner back into a friend.
- The owner is set once with an SQL command, so nobody can make themselves owner through the app.
- People can add a note to their request; it shows in your email and on the Admin page.

**Feed, stories, chat**
- Posts: 1–10 photos. Edit = caption only (photos can't be swapped after posting; delete and re-post instead).
  The post owner **and** the home owner can delete a post; comments can be deleted by their author, the post's author or the owner.
- Replies to comments are one level deep (like Instagram); a reply to a reply attaches to the same thread.
- Feed photos are shown between 4:5 and 1.91:1, like Instagram, so tall photos don't fill the whole screen.
- Stories last 24 hours. Expired ones are hidden by the database immediately, and their files are deleted
  the next time their author opens the app.
- "Delete for everyone" leaves a small "This message was deleted" placeholder (like WhatsApp), and the photo file is removed.
- One reaction per person per message (choosing the same emoji again removes it). Double-tap a bubble = ❤️.
- "Seen" ticks appear under your latest message: *Seen* in one-to-one chats, *Seen by N / everyone* in groups.
- Groups: up to 30 people. The creator is admin; admins rename, change the photo, add and remove people.
  If the last admin leaves, the longest-standing member becomes admin; an empty group is deleted.
- Share button: uses your phone's share sheet (or copies the link). Only logged-in members can open the link.
- Online status is shown only to approved members.

**Notifications**
- The 🔔 list holds likes, comments, replies, new members, join requests and your approval.
  Chat messages are counted on the **Chats** tab instead (one grouped entry per chat, no flood).
- Browser notifications appear while the app is open in a tab or installed (no background push server,
  since that would need a paid or extra service). Turn them on in Settings or from the 🔔 page.

**Speed & storage**
- Photos are resized in the browser to max 1600 px and saved as WebP at about 300 KB (JPEG on old browsers that can't make WebP),
  plus a 480 px thumbnail and a tiny blurred placeholder. Avatars and group photos are 512 px.
- Signed photo links are valid for 1 hour and are fetched in batches. The service worker keeps each photo
  (up to 500) so it's downloaded only once, even when its link changes.
- Realtime is kept lean: one channel for your own notifications, one for "who's online",
  and one for the chat that is open (closed when you leave it).
- No build step or framework: plain JavaScript modules, loaded screen by screen, so the first load is small.
  Supabase JS is loaded from jsDelivr at a fixed version (2.120.1), so an upstream update can't break the app.
- Sign-in links use Supabase's "implicit" flow so confirm/reset emails work even when opened on another device.

**Look**
- Light, dark, or "same as my device" (Settings). The logo font is *Dancing Script* from Google Fonts; everything
  else uses the phone's own font, for speed and Bangla support.

---

## How it was tested, and what I could not test

**Tested (automatically, before delivery):**
- **95 database checks** run against PostgreSQL 16 with `supabase.sql` loaded (twice, to prove it re-runs cleanly):
  sign-up trigger, quiz (right/wrong/limits, case and space insensitivity, hashes unreadable), owner/partner/friend rules,
  every RLS policy (pending, declined and signed-out users see nothing; friends can't open Us; no one can post as someone else,
  edit others' content, approve themselves, read other chats, or upload into another person's folder), feed paging,
  10-photo limit, stories expiry and seen-by, chat paging, reactions, soft delete, unread counts, group admin rules,
  notifications, realtime channel permissions and the email webhook call.
- **45 end-to-end steps in headless Chrome with three users at once** (owner, wife, friend), using the real supabase-js library
  against a local stand-in for Supabase's services backed by the same database and RLS: everything in the
  "Test that everything works" list above, including live typing, seen ticks, reactions, deletes, the unread badge,
  live approval and live removal, plus light/dark mode, mobile and desktop layouts. No console errors
  (apart from the browser logging the deliberate wrong-password attempt).
- Code lint (ESLint) and a check that every import and offline-cache file exists.

**Not tested — please check these on your real project (step 8 above):**
- The real Supabase servers: Auth emails (confirm / reset links), the real Realtime and Storage services,
  and the new publishable key format. These were simulated locally with the same requests the app makes.
- The real Edge Function + Resend email delivery (I tested that the database calls it with the right secret
  and data, but not Resend itself).
- iPhone/Safari and real Android phones (tested in desktop Chrome at phone size), HEIC photos from iPhones
  (the app converts them where the browser can decode them, and shows a friendly message where it can't),
  installing as an app, browser notification pop-ups, and offline mode.

---

## Code map

```
js/config.js            your Supabase URL + publishable key + photo settings (the only file to edit)
js/app.js               start-up: session → approved? → app or waiting screens; routes
js/core/                supa (client, errors), ui (elements, sheets, toasts), router, store (state/events),
                        realtime (notifications, presence, badges, browser notifications), fx (hearts, confetti)
js/storage/media.js     compression, upload with progress, signed URLs, lazy images, lightbox
js/auth/                login, sign-up, forgot/reset password; quiz and waiting screens
js/feed/                feed, post card (carousel, double-tap), post + comments, new post
js/stories/             story circles, viewer, seen-by, add story
js/chat/                chat list, chat screen (optimistic send, typing, reactions, replies, ticks)
js/groups/              new group, group info, member picker
js/notifications/       notification list
js/profile/             profile grid, settings
js/us/                  Us space (counter, album, love notes)
js/admin/               requests, members, roles, quiz
sw.js                   offline app shell + photo cache
```

**Adding voice/video calls later:** create `js/calls/`, register a route in `js/app.js`, and add a call button to the chat
header with `chatHeaderActions.push(conv => button)` (exported from `js/chat/thread.js`). The database already allows
private Realtime channels named `call:<chatId>` for chat members only, ready to carry WebRTC signaling. Nothing existing needs rewriting.

**After changing any app file**, bump `VERSION` at the top of `sw.js` (for example `olh-v1.0.1`) so phones pick up the
new version; the app then shows "A new version is ready → Refresh".

## Troubleshooting
- **"The Supabase library did not load"**: the phone couldn't reach cdn.jsdelivr.net; check the connection and reload.
- **Login works but the app says permission denied**: `supabase.sql` didn't finish; run it again and check for red errors.
- **Confirm / reset links open the wrong site**: fix the Site URL and Redirect URLs (step 2).
- **Photos don't show**: run the SQL again (it creates the `media` bucket and its policies) and make sure the bucket is *not* public.
- **Chat doesn't update live**: Supabase → **Database → Publications → supabase_realtime** should list
  `messages`, `message_reactions`, `conversation_members`, `notifications` and `profiles` (the SQL adds them).
