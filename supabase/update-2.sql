-- =====================================================================
--  Our Little Home — Update 2
--  Run ONCE in Supabase → SQL Editor, after supabase.sql has been run.
--  It only ADDS things (tables, columns, functions, rules). No existing
--  rows are deleted or changed. Safe to run again.
--
--  Part A adds:
--    1. Voice messages (columns, storage rules for audio)
--    2. No length limit on messages (very generous safety cap)
--    3. "Delete for me" (hidden messages) and silent "Unsend"
--    4. Story reactions + "story view" notifications
--    5. A one-call member profile function
--    6. Updated read functions so removed/hidden messages never show
--  Part B (further down) adds the "Orbi" update: follows & privacy, blocks,
--  close friends, saved/archive, tags, video & reels, reshares, albums,
--  highlights, message requests, notes, polls, pins, view-once photos,
--  push notifications, reports, admin/moderator roles and settings.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1 + 2. Messages: voice notes, no practical length limit
-- ---------------------------------------------------------------------
alter table public.messages add column if not exists audio_path text check (char_length(audio_path) <= 300);
alter table public.messages add column if not exists audio_duration real check (audio_duration >= 0 and audio_duration <= 600);
alter table public.messages add column if not exists audio_peaks jsonb check (jsonb_typeof(audio_peaks) = 'array' and jsonb_array_length(audio_peaks) <= 120);

-- Replace the old 4,000-character limit and the "must have text or photo" rule.
do $$
declare c record;
begin
  for c in select conname, pg_get_constraintdef(oid) as def
             from pg_constraint
            where conrelid = 'public.messages'::regclass and contype = 'c' loop
    if c.def like '%char_length(body) <= 4000%'
       or (c.def like '%image_path IS NOT NULL%' and c.def not like '%audio_path%') then
      execute format('alter table public.messages drop constraint %I', c.conname);
    end if;
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'messages_body_size' and conrelid = 'public.messages'::regclass) then
    -- 100,000 characters (about 40 pages) — only there to protect the free plan from abuse.
    alter table public.messages add constraint messages_body_size check (char_length(body) <= 100000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'messages_has_content' and conrelid = 'public.messages'::regclass) then
    alter table public.messages add constraint messages_has_content
      check (deleted_at is not null or char_length(trim(body)) > 0 or image_path is not null or audio_path is not null);
  end if;
end $$;

-- Sending: photos AND voice files must be in my own folder of this chat.
drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid() and deleted_at is null
    and public.is_conv_member(conversation_id)
    and (image_path  is null or image_path  like 'chat/' || conversation_id::text || '/' || auth.uid()::text || '/%')
    and (image_thumb is null or image_thumb like 'chat/' || conversation_id::text || '/' || auth.uid()::text || '/%')
    and (audio_path  is null or audio_path  like 'chat/' || conversation_id::text || '/' || auth.uid()::text || '/%'));

-- New-message trigger: nicer previews for photos and voice notes.
create or replace function public.on_message_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_preview text := left(coalesce(nullif(trim(new.body), ''),
                                        case when new.audio_path is not null then 'Voice message' else 'Photo' end), 120);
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


-- ---------------------------------------------------------------------
-- 3. "Delete for me" and silent "Unsend for everyone"
-- ---------------------------------------------------------------------
create table if not exists public.message_hidden (
  user_id         uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  message_id      uuid not null references public.messages (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  hidden_at       timestamptz not null default now(),
  primary key (user_id, message_id)
);
create index if not exists message_hidden_conv_idx on public.message_hidden (user_id, conversation_id);
alter table public.message_hidden enable row level security;

drop policy if exists "hidden read own" on public.message_hidden;
create policy "hidden read own" on public.message_hidden for select to authenticated
  using (user_id = auth.uid());

-- Hide one message just for me.
create or replace function public.hide_message(p_message uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_conv uuid;
begin
  select conversation_id into v_conv from public.messages where id = p_message;
  if v_conv is null or not public.is_conv_member(v_conv) then raise exception 'Message not found'; end if;
  insert into public.message_hidden (user_id, message_id, conversation_id)
  values (auth.uid(), p_message, v_conv) on conflict do nothing;
end $$;

-- Unsend my own message for everyone. It disappears silently (no placeholder).
-- Returns the storage paths so the app can delete the photo / voice files.
create or replace function public.delete_message(p_message uuid)
returns text[] language plpgsql volatile security definer set search_path = '' as $$
declare
  v_msg   public.messages;
  v_paths text[];
begin
  select * into v_msg from public.messages where id = p_message and sender_id = auth.uid() and deleted_at is null;
  if not found then raise exception 'You can only unsend your own messages'; end if;
  v_paths := array_remove(array[v_msg.image_path, v_msg.image_thumb, v_msg.audio_path], null);

  update public.messages
     set deleted_at = now(), body = '', image_path = null, image_thumb = null, image_blur = null,
         audio_path = null, audio_peaks = null
   where id = p_message;
  update public.message_reactions set emoji = null where message_id = p_message;

  -- Take it out of the other people's unread message notification too.
  delete from public.notifications
   where type = 'message' and conversation_id = v_msg.conversation_id and read_at is null
     and count <= 1 and actor_id = auth.uid() and created_at >= v_msg.created_at - interval '2 seconds';
  update public.notifications set count = count - 1
   where type = 'message' and conversation_id = v_msg.conversation_id and read_at is null and count > 1;
  return v_paths;
end $$;

-- One page of messages (newest first): no unsent or hidden messages,
-- with reactions, voice-note data and a short preview of the message replied to.
create or replace function public.chat_messages(p_conv uuid, p_before timestamptz default null, p_limit int default 40)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb)
  from (
    select m.id, m.conversation_id, m.sender_id, m.reply_to, m.created_at, m.deleted_at,
           m.body, m.image_path, m.image_thumb, m.image_blur, m.image_w, m.image_h,
           m.audio_path, m.audio_duration, m.audio_peaks,
           coalesce((select jsonb_object_agg(r.user_id, r.emoji) from public.message_reactions r
                      where r.message_id = m.id and r.emoji is not null), '{}'::jsonb) as reactions,
           (select jsonb_build_object('sender_id', q.sender_id, 'body', left(q.body, 140),
                                      'image', q.image_path is not null, 'audio', q.audio_path is not null)
              from public.messages q
             where q.id = m.reply_to and q.deleted_at is null
               and not exists (select 1 from public.message_hidden hq where hq.user_id = auth.uid() and hq.message_id = q.id)) as reply_preview
      from public.messages m
     where m.conversation_id = p_conv and m.deleted_at is null
       and (p_before is null or m.created_at < p_before)
       and not exists (select 1 from public.message_hidden h where h.user_id = auth.uid() and h.message_id = m.id)
     order by m.created_at desc
     limit least(greatest(coalesce(p_limit, 40), 1), 100)
  ) x;
$$;

-- Chat list: the preview skips unsent and hidden messages.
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
               select id, body, image_path, audio_path, sender_id, created_at, deleted_at from public.messages mm
                where mm.conversation_id = c.id and mm.deleted_at is null
                  and not exists (select 1 from public.message_hidden h where h.user_id = auth.uid() and h.message_id = mm.id)
                order by created_at desc limit 1) lm) as last_message,
           (select count(*) from public.messages mm
             where mm.conversation_id = c.id and mm.created_at > me.last_read_at
               and mm.sender_id <> auth.uid() and mm.deleted_at is null
               and not exists (select 1 from public.message_hidden h where h.user_id = auth.uid() and h.message_id = mm.id))::int as unread
      from public.conversations c
      join public.conversation_members me on me.conversation_id = c.id and me.user_id = auth.uid()
  ) x;
$$;

-- Badges: chats with unread messages; feed notifications (never messages).
create or replace function public.unread_summary()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'chats', (select count(*) from public.conversation_members me
               where me.user_id = auth.uid()
                 and exists (select 1 from public.messages m
                              where m.conversation_id = me.conversation_id and m.created_at > me.last_read_at
                                and m.sender_id <> auth.uid() and m.deleted_at is null
                                and not exists (select 1 from public.message_hidden h
                                                 where h.user_id = auth.uid() and h.message_id = m.id))),
    'notifications', (select count(*) from public.notifications
                       where user_id = auth.uid() and read_at is null and type <> 'message'));
$$;


-- ---------------------------------------------------------------------
-- 4. Stories: reactions and "viewed your story" notifications
-- ---------------------------------------------------------------------
alter table public.story_views add column if not exists reaction text check (char_length(reaction) between 1 and 16);
alter table public.story_views add column if not exists reacted_at timestamptz;

alter table public.notifications add column if not exists story_id uuid references public.stories (id) on delete cascade;
create index if not exists notifications_story_idx on public.notifications (story_id);

-- Allow the two new notification types.
do $$
declare c record;
begin
  for c in select conname, pg_get_constraintdef(oid) as def from pg_constraint
            where conrelid = 'public.notifications'::regclass and contype = 'c' loop
    if c.def like '%type%' and c.def like '%new_member%' and c.def not like '%story_view%' then
      execute format('alter table public.notifications drop constraint %I', c.conname);
    end if;
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'notifications_type_v2' and conrelid = 'public.notifications'::regclass) then
    alter table public.notifications add constraint notifications_type_v2 check (type in
      ('like', 'comment', 'reply', 'message', 'new_member', 'approved', 'request', 'story_view', 'story_reaction'));
  end if;
end $$;

-- React to someone's live story with one emoji (null removes it).
create or replace function public.react_to_story(p_story uuid, p_emoji text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_author uuid;
begin
  if not public.is_approved() then raise exception 'Not approved' using errcode = '42501'; end if;
  select author_id into v_author from public.stories where id = p_story and expires_at > now();
  if v_author is null then raise exception 'This story has ended'; end if;
  if v_author = auth.uid() then raise exception 'You cannot react to your own story'; end if;
  if p_emoji is not null and char_length(p_emoji) not between 1 and 16 then raise exception 'Invalid reaction'; end if;

  insert into public.story_views (story_id, viewer_id, reaction, reacted_at)
  values (p_story, auth.uid(), p_emoji, case when p_emoji is null then null else now() end)
  on conflict (story_id, viewer_id) do update
    set reaction = excluded.reaction, reacted_at = excluded.reacted_at;

  delete from public.notifications
   where type = 'story_reaction' and story_id = p_story and actor_id = auth.uid();
  if p_emoji is not null then
    insert into public.notifications (user_id, actor_id, type, story_id, body)
    values (v_author, auth.uid(), 'story_reaction', p_story, p_emoji);
  end if;
end $$;

-- One grouped "N people viewed your story" notification per story.
create or replace function public.on_story_view_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_author uuid;
begin
  select author_id into v_author from public.stories where id = new.story_id;
  if v_author is null or v_author = new.viewer_id then return new; end if;
  update public.notifications
     set actor_id = new.viewer_id, count = count + 1, created_at = now()
   where user_id = v_author and type = 'story_view' and story_id = new.story_id and read_at is null;
  if not found then
    insert into public.notifications (user_id, actor_id, type, story_id)
    values (v_author, new.viewer_id, 'story_view', new.story_id);
  end if;
  return new;
end $$;
drop trigger if exists story_views_notify on public.story_views;
create trigger story_views_notify after insert on public.story_views
  for each row execute function public.on_story_view_insert();

-- Who has seen my story, with their reaction.
create or replace function public.story_viewers(p_story uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'display_name', p.display_name, 'avatar_path', p.avatar_path,
           'viewed_at', v.viewed_at, 'reaction', v.reaction) order by v.viewed_at desc), '[]'::jsonb)
    from public.story_views v
    join public.stories s on s.id = v.story_id and s.author_id = auth.uid()
    join public.profiles p on p.id = v.viewer_id
   where v.story_id = p_story and v.viewer_id <> auth.uid();
$$;

-- Live stories grouped by person (mine first) + my reaction on each.
create or replace function public.story_tray()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.is_me desc, t.all_seen, t.latest desc), '[]'::jsonb)
  from (
    select a.id as author_id, a.display_name, a.avatar_path,
           a.id = auth.uid() as is_me,
           max(s.created_at) as latest,
           case when a.id = auth.uid() then false
                else bool_and(exists (select 1 from public.story_views v
                                       where v.story_id = s.id and v.viewer_id = auth.uid())) end as all_seen,
           jsonb_agg(jsonb_build_object(
             'id', s.id, 'path', s.path, 'thumb_path', s.thumb_path, 'blur', s.blur,
             'caption', s.caption, 'created_at', s.created_at, 'expires_at', s.expires_at,
             'seen', exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid()),
             'my_reaction', (select v.reaction from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid()),
             'view_count', case when a.id = auth.uid()
                                then (select count(*) from public.story_views v where v.story_id = s.id and v.viewer_id <> auth.uid()) end,
             'reaction_count', case when a.id = auth.uid()
                                then (select count(*) from public.story_views v where v.story_id = s.id and v.reaction is not null) end)
             order by s.created_at) as stories
      from public.stories s join public.profiles a on a.id = s.author_id
     where s.expires_at > now()
     group by a.id, a.display_name, a.avatar_path
  ) t;
$$;


-- ---------------------------------------------------------------------
-- 5. Member profile in one call (profile + number of posts)
-- ---------------------------------------------------------------------
create or replace function public.member_profile(p_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
           'id', p.id, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'bio', p.bio,
           'role', p.role, 'created_at', p.created_at,
           'post_count', (select count(*) from public.posts x where x.author_id = p.id))
    from public.profiles p
   where p.id = p_id;
$$;


-- ---------------------------------------------------------------------
-- 6. Storage: voice notes (audio) allowed in chat folders only
-- ---------------------------------------------------------------------
update storage.buckets
   set allowed_mime_types = array['image/webp', 'image/jpeg',
                                  'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/mpeg'],
       file_size_limit = greatest(coalesce(file_size_limit, 0), 2097152)
 where id = 'media';

create or replace function public.can_write_media(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := string_to_array(p_name, '/');
  v_me    text   := auth.uid()::text;
  v_image boolean := p_name ~* '\.(webp|jpe?g)$';
  v_audio boolean := p_name ~* '\.(webm|ogg|m4a|mp4|aac|mp3)$';
begin
  if v_me is null or coalesce(array_length(v_parts, 1), 0) < 3 or not (v_image or v_audio) then
    return false;
  end if;
  case v_parts[1]
    when 'posts', 'avatars', 'stories' then return v_image and public.is_approved() and v_parts[2] = v_me;
    when 'chat' then return array_length(v_parts, 1) >= 4
                       and public.is_conv_member(public.try_uuid(v_parts[2])) and v_parts[3] = v_me;
    when 'us'   then return v_image and public.is_us_member() and v_parts[2] = v_me;
    else return false;
  end case;
end $$;


-- ---------------------------------------------------------------------
-- 7. Grants for everything above
-- ---------------------------------------------------------------------
revoke all on public.message_hidden from anon;
revoke insert, update, delete on public.message_hidden from authenticated;
revoke update on public.story_views from authenticated;

revoke execute on function public.hide_message(uuid)            from public, anon;
revoke execute on function public.react_to_story(uuid, text)    from public, anon;
revoke execute on function public.member_profile(uuid)          from public, anon;
revoke execute on function public.on_story_view_insert()        from public, anon;
revoke execute on function public.delete_message(uuid)          from public, anon;
revoke execute on function public.chat_messages(uuid, timestamptz, int) from public, anon;
revoke execute on function public.my_conversations()            from public, anon;
revoke execute on function public.unread_summary()              from public, anon;
revoke execute on function public.story_viewers(uuid)           from public, anon;
revoke execute on function public.story_tray()                  from public, anon;
revoke execute on function public.can_write_media(text)         from public, anon;
revoke execute on function public.on_message_insert()           from public, anon;
grant  execute on function public.hide_message(uuid), public.react_to_story(uuid, text), public.member_profile(uuid),
                           public.delete_message(uuid), public.chat_messages(uuid, timestamptz, int),
                           public.my_conversations(), public.unread_summary(), public.story_viewers(uuid),
                           public.story_tray(), public.can_write_media(text)
  to authenticated;

-- (Part B follows: Orbi update)

-- #####################################################################
--  PART B — the "Orbi" update
-- #####################################################################

-- ---------------------------------------------------------------------
-- B1. New columns on existing tables (nothing is removed)
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists is_private    boolean not null default false;
alter table public.profiles add column if not exists birthday      date;
alter table public.profiles add column if not exists show_birthday boolean not null default true;

alter table public.posts add column if not exists kind        text not null default 'post' check (kind in ('post', 'reel'));
alter table public.posts add column if not exists archived_at timestamptz;
alter table public.posts add column if not exists reshare_of  uuid references public.posts (id) on delete cascade;
create index if not exists posts_reshare_idx on public.posts (reshare_of);
create index if not exists posts_kind_idx    on public.posts (kind, created_at desc);

alter table public.post_images add column if not exists media_type  text not null default 'image' check (media_type in ('image', 'video'));
alter table public.post_images add column if not exists duration    real check (duration >= 0 and duration <= 600);
alter table public.post_images add column if not exists poster_path text check (char_length(poster_path) <= 300);

alter table public.stories add column if not exists audience text not null default 'all' check (audience in ('all', 'close_friends'));

alter table public.conversation_members add column if not exists state      text not null default 'active' check (state in ('active', 'request', 'declined'));
alter table public.conversation_members add column if not exists cleared_at timestamptz;

alter table public.messages add column if not exists shared_post_id uuid references public.posts (id) on delete set null;
alter table public.messages add column if not exists story_id       uuid references public.stories (id) on delete set null;
alter table public.messages add column if not exists view_once      boolean not null default false;
alter table public.messages add column if not exists kind           text not null default 'text' check (kind in ('text', 'poll'));

-- A message may also be: a shared post, a story reply, a view-once photo or a poll.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.messages'::regclass and contype = 'c' and conname = 'messages_has_content' loop
    execute 'alter table public.messages drop constraint messages_has_content';
  end loop;
  alter table public.messages add constraint messages_has_content check (
    deleted_at is not null or char_length(trim(body)) > 0 or image_path is not null or audio_path is not null
    or shared_post_id is not null or view_once or kind = 'poll');
end $$;

alter table public.notifications add column if not exists comment_id uuid references public.comments (id) on delete cascade;
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.notifications'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%new_member%' and pg_get_constraintdef(oid) not like '%follow_request%' loop
    execute format('alter table public.notifications drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'notifications_type_v3' and conrelid = 'public.notifications'::regclass) then
    alter table public.notifications add constraint notifications_type_v3 check (type in
      ('like', 'comment', 'reply', 'message', 'new_member', 'approved', 'request', 'story_view', 'story_reaction',
       'follow', 'follow_request', 'tag', 'comment_like', 'report'));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- B2. New tables
-- ---------------------------------------------------------------------
-- Hidden staff roles (admin / moderator). Only the owner and admins can read this table.
create table if not exists public.staff_roles (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  role       text not null check (role in ('admin', 'moderator')),
  granted_by uuid references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now()
);

create table if not exists public.follows (
  follower_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  followee_id uuid not null references public.profiles (id) on delete cascade,
  status      text not null default 'accepted' check (status in ('accepted', 'pending')),
  created_at  timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index if not exists follows_followee_idx on public.follows (followee_id, status);

-- block / mute / restrict / close friend, all "my list of people"
create table if not exists public.user_relations (
  owner_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  target_id  uuid not null references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('block', 'mute', 'restrict', 'close_friend')),
  created_at timestamptz not null default now(),
  primary key (owner_id, target_id, kind),
  check (owner_id <> target_id)
);
create index if not exists user_relations_target_idx on public.user_relations (target_id, kind);

create table if not exists public.user_settings (
  user_id           uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  who_can_message   text not null default 'everyone' check (who_can_message in ('everyone', 'following', 'nobody')),
  story_replies     text not null default 'everyone' check (story_replies in ('everyone', 'following', 'off')),
  who_can_tag       text not null default 'everyone' check (who_can_tag in ('everyone', 'following', 'nobody')),
  allow_reshare     boolean not null default true,
  allow_story_share boolean not null default true,
  hidden_words      text[] not null default '{}',
  push              jsonb not null default '{"messages": true, "likes": true, "comments": true, "follows": true, "tags": true}',
  content           jsonb not null default '{}',
  updated_at        timestamptz not null default now(),
  check (coalesce(array_length(hidden_words, 1), 0) <= 200)
);

create table if not exists public.saves (
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  post_id    uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table if not exists public.comment_likes (
  comment_id uuid not null references public.comments (id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);

create table if not exists public.post_tags (
  post_id     uuid not null references public.posts (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  media_index int not null default 0 check (media_index between 0 and 9),
  x           real not null default 0.5 check (x between 0 and 1),
  y           real not null default 0.5 check (y between 0 and 1),
  created_at  timestamptz not null default now(),
  primary key (post_id, user_id, media_index)
);
create index if not exists post_tags_user_idx on public.post_tags (user_id);

create table if not exists public.albums (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(trim(title)) between 1 and 60),
  cover_path  text check (char_length(cover_path) <= 300),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table if not exists public.album_members (
  album_id  uuid not null references public.albums (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  role      text not null default 'member' check (role in ('owner', 'member')),
  added_at  timestamptz not null default now(),
  primary key (album_id, user_id)
);
create index if not exists album_members_user_idx on public.album_members (user_id);
create table if not exists public.album_photos (
  id         uuid primary key default gen_random_uuid(),
  album_id   uuid not null references public.albums (id) on delete cascade,
  path       text not null check (char_length(path) <= 300),
  thumb_path text check (char_length(thumb_path) <= 300),
  blur       text check (char_length(blur) <= 3000),
  width      int, height int,
  caption    text not null default '' check (char_length(caption) <= 300),
  added_by   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists album_photos_album_idx on public.album_photos (album_id, created_at desc);

create table if not exists public.highlights (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title      text not null check (char_length(trim(title)) between 1 and 30),
  cover_path text check (char_length(cover_path) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists highlights_user_idx on public.highlights (user_id, created_at);
create table if not exists public.highlight_items (
  highlight_id uuid not null references public.highlights (id) on delete cascade,
  story_id     uuid not null references public.stories (id) on delete cascade,
  added_at     timestamptz not null default now(),
  primary key (highlight_id, story_id)
);
create index if not exists highlight_items_story_idx on public.highlight_items (story_id);

create table if not exists public.notes (
  user_id    uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  body       text not null check (char_length(trim(body)) between 1 and 60),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create table if not exists public.message_secrets (     -- view-once photo paths (never readable directly)
  message_id uuid primary key references public.messages (id) on delete cascade,
  path text not null, thumb_path text, blur text, width int, height int
);
create table if not exists public.message_views (
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  viewed_at  timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table if not exists public.polls (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_id      uuid unique references public.messages (id) on delete cascade,
  question        text not null check (char_length(trim(question)) between 1 and 200),
  options         text[] not null check (array_length(options, 1) between 2 and 10),
  multiple        boolean not null default false,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now()
);
create table if not exists public.poll_votes (
  poll_id         uuid not null references public.polls (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  option_index    int not null check (option_index between 0 and 9),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  voted_at        timestamptz not null default now(),
  primary key (poll_id, user_id, option_index)
);
create index if not exists poll_votes_conv_idx on public.poll_votes (conversation_id);

create table if not exists public.conversation_pins (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_id      uuid not null references public.messages (id) on delete cascade,
  pinned_by       uuid references public.profiles (id) on delete set null,
  pinned_at       timestamptz not null default now(),
  primary key (conversation_id, message_id)
);

create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  endpoint   text not null unique check (char_length(endpoint) <= 1000),
  p256dh     text not null check (char_length(p256dh) <= 300),
  auth       text not null check (char_length(auth) <= 100),
  user_agent text check (char_length(user_agent) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind        text not null check (kind in ('problem', 'person', 'post', 'comment', 'message')),
  target_user uuid references public.profiles (id) on delete set null,
  target_post uuid references public.posts (id) on delete set null,
  details     text not null check (char_length(trim(details)) between 3 and 2000),
  status      text not null default 'open' check (status in ('open', 'resolved')),
  created_at  timestamptz not null default now(),
  handled_by  uuid references public.profiles (id) on delete set null,
  handled_at  timestamptz
);
create index if not exists reports_status_idx on public.reports (status, created_at desc);

alter table app_private.config add column if not exists push_url text
  default 'https://wzrbiochvwimmvmwiilx.supabase.co/functions/v1/send-push';
update app_private.config set push_url = 'https://wzrbiochvwimmvmwiilx.supabase.co/functions/v1/send-push' where push_url is null;

-- ---------------------------------------------------------------------
-- B3. Helper functions
-- ---------------------------------------------------------------------
create or replace function public.staff_role_of(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select role from public.staff_roles where user_id = p_user;
$$;

-- Owner or an admin the owner made.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_owner() or (public.is_approved() and coalesce(public.staff_role_of(auth.uid()) = 'admin', false));
$$;

-- Owner, admins and moderators (can remove posts/comments/stories).
create or replace function public.is_moderator()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (public.is_approved() and coalesce(public.staff_role_of(auth.uid()) = 'moderator', false));
$$;

create or replace function public.has_relation(p_owner uuid, p_target uuid, p_kind text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_relations where owner_id = p_owner and target_id = p_target and kind = p_kind);
$$;

-- Either person blocked the other.
create or replace function public.is_blocked_pair(p_other uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_relations
                  where kind = 'block'
                    and ((owner_id = auth.uid() and target_id = p_other) or (owner_id = p_other and target_id = auth.uid())));
$$;

create or replace function public.follows_me(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.follows where follower_id = p_user and followee_id = auth.uid() and status = 'accepted');
$$;
create or replace function public.i_follow(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.follows where follower_id = auth.uid() and followee_id = p_user and status = 'accepted');
$$;

-- Can I see this person's posts and stories? (myself, or: approved, not blocked, and
-- their account is public, or I'm an accepted follower, or I'm staff)
create or replace function public.can_see_user(p_author uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_author = auth.uid()
      or (public.is_approved()
          and not public.is_blocked_pair(p_author)
          and (not coalesce((select is_private from public.profiles where id = p_author), false)
               or public.i_follow(p_author)
               or public.is_moderator()));             -- staff can see private accounts (for reports), never past a block
$$;

create or replace function public.setting_of(p_user uuid, p_key text)
returns text language sql stable security definer set search_path = '' as $$
  select case p_key
           when 'who_can_message' then coalesce((select who_can_message from public.user_settings where user_id = p_user), 'everyone')
           when 'story_replies'   then coalesce((select story_replies   from public.user_settings where user_id = p_user), 'everyone')
           when 'who_can_tag'     then coalesce((select who_can_tag     from public.user_settings where user_id = p_user), 'everyone')
           when 'allow_reshare'   then coalesce((select allow_reshare::text from public.user_settings where user_id = p_user), 'true')
         end;
$$;

-- Helpers that read directly (so the stories and highlights rules never loop into each other).
create or replace function public.story_in_highlight(p_story uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.highlight_items where story_id = p_story);
$$;
create or replace function public.is_my_story(p_story uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.stories where id = p_story and author_id = auth.uid());
$$;
create or replace function public.highlight_owner(p_highlight uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select user_id from public.highlights where id = p_highlight;
$$;

create or replace function public.is_album_member(p_album uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_approved() and exists (select 1 from public.album_members where album_id = p_album and user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------
-- B4. Row Level Security for new tables + updated rules on old ones
-- ---------------------------------------------------------------------
alter table public.staff_roles        enable row level security;
alter table public.follows            enable row level security;
alter table public.user_relations     enable row level security;
alter table public.user_settings      enable row level security;
alter table public.saves              enable row level security;
alter table public.comment_likes      enable row level security;
alter table public.post_tags          enable row level security;
alter table public.albums             enable row level security;
alter table public.album_members      enable row level security;
alter table public.album_photos       enable row level security;
alter table public.highlights         enable row level security;
alter table public.highlight_items    enable row level security;
alter table public.notes              enable row level security;
alter table public.message_secrets    enable row level security;
alter table public.message_views      enable row level security;
alter table public.polls              enable row level security;
alter table public.poll_votes         enable row level security;
alter table public.conversation_pins  enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.reports            enable row level security;

-- staff roles: owner/admins can read; only the owner changes them (through a function)
drop policy if exists "staff read" on public.staff_roles;
create policy "staff read" on public.staff_roles for select to authenticated using (public.is_admin() or user_id = auth.uid());

-- profiles: blocked people disappear from each other
drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = auth.uid()
         or (status = 'approved' and public.is_approved() and not public.is_blocked_pair(id))
         or public.is_admin());

-- posts: privacy, blocks and archive
drop policy if exists "posts read" on public.posts;
create policy "posts read" on public.posts for select to authenticated
  using (public.is_approved() and public.can_see_user(author_id)
         and (archived_at is null or author_id = auth.uid() or public.is_moderator()));
drop policy if exists "posts insert" on public.posts;
create policy "posts insert" on public.posts for insert to authenticated
  with check (public.is_approved() and author_id = auth.uid());
drop policy if exists "posts delete" on public.posts;
create policy "posts delete" on public.posts for delete to authenticated
  using ((author_id = auth.uid() and public.is_approved()) or public.is_moderator());

-- media rows follow their post
drop policy if exists "post images read" on public.post_images;
create policy "post images read" on public.post_images for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "post images insert" on public.post_images;
create policy "post images insert" on public.post_images for insert to authenticated
  with check (public.is_approved()
              and public.own_path(path, 'posts') and public.own_path(thumb_path, 'posts') and public.own_path(poster_path, 'posts')
              and exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

drop policy if exists "likes read" on public.likes;
create policy "likes read" on public.likes for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id) and not public.is_blocked_pair(user_id));
drop policy if exists "likes insert" on public.likes;
create policy "likes insert" on public.likes for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));

-- comments: hidden from blocked people; a restricted person's comments only show to them and the post author
drop policy if exists "comments read" on public.comments;
create policy "comments read" on public.comments for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id)
         and not public.is_blocked_pair(author_id)
         and (author_id = auth.uid()
              or (select p.author_id from public.posts p where p.id = post_id) = auth.uid()
              or not public.has_relation((select p.author_id from public.posts p where p.id = post_id), author_id, 'restrict')));
drop policy if exists "comments insert" on public.comments;
create policy "comments insert" on public.comments for insert to authenticated
  with check (public.is_approved() and author_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "comments delete" on public.comments;
create policy "comments delete" on public.comments for delete to authenticated
  using (author_id = auth.uid() or public.is_moderator()
         or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

-- stories: privacy, blocks, close friends, highlights keep old stories
drop policy if exists "stories read" on public.stories;
create policy "stories read" on public.stories for select to authenticated
  using (public.is_approved() and public.can_see_user(author_id)
         and (expires_at > now() or author_id = auth.uid()
              or public.story_in_highlight(id))
         and (audience = 'all' or author_id = auth.uid() or public.is_moderator()
              or public.has_relation(author_id, auth.uid(), 'close_friend')));
drop policy if exists "stories delete" on public.stories;
create policy "stories delete" on public.stories for delete to authenticated
  using (author_id = auth.uid() or public.is_moderator());
drop policy if exists "story views insert" on public.story_views;
create policy "story views insert" on public.story_views for insert to authenticated
  with check (viewer_id = auth.uid() and public.is_approved()
              and exists (select 1 from public.stories s where s.id = story_id));

-- follows
drop policy if exists "follows read" on public.follows;
create policy "follows read" on public.follows for select to authenticated
  using (public.is_approved() and (follower_id = auth.uid() or followee_id = auth.uid()
         or (status = 'accepted' and not public.is_blocked_pair(follower_id) and not public.is_blocked_pair(followee_id))));
drop policy if exists "follows delete" on public.follows;
create policy "follows delete" on public.follows for delete to authenticated
  using (follower_id = auth.uid() or followee_id = auth.uid());

-- my lists, my settings, my saves, my push subscriptions: only mine
drop policy if exists "relations own" on public.user_relations;
create policy "relations own" on public.user_relations for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid() and public.is_approved());
drop policy if exists "settings own" on public.user_settings;
create policy "settings own" on public.user_settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "saves own" on public.saves;
create policy "saves own" on public.saves for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "push own" on public.push_subscriptions;
create policy "push own" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- comment likes
drop policy if exists "comment likes read" on public.comment_likes;
create policy "comment likes read" on public.comment_likes for select to authenticated
  using (exists (select 1 from public.comments c where c.id = comment_id));
drop policy if exists "comment likes insert" on public.comment_likes;
create policy "comment likes insert" on public.comment_likes for insert to authenticated
  with check (user_id = auth.uid() and public.is_approved() and exists (select 1 from public.comments c where c.id = comment_id));
drop policy if exists "comment likes delete" on public.comment_likes;
create policy "comment likes delete" on public.comment_likes for delete to authenticated using (user_id = auth.uid());

-- tags (added through create_post / add_post_tags; removable by the post author or the tagged person)
drop policy if exists "tags read" on public.post_tags;
create policy "tags read" on public.post_tags for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "tags delete" on public.post_tags;
create policy "tags delete" on public.post_tags for delete to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

-- albums: members only
drop policy if exists "albums read" on public.albums;
create policy "albums read" on public.albums for select to authenticated using (public.is_album_member(id));
drop policy if exists "albums update" on public.albums;
create policy "albums update" on public.albums for update to authenticated
  using (public.is_album_member(id)) with check (public.is_album_member(id));
drop policy if exists "album members read" on public.album_members;
create policy "album members read" on public.album_members for select to authenticated using (public.is_album_member(album_id));
drop policy if exists "album photos read" on public.album_photos;
create policy "album photos read" on public.album_photos for select to authenticated using (public.is_album_member(album_id));
drop policy if exists "album photos insert" on public.album_photos;
create policy "album photos insert" on public.album_photos for insert to authenticated
  with check (public.is_album_member(album_id) and added_by = auth.uid()
              and path like 'albums/' || album_id::text || '/' || auth.uid()::text || '/%'
              and (thumb_path is null or thumb_path like 'albums/' || album_id::text || '/' || auth.uid()::text || '/%'));
drop policy if exists "album photos delete" on public.album_photos;
create policy "album photos delete" on public.album_photos for delete to authenticated
  using (added_by = auth.uid() or exists (select 1 from public.album_members m where m.album_id = album_photos.album_id and m.user_id = auth.uid() and m.role = 'owner'));

-- highlights
drop policy if exists "highlights read" on public.highlights;
create policy "highlights read" on public.highlights for select to authenticated using (public.can_see_user(user_id));
drop policy if exists "highlights own" on public.highlights;
create policy "highlights own" on public.highlights for insert to authenticated with check (user_id = auth.uid() and public.is_approved());
drop policy if exists "highlights update" on public.highlights;
create policy "highlights update" on public.highlights for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "highlights delete" on public.highlights;
create policy "highlights delete" on public.highlights for delete to authenticated using (user_id = auth.uid() or public.is_moderator());
drop policy if exists "highlight items read" on public.highlight_items;
create policy "highlight items read" on public.highlight_items for select to authenticated
  using (public.can_see_user(public.highlight_owner(highlight_id)));
drop policy if exists "highlight items insert" on public.highlight_items;
create policy "highlight items insert" on public.highlight_items for insert to authenticated
  with check (public.highlight_owner(highlight_id) = auth.uid() and public.is_my_story(story_id));
drop policy if exists "highlight items delete" on public.highlight_items;
create policy "highlight items delete" on public.highlight_items for delete to authenticated
  using (public.highlight_owner(highlight_id) = auth.uid());

-- notes
drop policy if exists "notes read" on public.notes;
create policy "notes read" on public.notes for select to authenticated
  using (user_id = auth.uid() or (expires_at > now() and public.is_approved() and not public.is_blocked_pair(user_id)));
drop policy if exists "notes own" on public.notes;
create policy "notes own" on public.notes for insert to authenticated with check (user_id = auth.uid() and public.is_approved());
drop policy if exists "notes update" on public.notes;
create policy "notes update" on public.notes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "notes delete" on public.notes;
create policy "notes delete" on public.notes for delete to authenticated using (user_id = auth.uid());

-- chat extras: members of the chat only
drop policy if exists "message views read" on public.message_views;
create policy "message views read" on public.message_views for select to authenticated
  using (exists (select 1 from public.messages m where m.id = message_id));
drop policy if exists "polls read" on public.polls;
create policy "polls read" on public.polls for select to authenticated using (public.is_conv_member(conversation_id));
drop policy if exists "poll votes read" on public.poll_votes;
create policy "poll votes read" on public.poll_votes for select to authenticated using (public.is_conv_member(conversation_id));
drop policy if exists "pins read" on public.conversation_pins;
create policy "pins read" on public.conversation_pins for select to authenticated using (public.is_conv_member(conversation_id));

-- reports: you can file one and see your own; admins see all and resolve them
drop policy if exists "reports insert" on public.reports;
create policy "reports insert" on public.reports for insert to authenticated
  with check (reporter_id = auth.uid() and status = 'open' and handled_by is null);
drop policy if exists "reports read" on public.reports;
create policy "reports read" on public.reports for select to authenticated using (reporter_id = auth.uid() or public.is_admin());
drop policy if exists "reports update" on public.reports;
create policy "reports update" on public.reports for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- messages: a declined request can't be written into by the person who declined it
drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid() and deleted_at is null and not view_once and kind = 'text'
    and public.is_conv_member(conversation_id)
    and (image_path  is null or image_path  like 'chat/' || conversation_id::text || '/' || auth.uid()::text || '/%')
    and (image_thumb is null or image_thumb like 'chat/' || conversation_id::text || '/' || auth.uid()::text || '/%')
    and (audio_path  is null or audio_path  like 'chat/' || conversation_id::text || '/' || auth.uid()::text || '/%')
    and (shared_post_id is null or exists (select 1 from public.posts p where p.id = shared_post_id)));

-- quiz settings & admin data: admins too (not only the owner)
drop policy if exists "settings owner read" on public.app_settings;
create policy "settings owner read" on public.app_settings for select to authenticated using (public.is_admin());
drop policy if exists "settings owner update" on public.app_settings;
create policy "settings owner update" on public.app_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "requests read" on public.approval_requests;
create policy "requests read" on public.approval_requests for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------
-- B5. Sign-up names from Google; "me"; admin functions for admins
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_name text := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
                               nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
                               nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
                               nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
                               'New friend'), 40);
begin
  insert into public.profiles (id, display_name) values (new.id, v_name) on conflict (id) do nothing;
  insert into public.approval_requests (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end $$;

-- Everything the app needs about me, including which name/logo I see ("brand").
create or replace function public.me()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path,
    'status', p.status, 'role', p.role, 'created_at', p.created_at, 'welcomed_at', p.welcomed_at, 'note', r.note,
    'is_private', p.is_private, 'birthday', p.birthday, 'show_birthday', p.show_birthday,
    'staff_role', case when p.role = 'owner' then 'owner' else (select role from public.staff_roles s where s.user_id = p.id) end,
    'is_admin', p.role = 'owner' or exists (select 1 from public.staff_roles s where s.user_id = p.id and s.role = 'admin'),
    'brand', case when p.status = 'approved' and p.role in ('owner', 'partner') then 'olh' else 'orbi' end)
  from public.profiles p left join public.approval_requests r on r.user_id = p.id
  where p.id = auth.uid();
$$;

create or replace function public.assert_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;

-- Admins (not only the owner) can now use these.
create or replace function public.admin_list_members()
returns table (id uuid, display_name text, avatar_path text, bio text, email text,
               status public.member_status, role text, created_at timestamptz, approved_at timestamptz,
               correct_count int, wrong_count int, note text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
    select p.id, p.display_name, p.avatar_path, p.bio, u.email::text, p.status, p.role,
           p.created_at, p.approved_at, coalesce(r.correct_count, 0), coalesce(r.wrong_count, 0), r.note
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.approval_requests r on r.user_id = p.id
     order by (p.status = 'review') desc, (p.status = 'pending') desc, p.created_at desc;
end $$;

create or replace function public.admin_set_status(p_user uuid, p_status public.member_status)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if p_user = auth.uid() then raise exception 'You cannot change your own status'; end if;
  if exists (select 1 from public.staff_roles where user_id = p_user and role = 'admin') and not public.is_owner() then
    raise exception 'Only the owner can change an admin';
  end if;
  update public.profiles
     set status      = p_status,
         approved_at = case when p_status = 'approved' then coalesce(approved_at, now()) else approved_at end,
         role        = case when p_status = 'approved' then role else 'friend' end
   where id = p_user and role <> 'owner';
  if not found then raise exception 'Member not found'; end if;
  update public.approval_requests set decided_at = now(), updated_at = now() where user_id = p_user;
  if p_status = 'rejected' then
    delete from public.conversation_members m using public.conversations c
     where c.id = m.conversation_id and c.is_group and m.user_id = p_user;
    delete from public.staff_roles where user_id = p_user;
  end if;
end $$;

create or replace function public.admin_reset_quiz(p_user uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.assert_admin();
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
  perform public.assert_admin();
  return query select q.id, q.question, q.hint, q.active, q.position, q.created_at
                 from public.quiz_questions q order by q.position, q.created_at;
end $$;

create or replace function public.admin_save_question(
  p_id uuid, p_question text, p_answer text, p_hint text default null,
  p_active boolean default true, p_position int default 0)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.assert_admin();
  if char_length(trim(coalesce(p_question, ''))) not between 3 and 200 then
    raise exception 'The question must be 3 to 200 characters';
  end if;
  if char_length(coalesce(p_answer, '')) > 200 then raise exception 'The answer is too long'; end if;
  if p_id is null then
    if public.normalize_answer(p_answer) = '' then raise exception 'An answer is required'; end if;
    insert into public.quiz_questions (question, answer_hash, hint, active, position)
    values (trim(p_question), extensions.crypt(public.normalize_answer(p_answer), extensions.gen_salt('bf', 8)),
            left(nullif(trim(p_hint), ''), 120), coalesce(p_active, true), coalesce(p_position, 0))
    returning id into v_id;
  else
    update public.quiz_questions
       set question    = trim(p_question),
           answer_hash = case when public.normalize_answer(p_answer) = '' then answer_hash
                              else extensions.crypt(public.normalize_answer(p_answer), extensions.gen_salt('bf', 8)) end,
           hint = left(nullif(trim(p_hint), ''), 120), active = coalesce(p_active, active), position = coalesce(p_position, position)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Question not found'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.admin_delete_question(p_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  update public.approval_requests set current_question_id = null where current_question_id = p_id;
  delete from public.quiz_questions where id = p_id;
end $$;

-- Owner only: partner / friend, and staff roles (admin / moderator / none). No notification is sent.
create or replace function public.admin_set_staff_role(p_user uuid, p_role text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.assert_owner();
  if p_user = auth.uid() then raise exception 'You are already the owner'; end if;
  if not exists (select 1 from public.profiles where id = p_user and status = 'approved') then
    raise exception 'Only approved members can get a role';
  end if;
  if p_role is null or p_role = 'none' then
    delete from public.staff_roles where user_id = p_user;
  elsif p_role in ('admin', 'moderator') then
    insert into public.staff_roles (user_id, role, granted_by) values (p_user, p_role, auth.uid())
    on conflict (user_id) do update set role = excluded.role, granted_by = excluded.granted_by, granted_at = now();
  else raise exception 'Unknown role';
  end if;
end $$;

create or replace function public.admin_staff_roles()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return coalesce((select jsonb_object_agg(user_id, role) from public.staff_roles), '{}'::jsonb);
end $$;

create or replace function public.admin_list_reports(p_status text default 'open')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'kind', r.kind, 'details', r.details, 'status', r.status, 'created_at', r.created_at,
      'reporter', jsonb_build_object('id', a.id, 'display_name', a.display_name, 'avatar_path', a.avatar_path),
      'target_user', case when t.id is null then null else jsonb_build_object('id', t.id, 'display_name', t.display_name, 'avatar_path', t.avatar_path) end,
      'target_post', r.target_post, 'handled_at', r.handled_at) order by r.created_at desc)
    from public.reports r
    join public.profiles a on a.id = r.reporter_id
    left join public.profiles t on t.id = r.target_user
    where p_status = 'all' or r.status = p_status), '[]'::jsonb);
end $$;

create or replace function public.admin_resolve_report(p_report uuid, p_resolved boolean default true)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  update public.reports set status = case when p_resolved then 'resolved' else 'open' end,
         handled_by = auth.uid(), handled_at = now() where id = p_report;
end $$;

-- Tell owner + admins about a new report (in-app).
create or replace function public.on_report_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, actor_id, type, body)
  select p.id, new.reporter_id, 'report', left(new.details, 120)
    from public.profiles p
   where p.status = 'approved' and p.id <> new.reporter_id
     and (p.role = 'owner' or exists (select 1 from public.staff_roles s where s.user_id = p.id and s.role = 'admin'));
  return new;
end $$;
drop trigger if exists reports_notify on public.reports;
create trigger reports_notify after insert on public.reports for each row execute function public.on_report_insert();

-- ---------------------------------------------------------------------
-- B6. Follows
-- ---------------------------------------------------------------------
create or replace function public.follow_user(p_user uuid)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v_status text;
begin
  if not public.is_approved() then raise exception 'Not approved' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'You cannot follow yourself'; end if;
  if public.is_blocked_pair(p_user) or not exists (select 1 from public.profiles where id = p_user and status = 'approved') then
    raise exception 'That member is not available';
  end if;
  v_status := case when (select is_private from public.profiles where id = p_user) then 'pending' else 'accepted' end;
  insert into public.follows (follower_id, followee_id, status) values (auth.uid(), p_user, v_status)
  on conflict (follower_id, followee_id) do nothing;
  if found then
    insert into public.notifications (user_id, actor_id, type)
    values (p_user, auth.uid(), case when v_status = 'pending' then 'follow_request' else 'follow' end);
  else
    select status into v_status from public.follows where follower_id = auth.uid() and followee_id = p_user;
  end if;
  return v_status;
end $$;

create or replace function public.unfollow_user(p_user uuid)
returns void language sql volatile security definer set search_path = '' as $$
  delete from public.follows where follower_id = auth.uid() and followee_id = p_user;
$$;

-- Accept or decline someone who asked to follow my private account.
create or replace function public.respond_follow(p_follower uuid, p_accept boolean)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_accept then
    update public.follows set status = 'accepted' where follower_id = p_follower and followee_id = auth.uid() and status = 'pending';
    if found then
      update public.notifications set type = 'follow', read_at = now()
       where user_id = auth.uid() and actor_id = p_follower and type = 'follow_request';
    end if;
  else
    delete from public.follows where follower_id = p_follower and followee_id = auth.uid() and status = 'pending';
    delete from public.notifications where user_id = auth.uid() and actor_id = p_follower and type = 'follow_request';
  end if;
end $$;

-- Remove a follower from my list.
create or replace function public.remove_follower(p_follower uuid)
returns void language sql volatile security definer set search_path = '' as $$
  delete from public.follows where follower_id = p_follower and followee_id = auth.uid();
$$;

-- When an account becomes public, pending requests are accepted.
create or replace function public.on_privacy_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.is_private and not new.is_private then
    update public.follows set status = 'accepted' where followee_id = new.id and status = 'pending';
  end if;
  return new;
end $$;
drop trigger if exists profiles_privacy_change on public.profiles;
create trigger profiles_privacy_change after update of is_private on public.profiles
  for each row execute function public.on_privacy_change();

-- Lists of followers / following (respecting privacy and blocks).
create or replace function public.follow_list(p_user uuid, p_kind text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'bio', p.bio,
           'i_follow', public.i_follow(p.id), 'status', f.status) order by f.created_at desc), '[]'::jsonb)
    from public.follows f
    join public.profiles p on p.id = case when p_kind = 'followers' then f.follower_id else f.followee_id end
   where (case when p_kind = 'followers' then f.followee_id else f.follower_id end) = p_user
     and (f.status = 'accepted' or p_user = auth.uid())
     and public.can_see_user(p_user);
$$;

-- Blocking someone also removes follows both ways.
create or replace function public.on_block_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'block' then
    delete from public.follows
     where (follower_id = new.owner_id and followee_id = new.target_id) or (follower_id = new.target_id and followee_id = new.owner_id);
    delete from public.user_relations where owner_id = new.owner_id and target_id = new.target_id and kind = 'close_friend';
  end if;
  return new;
end $$;
drop trigger if exists user_relations_block on public.user_relations;
create trigger user_relations_block after insert on public.user_relations for each row execute function public.on_block_insert();

-- ---------------------------------------------------------------------
-- B7. Posts: create (photos/videos, tags), reshare, archive, save, feed, explore, memories
-- ---------------------------------------------------------------------
-- Adds people tags to my post, respecting each person's "who can tag me" setting.
create or replace function public.add_post_tags(p_post uuid, p_tags jsonb)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare t jsonb; v_user uuid; v_rule text; v_n int := 0;
begin
  if not exists (select 1 from public.posts where id = p_post and author_id = auth.uid()) then
    raise exception 'You can only tag people in your own posts';
  end if;
  for t in select * from jsonb_array_elements(coalesce(p_tags, '[]'::jsonb)) loop
    v_user := public.try_uuid(t ->> 'user_id');
    continue when v_user is null or v_user = auth.uid();
    continue when not exists (select 1 from public.profiles where id = v_user and status = 'approved');
    continue when exists (select 1 from public.user_relations where kind = 'block'
                           and ((owner_id = auth.uid() and target_id = v_user) or (owner_id = v_user and target_id = auth.uid())));
    v_rule := public.setting_of(v_user, 'who_can_tag');
    continue when v_rule = 'nobody';
    continue when v_rule = 'following' and not exists (select 1 from public.follows where follower_id = v_user and followee_id = auth.uid() and status = 'accepted');
    insert into public.post_tags (post_id, user_id, media_index, x, y)
    values (p_post, v_user, least(greatest(coalesce((t ->> 'media_index')::int, 0), 0), 9),
            least(greatest(coalesce((t ->> 'x')::real, 0.5), 0), 1), least(greatest(coalesce((t ->> 'y')::real, 0.5), 0), 1))
    on conflict do nothing;
    if found then
      v_n := v_n + 1;
      insert into public.notifications (user_id, actor_id, type, post_id) values (v_user, auth.uid(), 'tag', p_post);
    end if;
  end loop;
  return v_n;
end $$;

-- Creates a post with its photos/videos in ONE step (all or nothing) and returns it as the feed shows it.
-- p_media: [{path, thumb_path, blur, width, height, media_type, duration, poster_path}]
create or replace function public.create_post(p_caption text, p_media jsonb, p_kind text default 'post', p_tags jsonb default '[]')
returns uuid language plpgsql volatile security invoker set search_path = '' as $$
declare v_id uuid; m jsonb; i int := 0;
begin
  if not public.is_approved() then raise exception 'Your account is not approved yet' using errcode = '42501'; end if;
  if jsonb_typeof(p_media) <> 'array' or jsonb_array_length(p_media) = 0 then raise exception 'Add at least one photo or video'; end if;
  if jsonb_array_length(p_media) > 10 then raise exception 'A post can have up to 10 photos or videos'; end if;
  if coalesce(p_kind, 'post') not in ('post', 'reel') then raise exception 'Unknown post type'; end if;
  insert into public.posts (author_id, caption, kind) values (auth.uid(), trim(coalesce(p_caption, '')), coalesce(p_kind, 'post'))
  returning id into v_id;
  for m in select * from jsonb_array_elements(p_media) loop
    insert into public.post_images (post_id, path, thumb_path, blur, width, height, position, media_type, duration, poster_path)
    values (v_id, m ->> 'path', m ->> 'thumb_path', m ->> 'blur', (m ->> 'width')::int, (m ->> 'height')::int, i,
            coalesce(m ->> 'media_type', 'image'), (m ->> 'duration')::real, m ->> 'poster_path');
    i := i + 1;
  end loop;
  if jsonb_typeof(p_tags) = 'array' and jsonb_array_length(p_tags) > 0 then perform public.add_post_tags(v_id, p_tags); end if;
  return v_id;
end $$;

-- Reshare someone's post into my feed (if they allow it).
create or replace function public.reshare_post(p_post uuid, p_caption text default '')
returns uuid language plpgsql volatile security invoker set search_path = '' as $$
declare v_orig public.posts; v_id uuid;
begin
  select * into v_orig from public.posts where id = p_post;          -- RLS: must be able to see it
  if not found then raise exception 'Post not found'; end if;
  if v_orig.reshare_of is not null then v_orig.id := v_orig.reshare_of; v_orig.author_id := (select author_id from public.posts where id = v_orig.reshare_of); end if;
  if v_orig.author_id = auth.uid() then raise exception 'This is already your post'; end if;
  if public.setting_of(v_orig.author_id, 'allow_reshare') = 'false' then raise exception 'This person turned off resharing'; end if;
  insert into public.posts (author_id, caption, reshare_of) values (auth.uid(), trim(coalesce(p_caption, '')), v_orig.id) returning id into v_id;
  return v_id;
end $$;

create or replace function public.set_post_archived(p_post uuid, p_archived boolean)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.posts set archived_at = case when p_archived then now() else null end where id = p_post and author_id = auth.uid();
  if not found then raise exception 'You can only archive your own posts'; end if;
end $$;

-- One post as the app shows it (used by the feed functions below).
create or replace function public.post_json(p public.posts)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'caption', p.caption, 'created_at', p.created_at, 'edited_at', p.edited_at, 'author_id', p.author_id,
    'kind', p.kind, 'archived_at', p.archived_at, 'reshare_of', p.reshare_of,
    'author', (select jsonb_build_object('id', a.id, 'display_name', a.display_name, 'avatar_path', a.avatar_path)
                 from public.profiles a where a.id = p.author_id),
    'images', coalesce((select jsonb_agg(jsonb_build_object(
                  'path', i.path, 'thumb_path', i.thumb_path, 'blur', i.blur, 'width', i.width, 'height', i.height,
                  'media_type', i.media_type, 'duration', i.duration, 'poster_path', i.poster_path) order by i.position)
                from public.post_images i where i.post_id = p.id), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(jsonb_build_object('user_id', t.user_id, 'display_name', tp.display_name,
                  'media_index', t.media_index, 'x', t.x, 'y', t.y))
                from public.post_tags t join public.profiles tp on tp.id = t.user_id where t.post_id = p.id), '[]'::jsonb),
    'like_count', (select count(*) from public.likes l where l.post_id = p.id)::int,
    'comment_count', (select count(*) from public.comments c where c.post_id = p.id)::int,
    'liked', exists (select 1 from public.likes l where l.post_id = p.id and l.user_id = auth.uid()),
    'saved', exists (select 1 from public.saves s where s.post_id = p.id and s.user_id = auth.uid()),
    'allow_reshare', public.setting_of(p.author_id, 'allow_reshare') <> 'false');
$$;

-- The feed (replaces the old version; same name, more options).
--   home feed: p_author/p_post/p_mode empty. Profile: p_author. One post: p_post.
--   p_mode: 'reels' | 'saved' | 'archive'   (tagged posts: tagged_posts())
drop function if exists public.feed(int, timestamptz, uuid, uuid, uuid);
create or replace function public.feed(
  p_limit int default 8, p_before timestamptz default null, p_before_id uuid default null,
  p_author uuid default null, p_post uuid default null, p_mode text default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(x.j order by x.created_at desc, x.id desc), '[]'::jsonb)
  from (
    select p.created_at, p.id,
           public.post_json(p) || jsonb_build_object('original',
             case when p.reshare_of is null then null
                  else (select public.post_json(o) from public.posts o where o.id = p.reshare_of) end) as j
      from public.posts p
     where (p_before is null or (p.created_at, p.id) < (p_before, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
       and (p_post is null or p.id = p_post)
       and (p_author is null or p.author_id = p_author)
       and (case coalesce(p_mode, '')
              when 'archive' then p.archived_at is not null and p.author_id = auth.uid()
              when 'saved'   then p.archived_at is null and exists (select 1 from public.saves s where s.post_id = p.id and s.user_id = auth.uid())
              when 'reels'   then p.archived_at is null and p.kind = 'reel'
              else p.archived_at is null or p.id = p_post end)
       -- muted people stay out of the home feed (you can still open their profile)
       and (p_author is not null or p_post is not null or p_mode is not null
            or not public.has_relation(auth.uid(), p.author_id, 'mute'))
       and (p.reshare_of is null or exists (select 1 from public.posts o where o.id = p.reshare_of))
     order by p.created_at desc, p.id desc
     limit least(greatest(coalesce(p_limit, 8), 1), 60)
  ) x;
$$;

-- Tagged posts are listed by the tagged person, not the author: small wrapper.
create or replace function public.tagged_posts(p_user uuid, p_limit int default 24, p_before timestamptz default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(public.post_json(p) order by p.created_at desc), '[]'::jsonb)
  from (select p.* from public.posts p
         where p.archived_at is null and exists (select 1 from public.post_tags t where t.post_id = p.id and t.user_id = p_user)
           and (p_before is null or p.created_at < p_before)
         order by p.created_at desc limit least(greatest(p_limit, 1), 60)) p;
$$;

-- Explore: popular recent posts from other people + a few members.
create or replace function public.explore(p_limit int default 30, p_offset int default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(x.j order by x.score desc), '[]'::jsonb)
  from (
    select public.post_json(p) as j,
           ((select count(*) from public.likes l where l.post_id = p.id) * 2
            + (select count(*) from public.comments c where c.post_id = p.id) * 3 + 1)
           / power(extract(epoch from (now() - p.created_at)) / 3600 + 2, 0.8) as score
      from public.posts p
     where p.author_id <> auth.uid() and p.archived_at is null and p.reshare_of is null
       and exists (select 1 from public.post_images i where i.post_id = p.id)
       and not public.has_relation(auth.uid(), p.author_id, 'mute')
     order by score desc
     limit least(greatest(coalesce(p_limit, 30), 1), 60) offset greatest(coalesce(p_offset, 0), 0)
  ) x;
$$;

-- "On this day": my posts (and posts I'm tagged in) from this date in earlier years.
create or replace function public.on_this_day(p_month int, p_day int)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(public.post_json(p) order by p.created_at desc), '[]'::jsonb)
  from public.posts p
  where (p.author_id = auth.uid() or exists (select 1 from public.post_tags t where t.post_id = p.id and t.user_id = auth.uid()))
    and p.reshare_of is null
    and extract(month from p.created_at) = p_month and extract(day from p.created_at) = p_day
    and extract(year from p.created_at) < extract(year from now());
$$;

-- Birthdays today (the app passes its own local date).
create or replace function public.todays_birthdays(p_month int, p_day int)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'display_name', p.display_name, 'avatar_path', p.avatar_path)), '[]'::jsonb)
  from public.profiles p
  where p.status = 'approved' and p.birthday is not null and (p.show_birthday or p.id = auth.uid())
    and extract(month from p.birthday) = p_month and extract(day from p.birthday) = p_day;
$$;

-- Profile with counts and my relation to them.
create or replace function public.member_profile(p_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
           'id', p.id, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'bio', p.bio,
           'role', p.role, 'created_at', p.created_at, 'is_private', p.is_private,
           'birthday', case when p.show_birthday or p.id = auth.uid() then p.birthday end,
           'post_count', (select count(*) from public.posts x where x.author_id = p.id and x.archived_at is null),
           'followers', (select count(*) from public.follows f where f.followee_id = p.id and f.status = 'accepted'),
           'following', (select count(*) from public.follows f where f.follower_id = p.id and f.status = 'accepted'),
           'follow_status', (select status from public.follows f where f.follower_id = auth.uid() and f.followee_id = p.id),
           'follows_me', public.follows_me(p.id),
           'can_view', public.can_see_user(p.id),
           'is_close_friend', public.has_relation(auth.uid(), p.id, 'close_friend'),
           'is_muted', public.has_relation(auth.uid(), p.id, 'mute'),
           'is_restricted', public.has_relation(auth.uid(), p.id, 'restrict'),
           'is_blocked', public.has_relation(auth.uid(), p.id, 'block'))
    from public.profiles p
   where p.id = p_id;
$$;

-- Comments with like counts (replaces the old version).
create or replace function public.post_comments(p_post uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]'::jsonb)
  from (
    select c.id, c.post_id, c.parent_id, c.body, c.created_at, c.edited_at, c.author_id,
           jsonb_build_object('id', a.id, 'display_name', a.display_name, 'avatar_path', a.avatar_path) as author,
           (select count(*) from public.comment_likes l where l.comment_id = c.id)::int as like_count,
           exists (select 1 from public.comment_likes l where l.comment_id = c.id and l.user_id = auth.uid()) as liked,
           public.has_relation((select p.author_id from public.posts p where p.id = c.post_id), c.author_id, 'restrict') as restricted
      from public.comments c join public.profiles a on a.id = c.author_id
     where c.post_id = p_post
  ) x;
$$;

create or replace function public.on_comment_like_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_author uuid; v_post uuid;
begin
  select author_id, post_id into v_author, v_post from public.comments where id = new.comment_id;
  if v_author is not null and v_author <> new.user_id and not exists (
       select 1 from public.notifications where user_id = v_author and actor_id = new.user_id and type = 'comment_like' and comment_id = new.comment_id) then
    insert into public.notifications (user_id, actor_id, type, post_id, comment_id) values (v_author, new.user_id, 'comment_like', v_post, new.comment_id);
  end if;
  return new;
end $$;
drop trigger if exists comment_likes_notify on public.comment_likes;
create trigger comment_likes_notify after insert on public.comment_likes for each row execute function public.on_comment_like_insert();

-- Everything I did, newest first.
create or replace function public.my_activity(p_limit int default 80)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
    (select 'like' as kind, l.created_at as at, l.post_id, null::uuid as user_id, null::text as body from public.likes l where l.user_id = auth.uid())
    union all
    (select 'comment', c.created_at, c.post_id, null, c.body from public.comments c where c.author_id = auth.uid())
    union all
    (select 'post', p.created_at, p.id, null, p.caption from public.posts p where p.author_id = auth.uid())
    union all
    (select 'save', s.created_at, s.post_id, null, null from public.saves s where s.user_id = auth.uid())
    union all
    (select 'story', s.created_at, null, null, s.caption from public.stories s where s.author_id = auth.uid())
    union all
    (select 'follow', f.created_at, null, f.followee_id, (select display_name from public.profiles where id = f.followee_id) from public.follows f where f.follower_id = auth.uid())
    union all
    (select 'comment_like', l.created_at, (select post_id from public.comments where id = l.comment_id), null, null from public.comment_likes l where l.user_id = auth.uid())
    order by at desc limit least(greatest(coalesce(p_limit, 80), 1), 300)
  ) x;
$$;


-- ---------------------------------------------------------------------
-- B8. Stories: close friends, highlights, replies
-- ---------------------------------------------------------------------
-- Live stories grouped by person (replaces the old version): blocks, privacy, mutes, close friends.
create or replace function public.story_tray()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.is_me desc, t.all_seen, t.latest desc), '[]'::jsonb)
  from (
    select a.id as author_id, a.display_name, a.avatar_path,
           a.id = auth.uid() as is_me,
           max(s.created_at) as latest,
           bool_or(s.audience = 'close_friends') as has_close_friends,
           case when a.id = auth.uid() then false
                else bool_and(exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid())) end as all_seen,
           jsonb_agg(jsonb_build_object(
             'id', s.id, 'path', s.path, 'thumb_path', s.thumb_path, 'blur', s.blur, 'audience', s.audience,
             'caption', s.caption, 'created_at', s.created_at, 'expires_at', s.expires_at,
             'seen', exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid()),
             'my_reaction', (select v.reaction from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid()),
             'view_count', case when a.id = auth.uid()
                                then (select count(*) from public.story_views v where v.story_id = s.id and v.viewer_id <> auth.uid()) end,
             'reaction_count', case when a.id = auth.uid()
                                then (select count(*) from public.story_views v where v.story_id = s.id and v.reaction is not null) end,
             'replies_allowed', a.id <> auth.uid() and public.setting_of(a.id, 'story_replies') <> 'off')
             order by s.created_at) as stories
      from public.stories s join public.profiles a on a.id = s.author_id
     where s.expires_at > now()
       and (a.id = auth.uid() or not public.has_relation(auth.uid(), a.id, 'mute'))
     group by a.id, a.display_name, a.avatar_path
  ) t;
$$;

-- My expired stories are cleaned up, except the ones saved in a highlight.
create or replace function public.take_my_expired_stories()
returns text[] language sql volatile security definer set search_path = '' as $$
  with gone as (
    delete from public.stories s where s.author_id = auth.uid() and s.expires_at <= now()
       and not exists (select 1 from public.highlight_items hi where hi.story_id = s.id)
    returning path, thumb_path)
  select coalesce(array_agg(p) filter (where p is not null), '{}')
    from gone, lateral unnest(array[gone.path, gone.thumb_path]) as p;
$$;

-- Highlights of a person with their stories.
create or replace function public.user_highlights(p_user uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', h.id, 'title', h.title, 'cover_path', coalesce(h.cover_path, (select s.thumb_path from public.highlight_items hi join public.stories s on s.id = hi.story_id where hi.highlight_id = h.id order by hi.added_at limit 1)),
           'stories', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'path', s.path, 'thumb_path', s.thumb_path, 'blur', s.blur,
                        'caption', s.caption, 'created_at', s.created_at) order by s.created_at)
                      from public.highlight_items hi join public.stories s on s.id = hi.story_id where hi.highlight_id = h.id), '[]'::jsonb))
         order by h.created_at), '[]'::jsonb)
    from public.highlights h where h.user_id = p_user;
$$;

-- My stories (live and old ones still kept) to pick for a highlight.
create or replace function public.my_story_archive()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'path', s.path, 'thumb_path', s.thumb_path, 'blur', s.blur,
           'created_at', s.created_at, 'expires_at', s.expires_at) order by s.created_at desc), '[]'::jsonb)
    from public.stories s where s.author_id = auth.uid();
$$;

-- Reply to a story: goes into a one-to-one chat (if the author allows replies).
create or replace function public.reply_to_story(p_story uuid, p_body text)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare v_author uuid; v_rule text; v_conv uuid;
begin
  select author_id into v_author from public.stories where id = p_story and expires_at > now();
  if v_author is null then raise exception 'This story has ended'; end if;
  if not public.can_see_user(v_author) then raise exception 'Story not found'; end if;
  if v_author = auth.uid() then raise exception 'You cannot reply to your own story'; end if;
  v_rule := public.setting_of(v_author, 'story_replies');
  if v_rule = 'off' then raise exception 'Replies are turned off for this story'; end if;
  if v_rule = 'following' and not exists (select 1 from public.follows where follower_id = v_author and followee_id = auth.uid() and status = 'accepted') then
    raise exception 'Only people they follow can reply';
  end if;
  if char_length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Write a reply'; end if;
  v_conv := public.get_or_create_dm(v_author);
  insert into public.messages (conversation_id, sender_id, body, story_id) values (v_conv, auth.uid(), trim(p_body), p_story);
  return v_conv;
end $$;

-- ---------------------------------------------------------------------
-- B9. Messages: requests, delete chat for me, shared posts, view-once, polls, pins, notes
-- ---------------------------------------------------------------------
-- Opens (or creates) the one-to-one chat. Respects blocks and "who can message me";
-- someone you haven't chatted with (and who doesn't follow... you) lands in your Requests.
create or replace function public.get_or_create_dm(p_other uuid)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_key text; v_id uuid; v_rule text; v_state text;
begin
  if not public.is_approved() then raise exception 'Not approved' using errcode = '42501'; end if;
  if p_other is null or p_other = v_me then raise exception 'Pick someone else to chat with'; end if;
  if not exists (select 1 from public.profiles where id = p_other and status = 'approved') or public.is_blocked_pair(p_other) then
    raise exception 'That member is not available';
  end if;
  v_key := least(v_me::text, p_other::text) || ':' || greatest(v_me::text, p_other::text);
  select id into v_id from public.conversations where dm_key = v_key;
  if v_id is not null and exists (select 1 from public.conversation_members where conversation_id = v_id and user_id = p_other) then
    insert into public.conversation_members (conversation_id, user_id, role) values (v_id, v_me, 'admin') on conflict do nothing;
    return v_id;
  end if;
  v_rule := public.setting_of(p_other, 'who_can_message');
  if v_rule = 'nobody' then raise exception 'This person isn''t accepting new messages'; end if;
  if v_rule = 'following' and not exists (select 1 from public.follows where follower_id = p_other and followee_id = v_me and status = 'accepted') then
    raise exception 'This person only accepts messages from people they follow';
  end if;
  -- New chat: it goes straight to their inbox if they follow me, otherwise to Requests.
  v_state := case when exists (select 1 from public.follows where follower_id = p_other and followee_id = v_me and status = 'accepted')
                  then 'active' else 'request' end;
  if v_id is null then
    insert into public.conversations (is_group, dm_key, created_by) values (false, v_key, v_me)
    on conflict (dm_key) do update set dm_key = excluded.dm_key returning id into v_id;
  end if;
  insert into public.conversation_members (conversation_id, user_id, role, state) values (v_id, v_me, 'admin', 'active') on conflict do nothing;
  insert into public.conversation_members (conversation_id, user_id, role, state) values (v_id, p_other, 'admin', v_state) on conflict do nothing;
  return v_id;
end $$;

-- Replying to a request accepts it.
create or replace function public.messages_accept_on_reply()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.conversation_members set state = 'active'
   where conversation_id = new.conversation_id and user_id = new.sender_id and state = 'request';
  -- a person who declined never sees new messages from that chat
  return new;
end $$;
drop trigger if exists messages_accept_on_reply on public.messages;
create trigger messages_accept_on_reply after insert on public.messages for each row execute function public.messages_accept_on_reply();

-- Blocked people can't send into a one-to-one chat.
create or replace function public.messages_block_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.conversations c where c.id = new.conversation_id and not c.is_group)
     and exists (select 1 from public.conversation_members m where m.conversation_id = new.conversation_id and m.user_id <> new.sender_id
                  and exists (select 1 from public.user_relations r where r.kind = 'block'
                               and ((r.owner_id = m.user_id and r.target_id = new.sender_id) or (r.owner_id = new.sender_id and r.target_id = m.user_id)))) then
    raise exception 'You can''t message this person';
  end if;
  return new;
end $$;
drop trigger if exists messages_block_check on public.messages;
create trigger messages_block_check before insert on public.messages for each row execute function public.messages_block_check();

create or replace function public.accept_request(p_conv uuid)
returns void language sql volatile security definer set search_path = '' as $$
  update public.conversation_members
     set state = 'active', cleared_at = case when state = 'declined' then null else cleared_at end
   where conversation_id = p_conv and user_id = auth.uid() and state in ('request', 'declined');
$$;
create or replace function public.decline_request(p_conv uuid)
returns void language sql volatile security definer set search_path = '' as $$
  update public.conversation_members set state = 'declined', cleared_at = now()
   where conversation_id = p_conv and user_id = auth.uid() and state = 'request';
$$;
-- Delete a whole chat for me (it comes back only if someone writes again).
create or replace function public.clear_conversation(p_conv uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.conversation_members set cleared_at = now(), last_read_at = now()
   where conversation_id = p_conv and user_id = auth.uid();
  if not found then raise exception 'Chat not found'; end if;
  update public.notifications set read_at = now() where user_id = auth.uid() and type = 'message' and conversation_id = p_conv and read_at is null;
end $$;

-- All my chats (replaces the old version): requests flagged, cleared chats hidden, notes of members.
create or replace function public.my_conversations()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.sort_at desc), '[]'::jsonb)
  from (
    select c.id, c.is_group, c.name, c.avatar_path, c.created_by,
           coalesce(c.last_message_at, c.created_at) as sort_at,
           me.last_read_at, me.role as my_role, me.state,
           (select coalesce(jsonb_agg(jsonb_build_object(
                      'id', p.id, 'display_name', p.display_name, 'avatar_path', p.avatar_path,
                      'role', m.role, 'last_read_at', m.last_read_at) order by m.joined_at), '[]'::jsonb)
              from public.conversation_members m join public.profiles p on p.id = m.user_id
             where m.conversation_id = c.id) as members,
           (select to_jsonb(lm) from (
               select id, body, image_path, audio_path, sender_id, created_at, deleted_at, shared_post_id, view_once, kind, story_id
                 from public.messages mm
                where mm.conversation_id = c.id and mm.deleted_at is null and (me.cleared_at is null or mm.created_at > me.cleared_at)
                  and not exists (select 1 from public.message_hidden h where h.user_id = auth.uid() and h.message_id = mm.id)
                order by created_at desc limit 1) lm) as last_message,
           (select count(*) from public.messages mm
             where mm.conversation_id = c.id and mm.created_at > me.last_read_at
               and mm.sender_id <> auth.uid() and mm.deleted_at is null
               and (me.cleared_at is null or mm.created_at > me.cleared_at)
               and not exists (select 1 from public.message_hidden h where h.user_id = auth.uid() and h.message_id = mm.id))::int as unread
      from public.conversations c
      join public.conversation_members me on me.conversation_id = c.id and me.user_id = auth.uid()
     where me.state <> 'declined'
       and (me.cleared_at is null or c.last_message_at > me.cleared_at)
  ) x;
$$;

create or replace function public.unread_summary()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'chats', (select count(*) from public.conversation_members me
               where me.user_id = auth.uid() and me.state = 'active'
                 and exists (select 1 from public.messages m
                              where m.conversation_id = me.conversation_id and m.created_at > me.last_read_at
                                and m.sender_id <> auth.uid() and m.deleted_at is null
                                and (me.cleared_at is null or m.created_at > me.cleared_at)
                                and not exists (select 1 from public.message_hidden h where h.user_id = auth.uid() and h.message_id = m.id))),
    'requests', (select count(*) from public.conversation_members me
                  where me.user_id = auth.uid() and me.state = 'request'
                    and exists (select 1 from public.messages m where m.conversation_id = me.conversation_id and m.deleted_at is null)),
    'notifications', (select count(*) from public.notifications
                       where user_id = auth.uid() and read_at is null and type <> 'message'));
$$;

-- Messages page (replaces the old version): cleared history, shared posts, story replies,
-- view-once (photo path never included), polls and pins.
create or replace function public.chat_messages(p_conv uuid, p_before timestamptz default null, p_limit int default 40)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb)
  from (
    select m.id, m.conversation_id, m.sender_id, m.reply_to, m.created_at, m.deleted_at, m.kind,
           m.body, m.image_path, m.image_thumb, m.image_blur, m.image_w, m.image_h,
           m.audio_path, m.audio_duration, m.audio_peaks, m.view_once, m.shared_post_id, m.story_id,
           coalesce((select jsonb_object_agg(r.user_id, r.emoji) from public.message_reactions r
                      where r.message_id = m.id and r.emoji is not null), '{}'::jsonb) as reactions,
           (select jsonb_build_object('sender_id', q.sender_id, 'body', left(q.body, 140),
                                      'image', q.image_path is not null or q.view_once, 'audio', q.audio_path is not null)
              from public.messages q
             where q.id = m.reply_to and q.deleted_at is null
               and not exists (select 1 from public.message_hidden hq where hq.user_id = auth.uid() and hq.message_id = q.id)) as reply_preview,
           case when m.shared_post_id is null then null
                else coalesce((select public.post_json(p) from public.posts p where p.id = m.shared_post_id), '{"unavailable": true}'::jsonb) end as shared_post,
           case when m.story_id is null then null
                else coalesce((select jsonb_build_object('id', s.id, 'thumb_path', s.thumb_path, 'blur', s.blur, 'author_id', s.author_id)
                                 from public.stories s where s.id = m.story_id), '{"unavailable": true}'::jsonb) end as story,
           case when m.view_once then jsonb_build_object(
                  'opened_by_me', exists (select 1 from public.message_views v where v.message_id = m.id and v.user_id = auth.uid()),
                  'open_count', (select count(*) from public.message_views v where v.message_id = m.id)) end as once,
           case when m.kind = 'poll' then (select jsonb_build_object('id', pl.id, 'question', pl.question, 'options', to_jsonb(pl.options), 'multiple', pl.multiple,
                  'votes', coalesce((select jsonb_agg(jsonb_build_object('user_id', v.user_id, 'option', v.option_index)) from public.poll_votes v where v.poll_id = pl.id), '[]'::jsonb))
                  from public.polls pl where pl.message_id = m.id) end as poll,
           exists (select 1 from public.conversation_pins cp where cp.conversation_id = m.conversation_id and cp.message_id = m.id) as pinned
      from public.messages m
      left join public.conversation_members me on me.conversation_id = m.conversation_id and me.user_id = auth.uid()
     where m.conversation_id = p_conv and m.deleted_at is null
       and (me.cleared_at is null or m.created_at > me.cleared_at)
       and (p_before is null or m.created_at < p_before)
       and not exists (select 1 from public.message_hidden h where h.user_id = auth.uid() and h.message_id = m.id)
     order by m.created_at desc
     limit least(greatest(coalesce(p_limit, 40), 1), 100)
  ) x;
$$;

-- View-once photo: sent through this function so its file path is stored apart.
create or replace function public.send_view_once(p_conv uuid, p_id uuid, p_path text, p_thumb text, p_blur text, p_w int, p_h int, p_reply_to uuid default null)
returns timestamptz language plpgsql volatile security definer set search_path = '' as $$
declare v_at timestamptz; v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  if not public.is_conv_member(p_conv) then raise exception 'Not a member' using errcode = '42501'; end if;
  if p_path not like 'chat/' || p_conv::text || '/' || auth.uid()::text || '/%' then raise exception 'Invalid photo'; end if;
  insert into public.messages (id, conversation_id, sender_id, body, view_once, reply_to)
  values (v_id, p_conv, auth.uid(), '', true, p_reply_to) returning created_at into v_at;
  insert into public.message_secrets (message_id, path, thumb_path, blur, width, height)
  values (v_id, p_path, p_thumb, p_blur, p_w, p_h);
  return v_at;
end $$;

-- Opens a view-once photo ONE time (not for the sender). Returns its path, then never again.
create or replace function public.open_view_once(p_message uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_msg public.messages; v_sec public.message_secrets;
begin
  select * into v_msg from public.messages where id = p_message and view_once and deleted_at is null;
  if v_msg.id is null or not public.is_conv_member(v_msg.conversation_id) then raise exception 'Photo not found'; end if;
  if v_msg.sender_id = auth.uid() then raise exception 'You sent this view-once photo'; end if;
  if exists (select 1 from public.message_views where message_id = p_message and user_id = auth.uid()) then
    raise exception 'You already opened this photo';
  end if;
  insert into public.message_views (message_id, user_id) values (p_message, auth.uid());
  select * into v_sec from public.message_secrets where message_id = p_message;
  return jsonb_build_object('path', v_sec.path, 'thumb_path', v_sec.thumb_path, 'blur', v_sec.blur, 'width', v_sec.width, 'height', v_sec.height);
end $$;

-- Polls (group chats only)
create or replace function public.create_poll(p_conv uuid, p_question text, p_options text[], p_multiple boolean default false)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare v_msg uuid; v_poll uuid; v_opts text[];
begin
  if not public.is_conv_member(p_conv) then raise exception 'Not a member' using errcode = '42501'; end if;
  if not exists (select 1 from public.conversations where id = p_conv and is_group) then raise exception 'Polls are for group chats'; end if;
  select array_agg(left(trim(o), 80)) into v_opts from unnest(p_options) o where char_length(trim(o)) > 0;
  if coalesce(array_length(v_opts, 1), 0) < 2 then raise exception 'Add at least two options'; end if;
  if array_length(v_opts, 1) > 10 then raise exception 'Up to 10 options'; end if;
  insert into public.messages (conversation_id, sender_id, body, kind) values (p_conv, auth.uid(), left(trim(p_question), 200), 'poll') returning id into v_msg;
  insert into public.polls (conversation_id, message_id, question, options, multiple, created_by)
  values (p_conv, v_msg, left(trim(p_question), 200), v_opts, coalesce(p_multiple, false), auth.uid()) returning id into v_poll;
  return v_msg;
end $$;

create or replace function public.vote_poll(p_poll uuid, p_options int[])
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_poll public.polls;
begin
  select * into v_poll from public.polls where id = p_poll;
  if v_poll.id is null or not public.is_conv_member(v_poll.conversation_id) then raise exception 'Poll not found'; end if;
  if not v_poll.multiple and coalesce(array_length(p_options, 1), 0) > 1 then raise exception 'Pick one option'; end if;
  delete from public.poll_votes where poll_id = p_poll and user_id = auth.uid();
  insert into public.poll_votes (poll_id, user_id, option_index, conversation_id)
  select p_poll, auth.uid(), o, v_poll.conversation_id from unnest(coalesce(p_options, '{}')) o
   where o between 0 and array_length(v_poll.options, 1) - 1
  on conflict do nothing;
end $$;

-- Pins (anyone in the chat can pin; at most 5 pinned)
create or replace function public.pin_message(p_message uuid, p_pin boolean)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_conv uuid;
begin
  select conversation_id into v_conv from public.messages where id = p_message and deleted_at is null;
  if v_conv is null or not public.is_conv_member(v_conv) then raise exception 'Message not found'; end if;
  if p_pin then
    if (select count(*) from public.conversation_pins where conversation_id = v_conv) >= 5 then raise exception 'Up to 5 pinned messages'; end if;
    insert into public.conversation_pins (conversation_id, message_id, pinned_by) values (v_conv, p_message, auth.uid()) on conflict do nothing;
  else
    delete from public.conversation_pins where conversation_id = v_conv and message_id = p_message;
  end if;
end $$;

-- Notes above the chat list
create or replace function public.set_note(p_body text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_approved() then raise exception 'Not approved' using errcode = '42501'; end if;
  if p_body is null or char_length(trim(p_body)) = 0 then delete from public.notes where user_id = auth.uid(); return; end if;
  if char_length(trim(p_body)) > 60 then raise exception 'Notes can be up to 60 characters'; end if;
  insert into public.notes (user_id, body, created_at, expires_at) values (auth.uid(), trim(p_body), now(), now() + interval '24 hours')
  on conflict (user_id) do update set body = excluded.body, created_at = now(), expires_at = now() + interval '24 hours';
end $$;

create or replace function public.live_notes()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', n.user_id, 'body', n.body, 'created_at', n.created_at,
           'display_name', p.display_name, 'avatar_path', p.avatar_path, 'is_me', n.user_id = auth.uid())
           order by (n.user_id = auth.uid()) desc, n.created_at desc), '[]'::jsonb)
    from public.notes n join public.profiles p on p.id = n.user_id
   where n.expires_at > now();
$$;

-- The message trigger gives nicer previews for the new message kinds.
create or replace function public.on_message_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_preview text := left(coalesce(nullif(trim(new.body), '') ,
                                        case when new.kind = 'poll' then 'Poll'
                                             when new.view_once then 'View-once photo'
                                             when new.audio_path is not null then 'Voice message'
                                             when new.shared_post_id is not null then 'Shared a post'
                                             else 'Photo' end), 120);
begin
  if new.kind = 'poll' then v_preview := 'Poll: ' || v_preview; end if;
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  update public.conversation_members set last_read_at = greatest(last_read_at, new.created_at)
   where conversation_id = new.conversation_id and user_id = new.sender_id;
  update public.notifications n
     set actor_id = new.sender_id, body = v_preview, count = n.count + 1, created_at = now()
   where n.type = 'message' and n.conversation_id = new.conversation_id and n.read_at is null and n.user_id <> new.sender_id
     and exists (select 1 from public.conversation_members m where m.conversation_id = new.conversation_id and m.user_id = n.user_id and m.state <> 'declined');
  insert into public.notifications (user_id, actor_id, type, conversation_id, body)
  select m.user_id, new.sender_id, 'message', new.conversation_id, v_preview
    from public.conversation_members m
   where m.conversation_id = new.conversation_id and m.user_id <> new.sender_id and m.state <> 'declined'
     and not exists (select 1 from public.notifications n
                      where n.user_id = m.user_id and n.type = 'message' and n.conversation_id = new.conversation_id and n.read_at is null);
  return new;
end $$;

-- ---------------------------------------------------------------------
-- B10. Albums (shared photo albums)
-- ---------------------------------------------------------------------
create or replace function public.create_album(p_title text, p_members uuid[])
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.is_approved() then raise exception 'Not approved' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_title, ''))) not between 1 and 60 then raise exception 'Album name must be 1 to 60 characters'; end if;
  insert into public.albums (title, created_by) values (trim(p_title), auth.uid()) returning id into v_id;
  insert into public.album_members (album_id, user_id, role) values (v_id, auth.uid(), 'owner');
  insert into public.album_members (album_id, user_id)
  select v_id, p.id from public.profiles p where p.id = any (coalesce(p_members, '{}')) and p.status = 'approved' and p.id <> auth.uid()
     and not public.is_blocked_pair(p.id)
  on conflict do nothing;
  return v_id;
end $$;

create or replace function public.album_add_members(p_album uuid, p_members uuid[])
returns int language plpgsql volatile security definer set search_path = '' as $$
declare v_n int;
begin
  if not public.is_album_member(p_album) then raise exception 'Not a member' using errcode = '42501'; end if;
  insert into public.album_members (album_id, user_id)
  select p_album, p.id from public.profiles p where p.id = any (coalesce(p_members, '{}')) and p.status = 'approved'
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.album_leave(p_album uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from public.album_members where album_id = p_album and user_id = auth.uid();
  if not exists (select 1 from public.album_members where album_id = p_album) then
    delete from public.albums where id = p_album;
  elsif not exists (select 1 from public.album_members where album_id = p_album and role = 'owner') then
    update public.album_members set role = 'owner'
     where album_id = p_album and user_id = (select user_id from public.album_members where album_id = p_album order by added_at limit 1);
  end if;
end $$;

create or replace function public.my_albums()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'updated_at', a.updated_at,
           'count', (select count(*) from public.album_photos ph where ph.album_id = a.id),
           'cover', (select jsonb_build_object('path', ph.path, 'thumb_path', ph.thumb_path, 'blur', ph.blur)
                       from public.album_photos ph where ph.album_id = a.id order by ph.created_at desc limit 1),
           'members', (select jsonb_agg(jsonb_build_object('id', p.id, 'display_name', p.display_name, 'avatar_path', p.avatar_path, 'role', m.role))
                         from public.album_members m join public.profiles p on p.id = m.user_id where m.album_id = a.id))
         order by a.updated_at desc), '[]'::jsonb)
    from public.albums a;
$$;

create or replace function public.on_album_photo_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.albums set updated_at = now() where id = new.album_id;
  return new;
end $$;
drop trigger if exists album_photos_touch on public.album_photos;
create trigger album_photos_touch after insert on public.album_photos for each row execute function public.on_album_photo_insert();

-- ---------------------------------------------------------------------
-- B11. Push notifications (web push through the "send-push" Edge Function)
-- ---------------------------------------------------------------------
create or replace function app_private.send_push(p_notification uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cfg app_private.config;
begin
  select * into v_cfg from app_private.config where id;
  if v_cfg.push_url is null or v_cfg.push_url = '' then return; end if;
  if not exists (select 1 from public.push_subscriptions s join public.notifications n on n.user_id = s.user_id where n.id = p_notification) then
    return;          -- nobody to send to: don't call the function at all
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using v_cfg.push_url, jsonb_build_object('notification_id', p_notification),
          jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_cfg.notify_secret);
exception when others then
  raise warning 'Push not sent: %', sqlerrm;
end $$;

create or replace function public.on_notification_push()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or (new.type = 'message' and new.count > old.count and new.read_at is null) then
    perform app_private.send_push(new.id);
  end if;
  return new;
end $$;
drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push after insert or update of count on public.notifications
  for each row execute function public.on_notification_push();

-- ---------------------------------------------------------------------
-- B12. Storage: post videos, albums
-- ---------------------------------------------------------------------
update storage.buckets
   set allowed_mime_types = array['image/webp', 'image/jpeg',
                                  'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/mpeg',
                                  'video/mp4', 'video/webm', 'video/quicktime'],
       file_size_limit = greatest(coalesce(file_size_limit, 0), 52428800)       -- 50 MB (the free-plan maximum per file)
 where id = 'media';

create or replace function public.can_read_media(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_parts text[] := string_to_array(p_name, '/');
begin
  case v_parts[1]
    when 'posts', 'avatars', 'stories' then return public.is_approved();
    when 'chat'   then return public.is_conv_member(public.try_uuid(v_parts[2]));
    when 'us'     then return public.is_us_member();
    when 'albums' then return public.is_album_member(public.try_uuid(v_parts[2]));
    else return false;
  end case;
end $$;

create or replace function public.can_write_media(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := string_to_array(p_name, '/');
  v_me    text   := auth.uid()::text;
  v_image boolean := p_name ~* '\.(webp|jpe?g)$';
  v_audio boolean := p_name ~* '\.(webm|ogg|m4a|mp4|aac|mp3)$';
  v_video boolean := p_name ~* '\.(mp4|webm|mov)$';
begin
  if v_me is null or coalesce(array_length(v_parts, 1), 0) < 3 or not (v_image or v_audio or v_video) then
    return false;
  end if;
  case v_parts[1]
    when 'posts'   then return (v_image or v_video) and public.is_approved() and v_parts[2] = v_me;
    when 'avatars', 'stories' then return v_image and public.is_approved() and v_parts[2] = v_me;
    when 'chat'    then return (v_image or v_audio) and array_length(v_parts, 1) >= 4
                         and public.is_conv_member(public.try_uuid(v_parts[2])) and v_parts[3] = v_me;
    when 'us'      then return v_image and public.is_us_member() and v_parts[2] = v_me;
    when 'albums'  then return v_image and array_length(v_parts, 1) >= 4
                         and public.is_album_member(public.try_uuid(v_parts[2])) and v_parts[3] = v_me;
    else return false;
  end case;
end $$;

-- Moderators can remove files of content they remove.
drop policy if exists "olh media delete" on storage.objects;
create policy "olh media delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media'
         and (owner_id = auth.uid()::text or public.is_moderator()
              or (split_part(name, '/', 1) = 'us' and public.is_us_member())));

-- ---------------------------------------------------------------------
-- B13. Realtime: live polls, pins and follow changes in an open chat
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['poll_votes', 'conversation_pins', 'message_views']
  loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- B14. Grants
-- ---------------------------------------------------------------------
-- B14b. One time only: everyone who is already a member follows everyone else.
-- Until now everybody saw everybody, so nothing changes for existing members
-- (and new chats between them don't land in "Requests"). Done once, so a later
-- re-run never brings back someone's unfollow.
-- ---------------------------------------------------------------------
create table if not exists app_private.migrations (name text primary key, done_at timestamptz not null default now());
do $$
begin
  if not exists (select 1 from app_private.migrations where name = 'orbi_seed_follows') then
    insert into public.follows (follower_id, followee_id, status)
    select a.id, b.id, 'accepted'
      from public.profiles a join public.profiles b on a.id <> b.id
     where a.status = 'approved' and b.status = 'approved'
    on conflict do nothing;
    insert into app_private.migrations (name) values ('orbi_seed_follows');
  end if;
end $$;

-- ---------------------------------------------------------------------
revoke all on public.staff_roles, public.follows, public.user_relations, public.user_settings, public.saves,
  public.comment_likes, public.post_tags, public.albums, public.album_members, public.album_photos,
  public.highlights, public.highlight_items, public.notes, public.message_secrets, public.message_views,
  public.polls, public.poll_votes, public.conversation_pins, public.push_subscriptions, public.reports from anon;

-- changed only through functions
revoke insert, update, delete on public.staff_roles, public.follows, public.post_tags, public.album_members,
  public.message_secrets, public.message_views, public.polls, public.poll_votes, public.conversation_pins, public.notes
  from authenticated;
grant delete on public.follows, public.post_tags, public.notes to authenticated;
revoke all on public.message_secrets from authenticated;
revoke insert, delete on public.albums from authenticated;
revoke update on public.albums from authenticated;
grant update (title) on public.albums to authenticated;
revoke update on public.reports from authenticated;
grant update (status) on public.reports to authenticated;
revoke update on public.album_photos, public.highlight_items from authenticated;
grant update (caption) on public.album_photos to authenticated;
revoke update on public.highlights from authenticated;
grant update (title, cover_path) on public.highlights to authenticated;

-- profiles: users may also change privacy and birthday
grant update (is_private, birthday, show_birthday) on public.profiles to authenticated;
-- posts: archive goes through set_post_archived(); caption stays editable
revoke update on public.posts from authenticated;
grant  update (caption) on public.posts to authenticated;

-- functions: signed-in users only; internal ones nobody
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
revoke execute on function public.on_story_view_insert()         from authenticated;
revoke execute on function public.on_report_insert()             from authenticated;
revoke execute on function public.on_privacy_change()            from authenticated;
revoke execute on function public.on_block_insert()              from authenticated;
revoke execute on function public.on_comment_like_insert()       from authenticated;
revoke execute on function public.messages_accept_on_reply()     from authenticated;
revoke execute on function public.messages_block_check()         from authenticated;
revoke execute on function public.on_album_photo_insert()        from authenticated;
revoke execute on function public.on_notification_push()         from authenticated;
revoke all on all functions in schema app_private from public;

-- =====================================================================
-- B15. Self-check: shows what is set up (read it in the Results panel).
-- =====================================================================
select item, case when ok then '✓ OK' else '✗ MISSING — run this file again and read the error above' end as status
from (values
  ('posts table can be read by members',      exists (select 1 from pg_policies where tablename = 'posts' and policyname = 'posts read')),
  ('post photos can be saved',                exists (select 1 from pg_policies where tablename = 'post_images' and policyname = 'post images insert')),
  ('create_post() function',                  exists (select 1 from pg_proc where proname = 'create_post')),
  ('feed() function',                         exists (select 1 from pg_proc where proname = 'feed')),
  ('storage upload rule',                     exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'olh media upload')),
  ('storage read rule',                       exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'olh media read')),
  ('media bucket is private',                 exists (select 1 from storage.buckets where id = 'media' and not public)),
  ('follows / privacy',                       exists (select 1 from pg_tables where tablename = 'follows')),
  ('message requests',                        exists (select 1 from information_schema.columns where table_name = 'conversation_members' and column_name = 'state')),
  ('push trigger',                            exists (select 1 from pg_trigger where tgname = 'notifications_push')),
  ('reports + admin roles',                   exists (select 1 from pg_tables where tablename = 'staff_roles'))
) as t(item, ok);
