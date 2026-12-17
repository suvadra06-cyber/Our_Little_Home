-- =====================================================================
--  Our Little Home — complete Supabase setup
--
--  How to use: Supabase dashboard → SQL Editor → New query →
--  paste this whole file → Run. It is safe to run again later
--  (it only creates what is missing and replaces functions/policies).
--
--  Sections
--    0. Extensions and private config
--    1. Tables and indexes
--    2. Helper functions (approved? owner? partner? chat member?)
--    3. Row Level Security policies
--    4. Sign-up, quiz approval and admin functions
--    5. Feed, stories, chat and group functions
--    6. Notification triggers (+ email to the owner)
--    7. Storage bucket and policies
--    8. Realtime
--    9. Grants
-- =====================================================================


-- ---------------------------------------------------------------------
-- 0. Extensions and private config
-- ---------------------------------------------------------------------
create extension if not exists pgcrypto with schema extensions;

-- pg_net lets the database call the "notify-owner" Edge Function.
do $$
begin
  create extension if not exists pg_net with schema extensions;
exception when others then
  raise notice 'pg_net could not be enabled (%). Owner emails are skipped until it is.', sqlerrm;
end $$;

-- A schema the API never exposes. Holds the email webhook settings.
create schema if not exists app_private;
revoke all on schema app_private from public;
do $$ begin
  execute 'revoke all on schema app_private from anon, authenticated';
exception when undefined_object then null; end $$;

create table if not exists app_private.config (
  id            boolean primary key default true check (id),
  notify_url    text default 'https://wzrbiochvwimmvmwiilx.supabase.co/functions/v1/notify-owner',
  notify_secret text not null default encode(extensions.gen_random_bytes(24), 'hex')
);
insert into app_private.config (id) values (true) on conflict (id) do nothing;


-- ---------------------------------------------------------------------
-- 1. Tables and indexes
-- ---------------------------------------------------------------------
do $$ begin
  create type public.member_status as enum ('pending', 'review', 'approved', 'rejected');
exception when duplicate_object then null; end $$;
--  pending  = signed up, answering the quiz
--  review   = waiting for the owner to decide
--  approved = member
--  rejected = declined or removed

create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'New friend'
               check (char_length(trim(display_name)) between 1 and 40),
  bio          text not null default '' check (char_length(bio) <= 160),
  avatar_path  text check (char_length(avatar_path) <= 300),
  status       public.member_status not null default 'pending',
  role         text not null default 'friend' check (role in ('owner', 'partner', 'friend')),
  created_at   timestamptz not null default now(),
  approved_at  timestamptz,
  welcomed_at  timestamptz          -- set after the welcome confetti was shown
);
-- At most one owner and one partner.
create unique index if not exists profiles_one_owner   on public.profiles ((true)) where role = 'owner';
create unique index if not exists profiles_one_partner on public.profiles ((true)) where role = 'partner';
create index if not exists profiles_status_idx on public.profiles (status);
create index if not exists profiles_name_idx   on public.profiles (lower(display_name) text_pattern_ops);

-- Quiz progress for each person who signs up.
create table if not exists public.approval_requests (
  user_id             uuid primary key references public.profiles (id) on delete cascade,
  correct_count       int  not null default 0,
  wrong_count         int  not null default 0,
  answered_ids        uuid[] not null default '{}',
  current_question_id uuid,
  note                text check (char_length(note) <= 300),   -- message to the owner
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  decided_at          timestamptz
);

-- Quiz questions. Answers are kept only as bcrypt hashes.
create table if not exists public.quiz_questions (
  id          uuid primary key default gen_random_uuid(),
  question    text not null check (char_length(question) between 3 and 200),
  answer_hash text not null,
  hint        text check (char_length(hint) <= 120),
  active      boolean not null default true,
  position    int not null default 0,
  created_at  timestamptz not null default now()
);

create table if not exists public.app_settings (
  id                 boolean primary key default true check (id),
  questions_required int not null default 2 check (questions_required between 1 and 5),
  max_wrong          int not null default 3 check (max_wrong between 1 and 10),
  updated_at         timestamptz not null default now()
);
insert into public.app_settings (id) values (true) on conflict (id) do nothing;

-- ---- Feed -------------------------------------------------------------
create table if not exists public.posts (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  caption    text not null default '' check (char_length(caption) <= 2200),
  created_at timestamptz not null default now(),
  edited_at  timestamptz
);
create index if not exists posts_created_idx on public.posts (created_at desc, id desc);
create index if not exists posts_author_idx  on public.posts (author_id, created_at desc);

create table if not exists public.post_images (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts (id) on delete cascade,
  path       text not null check (char_length(path) <= 300),
  thumb_path text check (char_length(thumb_path) <= 300),
  blur       text check (char_length(blur) <= 3000),   -- tiny data-URL placeholder
  width      int check (width between 1 and 10000),
  height     int check (height between 1 and 10000),
  position   int not null default 0 check (position between 0 and 9),
  created_at timestamptz not null default now()
);
create index if not exists post_images_post_idx on public.post_images (post_id, position);

create table if not exists public.likes (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists likes_user_idx on public.likes (user_id);

create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts (id) on delete cascade,
  parent_id  uuid references public.comments (id) on delete cascade,   -- reply to
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body       text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  edited_at  timestamptz
);
create index if not exists comments_post_idx   on public.comments (post_id, created_at);
create index if not exists comments_parent_idx on public.comments (parent_id);

-- ---- Stories (24 hours) ----------------------------------------------
create table if not exists public.stories (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  path       text not null check (char_length(path) <= 300),
  thumb_path text check (char_length(thumb_path) <= 300),
  blur       text check (char_length(blur) <= 3000),
  caption    text not null default '' check (char_length(caption) <= 200),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);
create index if not exists stories_live_idx   on public.stories (expires_at desc);
create index if not exists stories_author_idx on public.stories (author_id, created_at);

create table if not exists public.story_views (
  story_id  uuid not null references public.stories (id) on delete cascade,
  viewer_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (story_id, viewer_id)
);
create index if not exists story_views_viewer_idx on public.story_views (viewer_id);

-- ---- Chat -------------------------------------------------------------
create table if not exists public.conversations (
  id              uuid primary key default gen_random_uuid(),
  is_group        boolean not null default false,
  name            text check (char_length(name) <= 50),
  avatar_path     text check (char_length(avatar_path) <= 300),
  dm_key          text unique,            -- "smallerUuid:biggerUuid" for one-to-one chats
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz
);
create index if not exists conversations_last_idx on public.conversations (last_message_at desc);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null default 'member' check (role in ('admin', 'member')),
  last_read_at    timestamptz not null default now(),
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists conv_members_user_idx on public.conversation_members (user_id);

create table if not exists public.messages (
  id              uuid primary key default gen_random_uuid(),   -- the app sends its own id
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body            text not null default '' check (char_length(body) <= 4000),
  image_path      text check (char_length(image_path) <= 300),
  image_thumb     text check (char_length(image_thumb) <= 300),
  image_blur      text check (char_length(image_blur) <= 3000),
  image_w         int,
  image_h         int,
  reply_to        uuid references public.messages (id) on delete set null,
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  check (deleted_at is not null or char_length(trim(body)) > 0 or image_path is not null)
);
create index if not exists messages_conv_idx  on public.messages (conversation_id, created_at desc);
create index if not exists messages_reply_idx on public.messages (reply_to);

create table if not exists public.message_reactions (
  message_id      uuid not null references public.messages (id) on delete cascade,
  user_id         uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  emoji           text check (char_length(emoji) between 1 and 16),  -- null = removed
  updated_at      timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists reactions_conv_idx on public.message_reactions (conversation_id);

-- ---- Notifications ----------------------------------------------------
create table if not exists public.notifications (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  actor_id        uuid references public.profiles (id) on delete set null,
  type            text not null check (type in
                    ('like', 'comment', 'reply', 'message', 'new_member', 'approved', 'request')),
  post_id         uuid references public.posts (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete cascade,
  body            text,
  count           int not null default 1,
  read_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists notifications_user_idx   on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null;

-- ---- "Us" couple space -------------------------------------------------
create table if not exists public.us_space (
  id             boolean primary key default true check (id),
  title          text not null default 'Us' check (char_length(title) between 1 and 40),
  together_since date,
  updated_at     timestamptz not null default now()
);
insert into public.us_space (id) values (true) on conflict (id) do nothing;

create table if not exists public.us_photos (
  id          uuid primary key default gen_random_uuid(),
  path        text not null check (char_length(path) <= 300),
  thumb_path  text check (char_length(thumb_path) <= 300),
  blur        text check (char_length(blur) <= 3000),
  caption     text not null default '' check (char_length(caption) <= 300),
  width       int,
  height      int,
  uploaded_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists us_photos_created_idx on public.us_photos (created_at desc);

create table if not exists public.love_notes (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body       text not null check (char_length(trim(body)) between 1 and 500),
  color      text not null default 'pink' check (color in ('pink', 'rose', 'lilac', 'peach', 'mint')),
  created_at timestamptz not null default now()
);
create index if not exists love_notes_created_idx on public.love_notes (created_at desc);


-- ---------------------------------------------------------------------
-- 2. Helper functions
--    SECURITY DEFINER so policies can use them without looping.
-- ---------------------------------------------------------------------
create or replace function public.is_approved()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'approved');
$$;

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles
                  where id = auth.uid() and status = 'approved' and role = 'owner');
$$;

-- Owner or partner: the only people allowed in the "Us" space.
create or replace function public.is_us_member()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles
                  where id = auth.uid() and status = 'approved' and role in ('owner', 'partner'));
$$;

create or replace function public.is_conv_member(p_conv uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_approved() and exists (
    select 1 from public.conversation_members
     where conversation_id = p_conv and user_id = auth.uid());
$$;

create or replace function public.is_conv_admin(p_conv uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_approved() and exists (
    select 1 from public.conversation_members
     where conversation_id = p_conv and user_id = auth.uid() and role = 'admin');
$$;

-- Text to uuid, or null (so a bad file name or topic can never raise an error).
create or replace function public.try_uuid(p text)
returns uuid language sql immutable set search_path = '' as $$
  select case when p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then p::uuid end;
$$;

-- Quiz answers are compared ignoring capitals and extra spaces.
create or replace function public.normalize_answer(p text)
returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g'));
$$;

-- A storage path must sit in the caller's own folder, e.g. 'posts/<my id>/x.webp'.
create or replace function public.own_path(p_path text, p_folder text)
returns boolean language sql stable set search_path = '' as $$
  select p_path is null or p_path like p_folder || '/' || auth.uid()::text || '/%';
$$;


-- ---------------------------------------------------------------------
-- 3. Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles             enable row level security;
alter table public.approval_requests    enable row level security;
alter table public.quiz_questions       enable row level security;
alter table public.app_settings         enable row level security;
alter table public.posts                enable row level security;
alter table public.post_images          enable row level security;
alter table public.likes                enable row level security;
alter table public.comments             enable row level security;
alter table public.stories              enable row level security;
alter table public.story_views          enable row level security;
alter table public.conversations        enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages             enable row level security;
alter table public.message_reactions    enable row level security;
alter table public.notifications        enable row level security;
alter table public.us_space             enable row level security;
alter table public.us_photos            enable row level security;
alter table public.love_notes           enable row level security;
alter table app_private.config          enable row level security;

-- profiles: yourself; approved members see approved members; owner sees all.
drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = auth.uid()
         or (status = 'approved' and public.is_approved())
         or public.is_owner());
drop policy if exists "profiles update self" on public.profiles;
create policy "profiles update self" on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid() and public.own_path(avatar_path, 'avatars'));
-- (column grants in section 9 limit this to display_name, bio, avatar_path)

drop policy if exists "requests read" on public.approval_requests;
create policy "requests read" on public.approval_requests for select to authenticated
  using (user_id = auth.uid() or public.is_owner());

-- quiz_questions: no policies = no direct access. Only functions read it.

drop policy if exists "settings owner read" on public.app_settings;
create policy "settings owner read" on public.app_settings for select to authenticated
  using (public.is_owner());
drop policy if exists "settings owner update" on public.app_settings;
create policy "settings owner update" on public.app_settings for update to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- posts
drop policy if exists "posts read" on public.posts;
create policy "posts read" on public.posts for select to authenticated using (public.is_approved());
drop policy if exists "posts insert" on public.posts;
create policy "posts insert" on public.posts for insert to authenticated
  with check (public.is_approved() and author_id = auth.uid());
drop policy if exists "posts update" on public.posts;
create policy "posts update" on public.posts for update to authenticated
  using (author_id = auth.uid() and public.is_approved()) with check (author_id = auth.uid());
drop policy if exists "posts delete" on public.posts;
create policy "posts delete" on public.posts for delete to authenticated
  using ((author_id = auth.uid() and public.is_approved()) or public.is_owner());

-- post_images
drop policy if exists "post images read" on public.post_images;
create policy "post images read" on public.post_images for select to authenticated
  using (public.is_approved());
drop policy if exists "post images insert" on public.post_images;
create policy "post images insert" on public.post_images for insert to authenticated
  with check (public.is_approved()
              and public.own_path(path, 'posts') and public.own_path(thumb_path, 'posts')
              and exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));
drop policy if exists "post images delete" on public.post_images;
create policy "post images delete" on public.post_images for delete to authenticated
  using (public.is_owner()
         or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

-- likes
drop policy if exists "likes read" on public.likes;
create policy "likes read" on public.likes for select to authenticated using (public.is_approved());
drop policy if exists "likes insert" on public.likes;
create policy "likes insert" on public.likes for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid());
drop policy if exists "likes delete" on public.likes;
create policy "likes delete" on public.likes for delete to authenticated using (user_id = auth.uid());

-- comments
drop policy if exists "comments read" on public.comments;
create policy "comments read" on public.comments for select to authenticated using (public.is_approved());
drop policy if exists "comments insert" on public.comments;
create policy "comments insert" on public.comments for insert to authenticated
  with check (public.is_approved() and author_id = auth.uid());
drop policy if exists "comments update" on public.comments;
create policy "comments update" on public.comments for update to authenticated
  using (author_id = auth.uid() and public.is_approved()) with check (author_id = auth.uid());
drop policy if exists "comments delete" on public.comments;
create policy "comments delete" on public.comments for delete to authenticated
  using (author_id = auth.uid() or public.is_owner()
         or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

-- stories: live ones for members; your own (even expired) for clean-up.
drop policy if exists "stories read" on public.stories;
create policy "stories read" on public.stories for select to authenticated
  using (public.is_approved() and (expires_at > now() or author_id = auth.uid()));
drop policy if exists "stories insert" on public.stories;
create policy "stories insert" on public.stories for insert to authenticated
  with check (public.is_approved() and author_id = auth.uid()
              and public.own_path(path, 'stories') and public.own_path(thumb_path, 'stories')
              and expires_at <= now() + interval '24 hours 1 minute');
drop policy if exists "stories delete" on public.stories;
create policy "stories delete" on public.stories for delete to authenticated
  using (author_id = auth.uid() or public.is_owner());

-- story_views: you record your own views; story authors see who viewed.
drop policy if exists "story views read" on public.story_views;
create policy "story views read" on public.story_views for select to authenticated
  using (viewer_id = auth.uid()
         or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid()));
drop policy if exists "story views insert" on public.story_views;
create policy "story views insert" on public.story_views for insert to authenticated
  with check (viewer_id = auth.uid() and public.is_approved()
              and exists (select 1 from public.stories s where s.id = story_id and s.expires_at > now()));

-- conversations and members: members only. Changes go through functions.
drop policy if exists "conversations read" on public.conversations;
create policy "conversations read" on public.conversations for select to authenticated
  using (public.is_conv_member(id));
drop policy if exists "conv members read" on public.conversation_members;
create policy "conv members read" on public.conversation_members for select to authenticated
  using (public.is_conv_member(conversation_id));

-- messages
drop policy if exists "messages read" on public.messages;
create policy "messages read" on public.messages for select to authenticated
  using (public.is_conv_member(conversation_id));
drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid() and deleted_at is null
    and public.is_conv_member(conversation_id)
    and (image_path  is null or image_path  like 'chat/' || conversation_id::text || '/' || auth.uid()::text || '/%')
    and (image_thumb is null or image_thumb like 'chat/' || conversation_id::text || '/' || auth.uid()::text || '/%'));
-- (reply_to is checked by the messages_before_insert trigger)
-- (deleting is a soft delete through delete_message())

-- reactions
drop policy if exists "reactions read" on public.message_reactions;
create policy "reactions read" on public.message_reactions for select to authenticated
  using (public.is_conv_member(conversation_id));

-- notifications: your own only
drop policy if exists "notifications read" on public.notifications;
create policy "notifications read" on public.notifications for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "notifications update" on public.notifications;
create policy "notifications update" on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "notifications delete" on public.notifications;
create policy "notifications delete" on public.notifications for delete to authenticated
  using (user_id = auth.uid());

-- Us space: owner and partner only, enforced here in the database.
drop policy if exists "us read" on public.us_space;
create policy "us read" on public.us_space for select to authenticated using (public.is_us_member());
drop policy if exists "us update" on public.us_space;
create policy "us update" on public.us_space for update to authenticated
  using (public.is_us_member()) with check (public.is_us_member());

drop policy if exists "us photos read" on public.us_photos;
create policy "us photos read" on public.us_photos for select to authenticated using (public.is_us_member());
drop policy if exists "us photos insert" on public.us_photos;
create policy "us photos insert" on public.us_photos for insert to authenticated
  with check (public.is_us_member() and uploaded_by = auth.uid()
              and public.own_path(path, 'us') and public.own_path(thumb_path, 'us'));
drop policy if exists "us photos update" on public.us_photos;
create policy "us photos update" on public.us_photos for update to authenticated
  using (public.is_us_member()) with check (public.is_us_member());
drop policy if exists "us photos delete" on public.us_photos;
create policy "us photos delete" on public.us_photos for delete to authenticated using (public.is_us_member());

drop policy if exists "love notes read" on public.love_notes;
create policy "love notes read" on public.love_notes for select to authenticated using (public.is_us_member());
drop policy if exists "love notes insert" on public.love_notes;
create policy "love notes insert" on public.love_notes for insert to authenticated
  with check (public.is_us_member() and author_id = auth.uid());
drop policy if exists "love notes delete" on public.love_notes;
create policy "love notes delete" on public.love_notes for delete to authenticated
  using (public.is_us_member() and author_id = auth.uid());


-- ---------------------------------------------------------------------
-- 4. Sign-up, quiz approval and admin functions
-- ---------------------------------------------------------------------

-- Every new auth user gets a pending profile and a quiz record.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_name text := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
                               nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
                               'New friend'), 40);
begin
  insert into public.profiles (id, display_name) values (new.id, v_name) on conflict (id) do nothing;
  insert into public.approval_requests (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Picks a question this person has not answered yet.
create or replace function public.quiz_pick_question(p_user uuid)
returns uuid language sql volatile security definer set search_path = '' as $$
  select q.id from public.quiz_questions q
   where q.active
     and not exists (select 1 from public.approval_requests r
                      where r.user_id = p_user and q.id = any (r.answered_ids))
   order by random() limit 1;
$$;

-- What a signed-up person should see now.
-- {status, question_id, question, hint, step, total, tries_left}
create or replace function public.quiz_state()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_status public.member_status;
  v_req    public.approval_requests;
  v_set    public.app_settings;
  v_total  int;
  v_q      public.quiz_questions;
  v_pick   uuid;
begin
  if v_uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;

  select status into v_status from public.profiles where id = v_uid;
  if v_status is null then raise exception 'Profile not found'; end if;
  if v_status <> 'pending' then return jsonb_build_object('status', v_status); end if;

  select * into v_set from public.app_settings where id;
  select count(*) into v_total from public.quiz_questions where active;
  v_total := least(v_set.questions_required, v_total);

  -- No questions set up: go straight to the owner.
  if v_total = 0 then
    update public.profiles set status = 'review' where id = v_uid;
    return jsonb_build_object('status', 'review', 'reason', 'no_questions');
  end if;

  select * into v_req from public.approval_requests where user_id = v_uid for update;
  if not found then
    insert into public.approval_requests (user_id) values (v_uid) returning * into v_req;
  end if;

  select * into v_q from public.quiz_questions where id = v_req.current_question_id and active;
  if not found then
    v_pick := public.quiz_pick_question(v_uid);   -- pick once (random), then load it
    select * into v_q from public.quiz_questions where id = v_pick;
    if v_pick is null or not found then
      update public.profiles set status = 'review' where id = v_uid;
      return jsonb_build_object('status', 'review', 'reason', 'no_questions');
    end if;
    update public.approval_requests set current_question_id = v_q.id, updated_at = now()
     where user_id = v_uid;
  end if;

  return jsonb_build_object(
    'status', 'pending', 'question_id', v_q.id, 'question', v_q.question, 'hint', v_q.hint,
    'step', v_req.correct_count + 1, 'total', v_total,
    'tries_left', greatest(v_set.max_wrong - v_req.wrong_count, 0));
end $$;

-- Checks one answer in the database.
-- result: 'correct' | 'wrong' | 'approved' | 'review'
create or replace function public.quiz_answer(p_answer text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_state jsonb;
  v_req   public.approval_requests;
  v_set   public.app_settings;
  v_hash  text;
  v_total int;
begin
  if v_uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  if char_length(coalesce(p_answer, '')) > 200 then raise exception 'That answer is too long'; end if;
  if public.normalize_answer(p_answer) = '' then raise exception 'Please type an answer'; end if;

  v_state := public.quiz_state();
  if v_state ->> 'status' <> 'pending' then
    return v_state || jsonb_build_object('result', v_state ->> 'status');
  end if;

  select * into v_req from public.approval_requests where user_id = v_uid for update;
  select * into v_set from public.app_settings where id;
  v_total := (v_state ->> 'total')::int;
  select answer_hash into v_hash from public.quiz_questions where id = v_req.current_question_id;

  if v_hash is not null and extensions.crypt(public.normalize_answer(p_answer), v_hash) = v_hash then
    update public.approval_requests
       set correct_count = correct_count + 1,
           answered_ids  = array_append(answered_ids, current_question_id),
           current_question_id = null, updated_at = now()
     where user_id = v_uid returning * into v_req;

    if v_req.correct_count >= v_total then
      update public.approval_requests set decided_at = now() where user_id = v_uid;
      update public.profiles set status = 'approved', approved_at = now() where id = v_uid;
      return jsonb_build_object('result', 'approved', 'status', 'approved');
    end if;
    return public.quiz_state() || jsonb_build_object('result', 'correct');
  end if;

  update public.approval_requests set wrong_count = wrong_count + 1, updated_at = now()
   where user_id = v_uid returning * into v_req;

  if v_req.wrong_count >= v_set.max_wrong then
    update public.profiles set status = 'review' where id = v_uid;
    return jsonb_build_object('result', 'review', 'status', 'review');
  end if;
  return public.quiz_state() || jsonb_build_object('result', 'wrong');
end $$;

-- Skip (or leave) the quiz and ask the owner, with an optional note.
create or replace function public.request_owner_review(p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  update public.approval_requests set note = left(nullif(trim(p_note), ''), 300), updated_at = now()
   where user_id = v_uid;
  update public.profiles set status = 'review' where id = v_uid and status = 'pending';
  return jsonb_build_object('status', (select status from public.profiles where id = v_uid));
end $$;

-- Called once after the welcome confetti.
create or replace function public.mark_welcomed()
returns void language sql volatile security definer set search_path = '' as $$
  update public.profiles set welcomed_at = now() where id = auth.uid() and status = 'approved';
$$;

-- Everything the app needs about the signed-in user in one call.
create or replace function public.me()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path,
    'status', p.status, 'role', p.role, 'created_at', p.created_at,
    'welcomed_at', p.welcomed_at, 'note', r.note)
  from public.profiles p left join public.approval_requests r on r.user_id = p.id
  where p.id = auth.uid();
$$;

-- ---- Owner / admin -----------------------------------------------------
create or replace function public.assert_owner()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Only the owner can do this' using errcode = '42501'; end if;
end $$;

create or replace function public.admin_list_members()
returns table (id uuid, display_name text, avatar_path text, bio text, email text,
               status public.member_status, role text, created_at timestamptz, approved_at timestamptz,
               correct_count int, wrong_count int, note text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_owner();
  return query
    select p.id, p.display_name, p.avatar_path, p.bio, u.email::text, p.status, p.role,
           p.created_at, p.approved_at, coalesce(r.correct_count, 0), coalesce(r.wrong_count, 0), r.note
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.approval_requests r on r.user_id = p.id
     order by (p.status = 'review') desc, (p.status = 'pending') desc, p.created_at desc;
end $$;

-- approve / reject / remove (removing = 'rejected').
create or replace function public.admin_set_status(p_user uuid, p_status public.member_status)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.assert_owner();
  if p_user = auth.uid() then raise exception 'You cannot change your own status'; end if;

  update public.profiles
     set status      = p_status,
         approved_at = case when p_status = 'approved' then coalesce(approved_at, now()) else approved_at end,
         role        = case when p_status = 'approved' then role else 'friend' end
   where id = p_user and role <> 'owner';
  if not found then raise exception 'Member not found'; end if;

  update public.approval_requests set decided_at = now(), updated_at = now() where user_id = p_user;

  -- A removed member leaves all groups (one-to-one chat history stays).
  if p_status = 'rejected' then
    delete from public.conversation_members m using public.conversations c
     where c.id = m.conversation_id and c.is_group and m.user_id = p_user;
  end if;
end $$;

-- 'partner' or 'friend'. Promoting a new partner makes the old one a friend.
create or replace function public.admin_set_role(p_user uuid, p_role text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.assert_owner();
  if p_role not in ('partner', 'friend') then raise exception 'Role must be partner or friend'; end if;
  if not exists (select 1 from public.profiles where id = p_user and status = 'approved' and role <> 'owner') then
    raise exception 'Only approved members (not the owner) can change role';
  end if;
  if p_role = 'partner' then
    update public.profiles set role = 'friend' where role = 'partner' and id <> p_user;
  end if;
  update public.profiles set role = p_role where id = p_user;
end $$;

-- Gives a declined person a fresh quiz.
create or replace function public.admin_reset_quiz(p_user uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.assert_owner();
  update public.approval_requests
     set correct_count = 0, wrong_count = 0, answered_ids = '{}', current_question_id = null,
         decided_at = null, updated_at = now()
   where user_id = p_user;
  update public.profiles set status = 'pending' where id = p_user and status <> 'approved' and role <> 'owner';
end $$;

create or replace function public.admin_list_questions()
returns table (id uuid, question text, hint text, active boolean, qposition int, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_owner();
  return query select q.id, q.question, q.hint, q.active, q.position, q.created_at
                 from public.quiz_questions q order by q.position, q.created_at;
end $$;

-- Create (p_id null) or update. An empty p_answer keeps the old answer.
create or replace function public.admin_save_question(
  p_id uuid, p_question text, p_answer text, p_hint text default null,
  p_active boolean default true, p_position int default 0)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.assert_owner();
  if char_length(trim(coalesce(p_question, ''))) not between 3 and 200 then
    raise exception 'The question must be 3 to 200 characters';
  end if;
  if char_length(coalesce(p_answer, '')) > 200 then raise exception 'The answer is too long'; end if;

  if p_id is null then
    if public.normalize_answer(p_answer) = '' then raise exception 'An answer is required'; end if;
    insert into public.quiz_questions (question, answer_hash, hint, active, position)
    values (trim(p_question),
            extensions.crypt(public.normalize_answer(p_answer), extensions.gen_salt('bf', 8)),
            left(nullif(trim(p_hint), ''), 120), coalesce(p_active, true), coalesce(p_position, 0))
    returning id into v_id;
  else
    update public.quiz_questions
       set question    = trim(p_question),
           answer_hash = case when public.normalize_answer(p_answer) = '' then answer_hash
                              else extensions.crypt(public.normalize_answer(p_answer), extensions.gen_salt('bf', 8)) end,
           hint        = left(nullif(trim(p_hint), ''), 120),
           active      = coalesce(p_active, active),
           position    = coalesce(p_position, position)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Question not found'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.admin_delete_question(p_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.assert_owner();
  update public.approval_requests set current_question_id = null where current_question_id = p_id;
  delete from public.quiz_questions where id = p_id;
end $$;

-- Run ONCE in the SQL editor, after signing up in the app (not callable from the app):
--   select public.make_owner('you@example.com');
create or replace function public.make_owner(p_email text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then
    return 'No account with that email yet. Sign up in the app first, then run this again.';
  end if;
  if exists (select 1 from public.profiles where role = 'owner' and id <> v_id) then
    return 'Someone else is already the owner. Change them to friend first: '
        || 'update public.profiles set role = ''friend'' where role = ''owner'';';
  end if;
  insert into public.profiles (id) values (v_id) on conflict (id) do nothing;
  insert into public.approval_requests (user_id) values (v_id) on conflict (user_id) do nothing;
  update public.profiles
     set role = 'owner', status = 'approved', approved_at = coalesce(approved_at, now()),
         welcomed_at = coalesce(welcomed_at, now())
   where id = v_id;
  return 'Done! ' || p_email || ' is now the owner.';
end $$;


-- ---------------------------------------------------------------------
-- 5. Feed, stories, chat and group functions
--    Read functions are SECURITY INVOKER, so every RLS rule still applies.
-- ---------------------------------------------------------------------

-- One feed page, newest first. Pass the last post's created_at+id to get the next page.
create or replace function public.feed(
  p_limit int default 8, p_before timestamptz default null, p_before_id uuid default null,
  p_author uuid default null, p_post uuid default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc), '[]'::jsonb)
  from (
    select p.id, p.caption, p.created_at, p.edited_at, p.author_id,
           jsonb_build_object('id', a.id, 'display_name', a.display_name, 'avatar_path', a.avatar_path) as author,
           coalesce((select jsonb_agg(jsonb_build_object(
                        'path', i.path, 'thumb_path', i.thumb_path, 'blur', i.blur,
                        'width', i.width, 'height', i.height) order by i.position)
                       from public.post_images i where i.post_id = p.id), '[]'::jsonb) as images,
           (select count(*) from public.likes l where l.post_id = p.id)::int as like_count,
           (select count(*) from public.comments c where c.post_id = p.id)::int as comment_count,
           exists (select 1 from public.likes l where l.post_id = p.id and l.user_id = auth.uid()) as liked
      from public.posts p
      join public.profiles a on a.id = p.author_id
     where (p_before is null or (p.created_at, p.id) < (p_before, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
       and (p_author is null or p.author_id = p_author)
       and (p_post   is null or p.id = p_post)
     order by p.created_at desc, p.id desc
     limit least(greatest(coalesce(p_limit, 8), 1), 60)
  ) x;
$$;

-- Comments with author and replies (one level), oldest first.
create or replace function public.post_comments(p_post uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]'::jsonb)
  from (
    select c.id, c.post_id, c.parent_id, c.body, c.created_at, c.edited_at, c.author_id,
           jsonb_build_object('id', a.id, 'display_name', a.display_name, 'avatar_path', a.avatar_path) as author
      from public.comments c join public.profiles a on a.id = c.author_id
     where c.post_id = p_post
  ) x;
$$;

-- Live stories grouped by person (mine first), with what I have already seen.
create or replace function public.story_tray()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.is_me desc, t.all_seen, t.latest desc), '[]'::jsonb)
  from (
    select a.id as author_id, a.display_name, a.avatar_path,
           a.id = auth.uid() as is_me,
           max(s.created_at) as latest,
           bool_and(exists (select 1 from public.story_views v
                             where v.story_id = s.id and v.viewer_id = auth.uid())) as all_seen,
           jsonb_agg(jsonb_build_object(
             'id', s.id, 'path', s.path, 'thumb_path', s.thumb_path, 'blur', s.blur,
             'caption', s.caption, 'created_at', s.created_at, 'expires_at', s.expires_at,
             'seen', exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid()),
             'view_count', case when a.id = auth.uid()
                                then (select count(*) from public.story_views v where v.story_id = s.id) end)
             order by s.created_at) as stories
      from public.stories s join public.profiles a on a.id = s.author_id
     where s.expires_at > now()
     group by a.id, a.display_name, a.avatar_path
  ) t;
$$;

-- Who has seen one of my stories.
create or replace function public.story_viewers(p_story uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'display_name', p.display_name, 'avatar_path', p.avatar_path,
           'viewed_at', v.viewed_at) order by v.viewed_at desc), '[]'::jsonb)
    from public.story_views v
    join public.stories s on s.id = v.story_id and s.author_id = auth.uid()
    join public.profiles p on p.id = v.viewer_id
   where v.story_id = p_story and v.viewer_id <> auth.uid();
$$;

-- All my chats: members, last message and unread count.
create or replace function public.my_conversations()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.sort_at desc), '[]'::jsonb)
  from (
    select c.id, c.is_group, c.name, c.avatar_path, c.created_by,
           coalesce(c.last_message_at, c.created_at) as sort_at,
           me.last_read_at, me.role as my_role,
           (select coalesce(jsonb_agg(jsonb_build_object(
                      'id', p.id, 'display_name', p.display_name, 'avatar_path', p.avatar_path,
                      'role', m.role, 'last_read_at', m.last_read_at) order by m.joined_at), '[]'::jsonb)
              from public.conversation_members m join public.profiles p on p.id = m.user_id
             where m.conversation_id = c.id) as members,
           (select to_jsonb(lm) from (
               select id, body, image_path, sender_id, created_at, deleted_at from public.messages
                where conversation_id = c.id order by created_at desc limit 1) lm) as last_message,
           (select count(*) from public.messages mm
             where mm.conversation_id = c.id and mm.created_at > me.last_read_at
               and mm.sender_id <> auth.uid() and mm.deleted_at is null)::int as unread
      from public.conversations c
      join public.conversation_members me on me.conversation_id = c.id and me.user_id = auth.uid()
  ) x;
$$;

-- One page of messages (newest first) with reactions.
create or replace function public.chat_messages(p_conv uuid, p_before timestamptz default null, p_limit int default 40)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb)
  from (
    select m.id, m.conversation_id, m.sender_id, m.reply_to, m.created_at, m.deleted_at,
           case when m.deleted_at is null then m.body else '' end as body,
           case when m.deleted_at is null then m.image_path end as image_path,
           case when m.deleted_at is null then m.image_thumb end as image_thumb,
           case when m.deleted_at is null then m.image_blur end as image_blur,
           m.image_w, m.image_h,
           coalesce((select jsonb_object_agg(r.user_id, r.emoji) from public.message_reactions r
                      where r.message_id = m.id and r.emoji is not null), '{}'::jsonb) as reactions
      from public.messages m
     where m.conversation_id = p_conv and (p_before is null or m.created_at < p_before)
     order by m.created_at desc
     limit least(greatest(coalesce(p_limit, 40), 1), 100)
  ) x;
$$;

-- Badge numbers for the tab bar.
create or replace function public.unread_summary()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'chats', (select count(*) from public.conversation_members me
               where me.user_id = auth.uid()
                 and exists (select 1 from public.messages m
                              where m.conversation_id = me.conversation_id and m.created_at > me.last_read_at
                                and m.sender_id <> auth.uid() and m.deleted_at is null)),
    'notifications', (select count(*) from public.notifications
                       where user_id = auth.uid() and read_at is null and type <> 'message'));
$$;

-- Opens (or creates) the one-to-one chat with another member.
create or replace function public.get_or_create_dm(p_other uuid)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_key text;
  v_id uuid;
begin
  if not public.is_approved() then raise exception 'Not approved' using errcode = '42501'; end if;
  if p_other is null or p_other = v_me then raise exception 'Pick someone else to chat with'; end if;
  if not exists (select 1 from public.profiles where id = p_other and status = 'approved') then
    raise exception 'That member is not available';
  end if;
  v_key := least(v_me::text, p_other::text) || ':' || greatest(v_me::text, p_other::text);
  select id into v_id from public.conversations where dm_key = v_key;
  if v_id is null then
    insert into public.conversations (is_group, dm_key, created_by) values (false, v_key, v_me)
    on conflict (dm_key) do update set dm_key = excluded.dm_key
    returning id into v_id;
  end if;
  insert into public.conversation_members (conversation_id, user_id, role)
  values (v_id, v_me, 'admin'), (v_id, p_other, 'admin') on conflict do nothing;
  return v_id;
end $$;

create or replace function public.create_group(p_name text, p_members uuid[], p_avatar_path text default null)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_id uuid := gen_random_uuid();
begin
  if not public.is_approved() then raise exception 'Not approved' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 50 then
    raise exception 'Group name must be 1 to 50 characters';
  end if;
  if coalesce(array_length(p_members, 1), 0) > 30 then raise exception 'A group can have up to 30 people'; end if;
  insert into public.conversations (id, is_group, name, created_by) values (v_id, true, trim(p_name), v_me);
  insert into public.conversation_members (conversation_id, user_id, role) values (v_id, v_me, 'admin');
  insert into public.conversation_members (conversation_id, user_id, role)
  select v_id, p.id, 'member' from public.profiles p
   where p.id = any (p_members) and p.status = 'approved' and p.id <> v_me
  on conflict do nothing;
  return v_id;
end $$;

-- Rename and/or change the group photo (admins only).
create or replace function public.group_update(p_conv uuid, p_name text default null, p_avatar_path text default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_conv_admin(p_conv) then raise exception 'Only group admins can change the group' using errcode = '42501'; end if;
  if p_name is not null and char_length(trim(p_name)) not between 1 and 50 then
    raise exception 'Group name must be 1 to 50 characters';
  end if;
  if p_avatar_path is not null and p_avatar_path not like 'chat/' || p_conv::text || '/' || auth.uid()::text || '/%' then
    raise exception 'Invalid photo';
  end if;
  update public.conversations
     set name = coalesce(trim(p_name), name), avatar_path = coalesce(p_avatar_path, avatar_path)
   where id = p_conv and is_group;
end $$;

create or replace function public.group_add_members(p_conv uuid, p_members uuid[])
returns int language plpgsql volatile security definer set search_path = '' as $$
declare v_count int;
begin
  if not public.is_conv_admin(p_conv) then raise exception 'Only group admins can add people' using errcode = '42501'; end if;
  if not exists (select 1 from public.conversations where id = p_conv and is_group) then raise exception 'Not a group'; end if;
  if (select count(*) from public.conversation_members where conversation_id = p_conv)
     + coalesce(array_length(p_members, 1), 0) > 31 then
    raise exception 'A group can have up to 30 people';
  end if;
  insert into public.conversation_members (conversation_id, user_id, role)
  select p_conv, p.id, 'member' from public.profiles p
   where p.id = any (p_members) and p.status = 'approved'
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Admins remove anyone; everyone can remove themselves (leave).
create or replace function public.group_remove_member(p_conv uuid, p_user uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.conversations where id = p_conv and is_group) then raise exception 'Not a group'; end if;
  if not public.is_conv_member(p_conv) then raise exception 'Not a member' using errcode = '42501'; end if;
  if p_user <> auth.uid() and not public.is_conv_admin(p_conv) then
    raise exception 'Only group admins can remove people' using errcode = '42501';
  end if;
  delete from public.conversation_members where conversation_id = p_conv and user_id = p_user;
  -- Keep at least one admin; delete empty groups.
  if not exists (select 1 from public.conversation_members where conversation_id = p_conv) then
    delete from public.conversations where id = p_conv;
  elsif not exists (select 1 from public.conversation_members where conversation_id = p_conv and role = 'admin') then
    update public.conversation_members set role = 'admin'
     where conversation_id = p_conv
       and user_id = (select user_id from public.conversation_members
                       where conversation_id = p_conv order by joined_at limit 1);
  end if;
end $$;

create or replace function public.mark_read(p_conv uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.conversation_members set last_read_at = now()
   where conversation_id = p_conv and user_id = auth.uid();
  update public.notifications set read_at = now()
   where user_id = auth.uid() and type = 'message' and conversation_id = p_conv and read_at is null;
end $$;

-- Sets (or clears, with null) my reaction on a message.
create or replace function public.react_to_message(p_message uuid, p_emoji text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_conv uuid;
begin
  select conversation_id into v_conv from public.messages where id = p_message and deleted_at is null;
  if v_conv is null or not public.is_conv_member(v_conv) then raise exception 'Message not found'; end if;
  if p_emoji is not null and char_length(p_emoji) not between 1 and 16 then raise exception 'Invalid reaction'; end if;
  insert into public.message_reactions (message_id, user_id, conversation_id, emoji, updated_at)
  values (p_message, auth.uid(), v_conv, p_emoji, now())
  on conflict (message_id, user_id) do update set emoji = excluded.emoji, updated_at = now();
end $$;

-- Soft-deletes my own message (everyone sees "message deleted").
-- Returns the storage paths of its photo so the app can remove the files.
create or replace function public.delete_message(p_message uuid)
returns text[] language plpgsql volatile security definer set search_path = '' as $$
declare v_paths text[];
begin
  select array_remove(array[image_path, image_thumb], null) into v_paths
    from public.messages where id = p_message and sender_id = auth.uid() and deleted_at is null;
  if not found then raise exception 'You can only delete your own messages'; end if;
  update public.messages
     set deleted_at = now(), body = '', image_path = null, image_thumb = null, image_blur = null
   where id = p_message;
  update public.message_reactions set emoji = null where message_id = p_message;
  return v_paths;
end $$;

-- Deletes my expired stories and returns their file paths for the app to remove.
create or replace function public.take_my_expired_stories()
returns text[] language sql volatile security definer set search_path = '' as $$
  with gone as (
    delete from public.stories where author_id = auth.uid() and expires_at <= now()
    returning path, thumb_path)
  select coalesce(array_agg(p) filter (where p is not null), '{}')
    from gone, lateral unnest(array[gone.path, gone.thumb_path]) as p;
$$;

-- Keep comment replies one level deep and on the same post.
create or replace function public.comments_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_parent public.comments;
begin
  new.body := trim(new.body);
  if new.parent_id is not null then
    select * into v_parent from public.comments where id = new.parent_id;
    if not found or v_parent.post_id <> new.post_id then raise exception 'Reply target not found'; end if;
    new.parent_id := coalesce(v_parent.parent_id, v_parent.id);
  end if;
  return new;
end $$;
drop trigger if exists comments_before_insert on public.comments;
create trigger comments_before_insert before insert on public.comments
  for each row execute function public.comments_before_insert();

-- Stamp edits, and never let an edit move a comment or post.
create or replace function public.stamp_edit()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.edited_at := now();
  return new;
end $$;
drop trigger if exists comments_stamp_edit on public.comments;
create trigger comments_stamp_edit before update of body on public.comments
  for each row when (old.body is distinct from new.body) execute function public.stamp_edit();
drop trigger if exists posts_stamp_edit on public.posts;
create trigger posts_stamp_edit before update of caption on public.posts
  for each row when (old.caption is distinct from new.caption) execute function public.stamp_edit();

-- A reply must point at a message in the same chat; text is trimmed.
create or replace function public.messages_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.body := trim(new.body);
  if new.reply_to is not null and not exists (
       select 1 from public.messages where id = new.reply_to and conversation_id = new.conversation_id) then
    raise exception 'The message you replied to is not in this chat';
  end if;
  return new;
end $$;
drop trigger if exists messages_before_insert on public.messages;
create trigger messages_before_insert before insert on public.messages
  for each row execute function public.messages_before_insert();

-- At most 10 photos per post.
create or replace function public.post_images_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.post_images where post_id = new.post_id) >= 10 then
    raise exception 'A post can have up to 10 photos';
  end if;
  return new;
end $$;
drop trigger if exists post_images_limit on public.post_images;
create trigger post_images_limit before insert on public.post_images
  for each row execute function public.post_images_limit();


-- ---------------------------------------------------------------------
-- 6. Notification triggers (+ email to the owner)
-- ---------------------------------------------------------------------
create or replace function public.on_like_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_author uuid;
begin
  select author_id into v_author from public.posts where id = new.post_id;
  if v_author is not null and v_author <> new.user_id and not exists (
       select 1 from public.notifications
        where user_id = v_author and actor_id = new.user_id and type = 'like' and post_id = new.post_id) then
    insert into public.notifications (user_id, actor_id, type, post_id) values (v_author, new.user_id, 'like', new.post_id);
  end if;
  return new;
end $$;
drop trigger if exists likes_notify on public.likes;
create trigger likes_notify after insert on public.likes for each row execute function public.on_like_insert();

create or replace function public.on_comment_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_author uuid;
  v_parent_author uuid;
begin
  select author_id into v_author from public.posts where id = new.post_id;
  if new.parent_id is not null then
    select author_id into v_parent_author from public.comments where id = new.parent_id;
    if v_parent_author is not null and v_parent_author <> new.author_id then
      insert into public.notifications (user_id, actor_id, type, post_id, body)
      values (v_parent_author, new.author_id, 'reply', new.post_id, left(new.body, 120));
    end if;
  end if;
  if v_author is not null and v_author <> new.author_id and v_author is distinct from v_parent_author then
    insert into public.notifications (user_id, actor_id, type, post_id, body)
    values (v_author, new.author_id, 'comment', new.post_id, left(new.body, 120));
  end if;
  return new;
end $$;
drop trigger if exists comments_notify on public.comments;
create trigger comments_notify after insert on public.comments for each row execute function public.on_comment_insert();

-- New message: bump the chat, mark it read for the sender, and keep ONE
-- unread notification per chat for each other member.
create or replace function public.on_message_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_preview text := left(coalesce(nullif(trim(new.body), ''), '📷 Photo'), 120);
begin
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  update public.conversation_members set last_read_at = greatest(last_read_at, new.created_at)
   where conversation_id = new.conversation_id and user_id = new.sender_id;

  update public.notifications n
     set actor_id = new.sender_id, body = v_preview, count = n.count + 1, created_at = now()
   where n.type = 'message' and n.conversation_id = new.conversation_id
     and n.read_at is null and n.user_id <> new.sender_id;

  insert into public.notifications (user_id, actor_id, type, conversation_id, body)
  select m.user_id, new.sender_id, 'message', new.conversation_id, v_preview
    from public.conversation_members m
   where m.conversation_id = new.conversation_id and m.user_id <> new.sender_id
     and not exists (select 1 from public.notifications n
                      where n.user_id = m.user_id and n.type = 'message'
                        and n.conversation_id = new.conversation_id and n.read_at is null);
  return new;
end $$;
drop trigger if exists messages_after_insert on public.messages;
create trigger messages_after_insert after insert on public.messages
  for each row execute function public.on_message_insert();

-- Sends the "new request" email through the notify-owner Edge Function.
-- It never blocks the app: any problem only becomes a warning in the logs.
create or replace function app_private.send_owner_email(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_cfg  app_private.config;
  v_body jsonb;
begin
  select * into v_cfg from app_private.config where id;
  if v_cfg.notify_url is null or v_cfg.notify_url = '' then return; end if;
  select jsonb_build_object(
           'type', 'approval_request', 'user_id', p.id, 'display_name', p.display_name,
           'email', u.email, 'note', r.note, 'correct', coalesce(r.correct_count, 0),
           'wrong', coalesce(r.wrong_count, 0), 'requested_at', now())
    into v_body
    from public.profiles p join auth.users u on u.id = p.id
    left join public.approval_requests r on r.user_id = p.id
   where p.id = p_user;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using v_cfg.notify_url, v_body,
          jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_cfg.notify_secret);
exception when others then
  raise warning 'Owner email not sent: %', sqlerrm;
end $$;

create or replace function public.on_profile_status_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = old.status then return new; end if;
  if new.status = 'review' then
    insert into public.notifications (user_id, actor_id, type, body)
    select o.id, new.id, 'request', new.display_name || ' wants to join'
      from public.profiles o where o.role = 'owner' and o.status = 'approved';
    perform app_private.send_owner_email(new.id);
  elsif new.status = 'approved' then
    insert into public.notifications (user_id, type, body) values (new.id, 'approved', 'Welcome home! 💖');
    insert into public.notifications (user_id, actor_id, type, body)
    select m.id, new.id, 'new_member', new.display_name || ' joined Our Little Home'
      from public.profiles m where m.status = 'approved' and m.id <> new.id;
  end if;
  return new;
end $$;
drop trigger if exists profiles_status_change on public.profiles;
create trigger profiles_status_change after update of status on public.profiles
  for each row execute function public.on_profile_status_change();


-- ---------------------------------------------------------------------
-- 7. Storage: one private bucket "media", WebP/JPEG only, 2 MB max.
--      posts/<userId>/…            feed photos and thumbnails
--      stories/<userId>/…          stories
--      avatars/<userId>/…          profile pictures
--      chat/<chatId>/<userId>/…    chat photos and group photos
--      us/<userId>/…               Us album (owner + partner only)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 2097152, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.can_read_media(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_parts text[] := string_to_array(p_name, '/');
begin
  case v_parts[1]
    when 'posts', 'avatars', 'stories' then return public.is_approved();
    when 'chat' then return public.is_conv_member(public.try_uuid(v_parts[2]));
    when 'us'   then return public.is_us_member();
    else return false;
  end case;
end $$;

create or replace function public.can_write_media(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := string_to_array(p_name, '/');
  v_me    text   := auth.uid()::text;
begin
  if v_me is null or coalesce(array_length(v_parts, 1), 0) < 3 or p_name !~* '\.(webp|jpe?g)$' then
    return false;
  end if;
  case v_parts[1]
    when 'posts', 'avatars', 'stories' then return public.is_approved() and v_parts[2] = v_me;
    when 'chat' then return array_length(v_parts, 1) >= 4
                       and public.is_conv_member(public.try_uuid(v_parts[2])) and v_parts[3] = v_me;
    when 'us'   then return public.is_us_member() and v_parts[2] = v_me;
    else return false;
  end case;
end $$;

drop policy if exists "olh media read" on storage.objects;
create policy "olh media read" on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.can_read_media(name));
drop policy if exists "olh media upload" on storage.objects;
create policy "olh media upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.can_write_media(name));
drop policy if exists "olh media delete" on storage.objects;
create policy "olh media delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media'
         and (owner_id = auth.uid()::text or public.is_owner()
              or (split_part(name, '/', 1) = 'us' and public.is_us_member())));


-- ---------------------------------------------------------------------
-- 8. Realtime
-- ---------------------------------------------------------------------
-- Live row changes (RLS still decides who receives what).
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['messages', 'message_reactions', 'conversation_members', 'notifications', 'profiles']
  loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Private broadcast/presence channels:
--   "conv:<chatId>"  typing dots (chat members only)
--   "online"         who is online (approved members)
--   "call:<chatId>"  reserved for the future calls module (chat members only)
create or replace function public.can_use_topic(p_topic text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
           when p_topic = 'online' then public.is_approved()
           when split_part(p_topic, ':', 1) in ('conv', 'call')
             then public.is_conv_member(public.try_uuid(split_part(p_topic, ':', 2)))
           else false
         end;
$$;

drop policy if exists "olh channel read" on realtime.messages;
create policy "olh channel read" on realtime.messages for select to authenticated
  using (public.can_use_topic(realtime.topic()));
drop policy if exists "olh channel write" on realtime.messages;
create policy "olh channel write" on realtime.messages for insert to authenticated
  with check (public.can_use_topic(realtime.topic()));


-- ---------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------
-- Signed-out visitors get nothing.
revoke all on all tables in schema public from anon;

-- Users may change only these columns.
revoke update on public.profiles from authenticated;
grant  update (display_name, bio, avatar_path) on public.profiles to authenticated;
revoke update on public.notifications from authenticated;
grant  update (read_at) on public.notifications to authenticated;
revoke update on public.posts from authenticated;
grant  update (caption) on public.posts to authenticated;
revoke update on public.comments from authenticated;
grant  update (body) on public.comments to authenticated;
revoke update on public.us_space from authenticated;
grant  update (title, together_since) on public.us_space to authenticated;
revoke update on public.us_photos from authenticated;
grant  update (caption) on public.us_photos to authenticated;
revoke update on public.app_settings from authenticated;
grant  update (questions_required, max_wrong) on public.app_settings to authenticated;

-- Tables that change only through functions.
revoke insert, update, delete on public.approval_requests, public.quiz_questions,
  public.conversations, public.conversation_members, public.message_reactions
  from authenticated;
revoke update, delete on public.messages, public.story_views, public.post_images, public.love_notes, public.likes
  from authenticated;
grant delete on public.post_images, public.likes, public.love_notes to authenticated;
revoke insert, delete on public.app_settings, public.us_space from authenticated;
revoke update on public.stories from authenticated;

-- Functions: signed-in users only; internal ones nobody.
revoke execute on all functions in schema public from public, anon;
grant  execute on all functions in schema public to authenticated;
revoke execute on function public.make_owner(text)               from authenticated;
revoke execute on function public.handle_new_user()              from authenticated;
revoke execute on function public.on_like_insert()               from authenticated;
revoke execute on function public.on_comment_insert()            from authenticated;
revoke execute on function public.on_message_insert()            from authenticated;
revoke execute on function public.on_profile_status_change()     from authenticated;
revoke execute on function public.comments_before_insert()       from authenticated;
revoke execute on function public.post_images_limit()            from authenticated;
revoke execute on function public.messages_before_insert()       from authenticated;
revoke execute on function public.quiz_pick_question(uuid)       from authenticated;
revoke all on all functions in schema app_private from public;

do $$ begin
  execute 'grant execute on function public.handle_new_user() to supabase_auth_admin';
exception when undefined_object then null; end $$;

-- =====================================================================
-- Done! Next steps (see README.md):
--   1. Sign up in the app, then run:   select public.make_owner('you@example.com');
--   2. For the approval email, copy this into the Edge Function secret NOTIFY_SECRET:
--        select notify_secret from app_private.config;
-- =====================================================================
