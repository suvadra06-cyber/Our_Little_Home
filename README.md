# Orbi (Our Little Home)

> **Installing Update 3?** Jump to “Update 3 (December 2026)” below.

A private, Instagram-style photo feed plus a real-time messenger for you, your partner and a few close friends.
Everyone sees it as **Orbi**; you (the owner) and your partner see it as **Our Little Home**.
The front end is plain static files for **GitHub Pages**; everything on the server side runs in **Supabase**
(Postgres + Row Level Security, Auth, Realtime, Storage, one Edge Function).

---

## What's in this zip

```
index.html, sw.js                          ← the app (upload these to GitHub Pages)
manifest.webmanifest, manifest-olh.webmanifest ← app name and icons: Orbi / Our Little Home
css/  js/  assets/                         ← the app's folders
.nojekyll                                  ← tells GitHub Pages to serve files as they are
supabase/supabase.sql                      ← run once in the Supabase SQL editor
supabase/functions/notify-owner/index.ts   ← Edge Function that emails you about join requests
supabase/update-2.sql                      ← Update 2 (run after supabase.sql; see "Update 2" below)
supabase/functions/send-push/index.ts      ← Edge Function that sends push notifications (Update 2)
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
When she has joined: **Admin → Members → Make partner**. Only the owner and the partner can open the
**Us** space (the flower icon at the top of the feed). The database enforces this, not just the buttons.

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

## Update 2 (December 2026): Orbi — what changed and how to install it

Update 2 has two parts that come as **one set of files and one SQL file**: the first Update 2 list (message menu, voice notes,
camera, stickers…) and the Orbi update (new name and look, follows, reels, push and more). Install it in this order.

### Install, in this order
1. **Supabase → SQL Editor → New query →** paste all of `supabase/update-2.sql` → **Run**.
   - It only adds or replaces things (`if not exists`, `create or replace`); no rows are deleted. It is safe to run again.
   - At the end it prints a short table; every line should say **✓ OK**.
   - One time only, it makes every member who is already approved follow every other member, so nothing changes
     for the people already using the app (and new chats between them don't land in *Requests*). Running it again
     does not redo this.
2. **GitHub → your repository → Add file → Upload files.** Upload the changed and new files, keeping their folders
   (drag the `css`, `js` and `assets` folders, `index.html`, `sw.js` and both `manifest…` files from the zip). The exact list is in `UPDATE-2-FILES.txt`.
3. **Sign in with Google** (optional, about 10 minutes):
   1. <https://console.cloud.google.com> → create a project (any name) → open **Google Auth Platform**.
   2. **Branding:** app name `Orbi`, your email as support email. **Audience:** External; while it says *Testing*, only the
      Google accounts you add as test users can sign in. Press **Publish app** when you want everyone to be able to.
   3. **Data access:** add the `openid` scope (email and profile are already there).
   4. **Clients → Create client → Web application.**
      - *Authorized JavaScript origins:* `https://YOUR-USERNAME.github.io` (only the start, no folder).
      - *Authorized redirect URIs:* the **Callback URL** shown on Supabase's Google provider page. For your project it is
        `https://wzrbiochvwimmvmwiilx.supabase.co/auth/v1/callback` (copy it from the page to be sure).
      - Create, then copy the **Client ID** and **Client secret**.
   5. Supabase → **Authentication → Sign In / Providers → Google** → turn on → paste the Client ID and Client secret → Save.
   6. Supabase → **Authentication → URL Configuration**: your app address must be in **Redirect URLs** (it already is from step 2 of the first setup).
   - People who sign in with Google for the first time go through the same quiz / approval as everyone else.
     Their Google name becomes their name in the app. Until Google is switched on, the button shows a friendly
     "not switched on yet" message.
4. **Push notifications** (optional, about 10 minutes; without them the app still shows notifications while it is open):
   1. On any computer with Node.js, run `npx web-push generate-vapid-keys`. You get a **Public Key** and a **Private Key**.
   2. Supabase → **Edge Functions → Deploy a new function → Via editor**, name it exactly `send-push`, paste
      `supabase/functions/send-push/index.ts`, deploy. Open its settings and turn **Verify JWT OFF** (the database calls it with its own secret, like `notify-owner`).
   3. **Edge Functions → Secrets**, add: `VAPID_PUBLIC_KEY` (public key), `VAPID_PRIVATE_KEY` (private key),
      `VAPID_SUBJECT` (`mailto:` + your email). `NOTIFY_SECRET` is already there from `notify-owner`; both functions use it.
   4. In `js/config.js` set `VAPID_PUBLIC_KEY = '…'` to the **public** key and upload that file again.
      **The private key never goes in the site.**
   5. Everyone turns push on for their own phone or computer in **Settings → Notifications → Turn on notifications**,
      and picks what they want: messages, likes, comments, new followers, tags.
      On iPhone, push only works after **Share → Add to Home Screen** and opening the app from there (Apple's rule, iOS 16.4+).
5. Open the app and refresh once. Installed apps show **"A new version is ready → Refresh"** (version `orbi-v2.1.0`).

### The photo bug ("posts don't show in the feed or on the profile")
I couldn't reproduce it here: posting works on the same code against a copy of your database rules, on phone and desktop sizes,
and the post shows in the feed, on the profile and for a second account. So I fixed every weak spot that fits the symptom:
- **Saving is now one database call** (`create_post`): the post and its photos are saved together or not at all.
  Before, a post row could be saved and its photos refused, leaving an empty post.
- **After saving, the app reads the post back like the feed does and opens its first photo.** If any step fails, a box says which
  one (*photos didn't upload* / *couldn't be saved* / *saved but couldn't be shown*), shows the database's reason, and has **Retry**.
  Retry reuses the files that already uploaded. Nothing fails silently any more.
- **Photos that fail to load** show "Couldn't load this photo" with **Retry**, instead of an empty box.
- **Older phone browsers** without `aspect-ratio` support showed photo boxes with zero height (avatars have a fixed size, so they
  looked fine — exactly your symptom). Those boxes now get a fallback height.
- `update-2.sql` re-creates the post, photo and storage rules, and its final check lists them.
If it still happens after the update, the new error box will say exactly where it stops; send me that text.

### What's new
**Name and look**
- **Orbi** for everyone and on the login screen; **Our Little Home** (name, tab title, icon, footer) only for you and your partner,
  decided by your roles in the database. Two logos (Orbi: a small planet with a leaf on its orbit; Our Little Home: a house with a heart
  and a sprout), app icons in every size and a favicon for each.
- Calm colours: plain background, pink only on buttons and accents, a sage-green leaf colour as second accent.
  **Light and dark are designed separately**; it follows your device unless you choose in **Settings → Switch appearance**.
  Button text is readable in both (contrast 5:1 or better; the old "Add a post" button was the worst case).
- **Every emoji used as an icon is replaced** by one set of line icons (with a few leaf and flower touches).
  Emojis stay where people write or react with them.
- **Computers:** a side menu instead of the bottom bar, a wider feed with a right column (you, switch account, birthdays,
  On this day, people to follow, footer). Empty screens have an icon, a short line and a button.
- **New login screen** with **Sign in with Google**, and one-tap "Continue" for accounts saved on this device.
- Footer: "© 2026 Orbi, by Suvadra" (or "© 2026 Our Little Home, by Suvadra" for the two of you).

**Profile:** photo (with a story ring when you have a live story), name, bio you can edit right there, posts / followers / following
(tap for the lists), story **highlights**, tabs **Posts · Reels · Tagged · Saved · Archive** (Saved and Archive only on your own profile),
like and comment counts when you point at a photo on a computer, private-account lock.

**Posts:** comments with replies and comment likes (double-tap a comment too), double-tap a photo to like, **tag people** on photos,
edit caption, delete, **archive** (hide / show again), **reshare** to your profile (with credit), **send to a chat**, **save**,
**video posts and Reels** (one video; Reels page with swipe, sound on/off, like, comment, send, save), **Explore** inside Search,
**On this day** memories, **shared albums**.

**Stories:** **close friends** list (Settings → Close friends) and a green ring for close-friends stories; choose *Your story* or
*Close friends* when sharing; reply to a story (arrives in chat with the story); add stories to highlights so they stay after 24 hours.

**Messages:** chat **pop-up window on computers** (bottom right, over the feed), **blue** online dot, **Requests** folder
(Accept / Decline / Block), **Notes** above the chat list (60 characters, 24 hours), **delete a whole chat for me**,
read receipts and typing dots, voice playback **1x / 1.5x / 2x**, **polls** in group chats, **view-once photos**, **pinned messages**.

**Notifications:** **web push** for messages, likes, comments, follows and tags (switches per type), birthday banner with confetti.

**Settings**, grouped: Account privacy, Close friends, Blocked, Messages and story replies, Tags and mentions, Sharing,
Restricted accounts, Hidden words, Muted accounts, Content preferences, Accessibility, Notifications, Switch appearance;
plus **Your activity**, **Switch account** (accounts saved on this device) and **Help** (report a problem or a person).

**Admin panel:** only you and the admins you choose ever see it; for everyone else there is no menu item and no page.
Tabs: join requests, reports, members, declined, quiz. Only you can make someone an **admin** or **moderator**; nobody is told.
Admins can approve/remove members, handle reports and edit the quiz; moderators can remove posts and comments. All of it is enforced
by the database rules, not just hidden in the app.

### Choices I made (Update 2)
- **Follows:** following doesn't hide anything from anyone unless they switch on **Private account**. Then only approved
  followers see their posts, stories, highlights and lists (name and photo stay visible). The home feed still shows everyone's posts
  (minus muted people), as before, so nobody's feed suddenly goes empty.
- **Message requests:** a new chat lands in *Requests* only if the person doesn't follow the sender. Replying to a request accepts it.
  A request isn't marked "Seen" until it's accepted.
- **Roles:** admin/moderator roles live in their own table that only you and admins can read; the old owner/partner roles are unchanged.
  The "Our Little Home" name follows owner/partner, so changing your partner in Admin also changes who sees it.
- **Blocking** hides both people from each other completely (profile, posts, stories, chats) and removes follows between them.
  **Restrict** keeps their new comments visible only to them and you. **Mute** removes them from your home feed and stories row.
- **Videos:** up to 50 MB each, MP4 / WebM / MOV; they upload as they are (no re-encoding in the phone) with a poster frame.
  A Reel is one video; a normal post can mix photos and videos. Videos play muted when on screen; tap for sound.
- **View-once photos:** the file path is never sent to anyone; opening asks the database, which allows it exactly once. The photo opens in a
  full-screen viewer with long-press and right-click turned off. (Nobody can stop a screenshot — the same as on Instagram.)
- **Polls:** group chats only, 2–10 options, one or several answers. **Pins:** up to 5 per chat, anyone in the chat can pin.
- **Notes:** visible to every member except people you've blocked, for 24 hours (it's a small app, so I kept it simple).
- **Hidden words:** comments from others on your posts and message requests containing them are tucked behind "Show hidden".
- **Switch account:** each saved account keeps its own session in this browser; switching or adding an account signs out *only on this
  device*. Logging out properly removes that account's session (it stays listed, asking for the password next time).
- **Highlights:** stories you add to a highlight are kept after 24 hours; other expired stories are still deleted, as before.
- **Birthdays:** add yours in **Edit profile** (only the day and month are ever shown). On the day, everyone sees a banner and gets a little
  confetti once. (A push reminder on birthdays would need a daily scheduled job; I left that out.)
- **Accessibility:** text size, reduce motion and underline links are saved per device. Content preferences (hide like counts, hide
  reshares, autoplay videos) are saved to your account.
- Animations stay at 150–250 ms, transform and opacity only, one pop-up at a time.

### How Update 2 was tested
- **Database:** the original **95 checks**, **34 checks** for the first Update 2 part and **100 new checks** for Orbi, with `update-2.sql`
  applied twice on top of the original schema: creating posts (and that a failed one leaves nothing behind), feeds, privacy and follow requests,
  blocks / mutes / restrict, saves, archive, tags and tag permissions, reshare permissions, explore, memories, birthdays, close-friends stories,
  highlights, story replies, message requests, delete chat, view-once (paths never readable, opens once), polls, pins, notes, albums (members only),
  push trigger, reports, hidden staff roles, admin vs moderator vs member. Plus a check that the one-time follow step only runs once.
- **In Chrome at phone size (390×844, touch) and desktop size (1280×860):** the original 45-step suite, the 34/31-step Update 2 suite and a new
  **33/34-step Orbi suite**: the post bug end to end (feed, profile, second account), a forced save failure with Retry, reels playing, saves, archive,
  comment likes and replies, tagging, reshare, send to chat, private account request → accept, follower lists, Explore, albums, On this day,
  birthday banner, close-friends ring, story reply, requests, notes, polls, pins, view-once, delete chat, the desktop chat pop-up, voice speed,
  every Settings page, hidden words, reporting a problem → admin, making someone admin, switching accounts, light/dark, button contrast,
  no emoji in the app's icons. All pass, no console errors.
- **Bugs the tests caught and I fixed before delivery:** a dialog could steal focus from the next dialog while closing (typing jumped into the wrong box);
  reels could stop just short of the "start playing" point because the browser kept the list scrolled; a play request could get lost while a video was
  still loading; a stray "null" in the side menu; the pink button colour was 4.46:1 against white (now 5:1).

**Not tested here (please try):** the real Supabase servers (tested against a local stand-in that makes the same requests), Google sign-in and real
push delivery (they need your Google and Supabase settings; the push function was checked to compile and to build valid push messages),
Safari / iPhone, real cameras and microphones.

---

## Update 3 (December 2026) — install it in this order

Everything that already works stays, and no data is deleted. The database part is **one file**: `supabase/update-3.sql`.
The service-worker version is now `orbi-v3.0.1`, so open apps show an **"Update ready → Refresh"** bar.

### Step 1 — Supabase: run the SQL (2 minutes)
1. Supabase → **SQL Editor → New query** → paste all of `supabase/update-3.sql` → **Run**.
2. The last result is a check list; every line should say **✓ OK**. It is safe to run again.
3. What it does on your live data, one time: everyone still waiting for approval gets in; existing tags count as approved.

### Step 2 — GitHub: upload the files (5 minutes)
GitHub → your repository → **Add file → Upload files** → drag the `css`, `js` and `assets` folders, `index.html` and `sw.js`
from the zip (folders keep their place; files with the same name are replaced) → **Commit changes**.
The exact list (5 new, 38 changed) is in `UPDATE-3-FILES.txt`. Nothing has to be deleted.

### Step 3 — Push notifications (5 minutes)
Already done for you: the `send-push` Edge Function is deployed on your project (Verify JWT off), and the public key is in `js/config.js`.
What is left needs you, because secrets must never pass through me or the site:
1. Open the private file **`orbi-push-secrets.txt`** (sent separately — **don't upload it to GitHub**).
2. Supabase → **Edge Functions → Secrets** → add the four names and values from that file:
   `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` + your email), `NOTIFY_SECRET`. Save.
3. Delete the file from your computer.
4. Each person: **Settings → Notifications → Turn on for this device**, then pick the kinds they want.
   On iPhone/iPad (iOS 16.4+) this only works in the app added to the Home Screen (**Share → Add to Home Screen**); the page explains it.

### Step 4 — Supabase dashboard switches (2 minutes)
- **Authentication → Sign In / Providers → Email:** sign-ups are open to everyone now. If you want new people to log in without
  confirming their email first, turn **Confirm email** off (optional).
- **Authentication → Attack Protection → Leaked password protection:** turn it **on** (the database advisor flagged it).
- To stop new sign-ups at any time: **Admin → App settings → Sign-ups open** (no dashboard needed).

### Step 5 — Google sign-in (optional)
Same as in Update 2 (section 3 above). Nothing changed, except there is no quiz or approval after the first Google login any more.

### Step 6 — Extra storage on Cloudflare R2 (optional, ~15 minutes, about 10 GB free)
Without it everything keeps using Supabase Storage. With it, new **videos and voice messages** (or everything, see below)
go to R2; Supabase stores only the address (`r2/...`). Old files stay where they are.
1. Make a free account at <https://dash.cloudflare.com/sign-up> (one account is enough).
2. **R2 Object Storage** → enable it (it asks for a card for identity; the free tier is 10 GB storage and no download fees) →
   **Create bucket** → name `orbi-media` → location *Automatic* → Create. Leave it **private** (no public access).
3. **Workers & Pages → Create → Create Worker** → name `orbi-media` → Deploy → **Edit code** → replace everything with
   `cloudflare/worker.js` from the zip → **Deploy**.
4. The Worker → **Settings → Bindings → Add → R2 bucket**: variable name `BUCKET`, bucket `orbi-media` → Save.
5. The Worker → **Settings → Variables and Secrets → Add**:
   - `SUPABASE_URL` (text) = `https://wzrbiochvwimmvmwiilx.supabase.co`
   - `SUPABASE_KEY` (text) = your **publishable** key (the same one that is in `js/config.js`; never the secret key)
   - `ALLOWED_ORIGINS` (text) = `https://YOUR-USERNAME.github.io`
   - `MAX_MB` (text) = `50`
   - `SIGNING_SECRET` (**Secret**) = any long random text (for example 40 random letters and numbers). Deploy.
6. Copy the Worker address (like `https://orbi-media.YOUR-NAME.workers.dev`), open it once: it should say `{"ok":true,...}`.
7. In `js/config.js` set `R2_WORKER_URL = 'https://orbi-media.YOUR-NAME.workers.dev'` and, if you want photos there too,
   `R2_USE = 'all'` (default `'videos'`). Upload `js/config.js` again.
- How it stays safe: before saving, showing or deleting a file, the Worker asks your Supabase database **with the person's own login**
  (`r2_access_many` in update-3.sql) — the same folder rules as Supabase Storage. Files are only reachable through short-lived signed links.
- Backblaze B2 is not needed; R2 has no download fees, which matters more for photos and videos.

### What's new in Update 3
**Bugs fixed**
- Scrolling: pages (Settings, Admin, everything) scroll again by finger and by mouse wheel. Cause: `html, body {overflow-x:hidden}` +
  `overscroll-behavior` on `body` turned the body into a scroll box that never received the scroll.
- Private accounts: the owner, admins and moderators could see private posts and stories (a "staff can see everything" shortcut in
  `can_see_user`, and in the stories rule). Removed: private means private until the request is accepted, for everyone. The Follow
  button shows **Requested** until then.
- Story row: only you and people you follow. Close friends: only people you follow (also enforced in the database; unfollowing removes them).
- Block from a profile works like in chats. Story views are recorded once per person; one "viewed your story" notification per viewer.
- Us › Memories showed “NaN” and “Invalid date”: dates are now read safely whether the database sends `2026-12-18` or a full timestamp; the day counter uses whole local days.
- Admin › Reports: Remove and Suspend buttons are solid red with white text (clearly readable).
- Login page in dark mode (computer): the orbit lines and the small cards in the illustration are clearly visible.
- Story text stickers: drag, pinch to resize/rotate, and they land exactly where you put them (tested).
- Feed: small thumbnails first; full photos load only when on screen and the phone is idle; far-away posts skip layout work.

**Look and feel** — pop-up first, page after (Create, chat ✏️, long-press on a chat); pull-to-refresh on Home; "Update ready" bar with Refresh.

**Create** — Create → Photos / Videos / Reel / Story. Each has its own posting page: pick → crop (1:1, 4:5, 4:3, 16:9, Free) → details (caption, tags) → Share.

**Profile** — tabs Posts · Reels · Reshares, and Tagged only when there are tags. Tags wait for the tagged person:
**Show / Hide / Remove** ("1 tag to review" on your profile). Saved and Archive moved to Settings. Highlight cover: pick a story or upload a picture.

**Story stickers** (own designs) — clock, countdown ("I'll be there"), poll, questions, quiz, emoji slider, @mention, location, drawing pen, 8 filters.
The owner sees every answer (**See results**). Polls, quizzes and sliders show totals to people who answered.

**Messages** — the + menu has: photos, camera, location, poll (groups), chat theme, search in chat. View-once lives in the camera:
after taking a photo choose **View once / View twice / Keep in chat** (gallery photos never get this). Chat themes: long-press (or right-click)
the chat background → 8 presets or custom colours / your own photo. One theme per chat for everyone; the chat says who changed it.

**Notifications** — real web push (likes, comments, follows, messages, story replies, tags, story answers, suggestions), a main switch +
per-kind switches, iPhone hint. Follow requests are one row: **Follow requests (3)**. "Mou joined Orbi. You both know Rafi." only when
there is a real link (someone new connected to a person you follow; at most 3 a week). Role notices ("You have been made admin.").

**Accounts** — no quiz and no approval: sign up and you're in (admins can close sign-ups). Account switcher no longer logs anyone out:
switching swaps saved sessions (the old way ended the session on the server, which is why you had to log in again). "Remove an account
from this device" in Settings.

**Admin** — Overview, Reports (dismiss / hide / remove / suspend 24 h / more), Users (search, filters: new, reported, staff, verified,
private, suspended, banned), Announcements, App settings (sign-ups, largest file), Activity log, Removed. Per account: suspend, lift,
verify badge, edit / reset profile, force private, remove a follower, roles, partner, ban, remove from app, delete for good.
Report button on posts, stories, comments, messages and profiles.
Roles, all enforced in the database: **Owner** (master; nobody can act on the owner; only the owner adds/removes admins) ›
**Admin** (everything else, but not on other admins) › **Moderator** (reports, hide/remove content, suspensions up to 7 days, members only) ›
**Member**. Suspended or banned accounts see a screen with the reason and can only log out.

**Our Little Home** — uses the Orbi planet mark and exactly the Orbi lettering, with the words "Our Little Home" (the Orbi logo itself is unchanged).
Its app icons are the Orbi icons. One clean font across the app (the decorative serif and script headings are gone).
Us page: calm and minimal — soft colours, white space, thin-line icons, a small line mark of two people under one roof, both your photos,
the day counter, and **Memories**: a timeline of moments with photos, a date and a note.

**Storage** — voice messages are recorded at 16 kbps mono (about 120 KB a minute, roughly half). Optional Cloudflare R2 (step 6).

### Choices I made (Update 3)
- **Sign-up:** quiz and approval removed (your answer). Old waiting accounts were let in. The quiz tables stay (nothing deleted) but are unused.
- **Chat themes:** one theme per chat for everyone (your answer).
- **Push:** deployed `send-push` for you; the four secrets you paste yourself (the tool asks you, and secrets never pass through me or the site).
- **Admins and moderators:** admins can name moderators; only the owner names admins. Your two current admins keep their role.
- **Hidden content:** a hidden post/story/comment/message is seen only by its author (with a "Hidden by a moderator" label) and moderators.
- **Tags:** the tag stays visible on the photo while pending (like Instagram); approval only decides the Tagged tab. Hide keeps it off your profile.
- **Countdown sticker:** "I'll be there" (counted for the owner) instead of a reminder, because a reminder would need a server timer.
- **Quiz sticker:** the right answer is saved with the story so the phone can show right/wrong instantly.
- **R2:** videos and voice notes by default (they are the big files); photos too if you set `R2_USE = 'all'`.
- **Stories with interactive stickers** are always saved as a 9:16 picture so sticker positions match on every screen.

### How Update 3 was tested
- Database (local Postgres 16 with Supabase's roles, v1 + update-2 + update-3): new suite `supabase/tests/behaviour4.sql` — **82 checks** (private accounts
  for staff, story row, close friends, sign-up/closed sign-ups, owner › admin › moderator rules, suspend/ban, hide/remove, reports, announcements,
  tags, profile tabs, stickers, themes, view twice, memories, R2 rules). Update-2 and Orbi suites re-run on v3: **all pass** (expectations changed
  only where behaviour changed on purpose). update-3.sql runs twice without errors.
- Browser (Chrome, phone 390×844 touch and laptop 1280×860): new v3 suite **22/22** on both; Orbi suite **33 phone / 34 desktop**; Update-2 suite
  **34 phone / 31 desktop**; 0 console errors. Scrolling measured with real touch events and the mouse wheel.
- Not testable here: real push delivery to phones (needs your secrets), Cloudflare R2 (needs your account), iPhone Safari.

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
js/core/anim.js         short transform/opacity animations that never stack (update 2)
js/core/emoji-picker.js full emoji picker; emoji-data.js is its emoji list (update 2)
js/storage/camera.js    quick camera + permission help (update 2)
js/chat/voice.js        voice recorder + waveform player (update 2)
js/stories/story-editor.js  story stickers (update 2)
js/core/brand.js        Orbi / Our Little Home names, logos, icons, footer, appearance (update 2)
js/core/layout.js       side menu on tablets and computers (update 2)
js/core/settings-store.js  your settings row (privacy, messages, hidden words, push choices) (update 2)
js/auth/accounts.js     switch account (accounts saved on this device) (update 2)
js/feed/reels.js, memories.js   Reels page, On this day (update 2)
js/albums/albums.js     shared albums (update 2)
js/chat/dock.js         desktop chat pop-up (update 2)
js/chat/share-sheet.js  send a post to chats (update 2)
js/notifications/push.js  web push on/off for this device (update 2)
js/profile/follow-list.js, activity.js, help.js   followers/following, your activity, report dialog (update 2)
```

**Adding voice/video calls later:** create `js/calls/`, register a route in `js/app.js`, and add a call button to the chat
header with `chatHeaderActions.push(conv => button)` (exported from `js/chat/thread.js`). The database already allows
private Realtime channels named `call:<chatId>` for chat members only, ready to carry WebRTC signaling. Nothing existing needs rewriting.

**After changing any app file**, bump `VERSION` at the top of `sw.js` (for example `olh-v1.0.1`) so phones pick up the
new version; the app then shows "A new version is ready → Refresh". (The current version is `orbi-v2.1.0`.)

## Troubleshooting
- **"The Supabase library did not load"**: the phone couldn't reach cdn.jsdelivr.net; check the connection and reload.
- **Login works but the app says permission denied**: `supabase.sql` didn't finish; run it again and check for red errors.
- **Confirm / reset links open the wrong site**: fix the Site URL and Redirect URLs (step 2).
- **Photos don't show**: run the SQL again (it creates the `media` bucket and its policies) and make sure the bucket is *not* public.
- **Chat doesn't update live**: Supabase → **Database → Publications → supabase_realtime** should list
  `messages`, `message_reactions`, `conversation_members`, `notifications` and `profiles` (the SQL adds them).
- **"Google sign-in is not switched on yet"**: do step 3 of the Update 2 install (Google provider in Supabase).
- **Google says "redirect_uri_mismatch"**: the redirect URI in Google must be exactly the Callback URL from Supabase's Google page.
- **Push doesn't arrive**: check `VAPID_PUBLIC_KEY` in `js/config.js` matches the secret, `send-push` has *Verify JWT* off, and
  Edge Functions → send-push → Logs shows the calls. On iPhone, open the app from the Home Screen.
- **A post doesn't appear**: the box on the New post screen says which step failed and why; send me that text.
