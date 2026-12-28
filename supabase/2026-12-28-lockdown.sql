-- Run once, after SETUP-ALL-IN-ONE.sql. Re-running setup reopens some of these holes.
begin;
-- Finding 1
revoke insert, update, delete on public.custom_games_public, public.custom_games from anon, authenticated;
alter view public.custom_games_public set (security_invoker = true);
-- Finding 2 (deploy the client change first)
create or replace function public.replace_account_with_code(p_email text, p_code text)
returns boolean language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  target text := lower(trim(coalesce(p_email, '')));
  rec public.account_replacements%rowtype;
  uid uuid;
begin
  update public.account_replacements set attempts = attempts + 1
   where email = target and attempts < 5 and expires_at > now()
  returning * into rec;
  if rec.email is null then return false; end if;
  if rec.code_hash <> extensions.crypt(trim(coalesce(p_code, '')), rec.code_hash) then return false; end if;
  if exists (select 1 from auth.users u join public.profiles p on p.id = u.id
              where lower(u.email) = target and p.role <> 'user') then return false; end if;
  delete from public.account_replacements where email = target;
  for uid in select id from auth.users where lower(email) = target loop
    perform public.purge_account(uid);
  end loop;
  return true;
end $$;
-- Findings 2 and 7: reserved owner name, sign-up brake
create index if not exists profiles_created_idx on public.profiles (created_at);
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  wanted text := coalesce(new.raw_user_meta_data->>'username', 'user' || left(new.id::text, 8));
  by_staff boolean := coalesce(current_setting('app.staff_create', true), '') = 'on';
begin
  if lower(wanted) = lower(public.owner_username()) then raise exception 'That username is reserved.'; end if;
  if not by_staff then
    if coalesce((select value from public.site_flags where key = 'signups_closed'), 'false'::jsonb) = 'true'::jsonb then
      raise exception 'Sign-ups are closed right now. Try again later.';
    end if;
    if (select count(*) from public.profiles where created_at > now() - interval '1 hour') >= 100 then
      raise exception 'Too many new accounts right now. Try again later.';
    end if;
  end if;
  insert into public.profiles (id, username, display_name, role, friend_code)
  values (new.id, wanted, left(coalesce(nullif(new.raw_user_meta_data->>'display_name',''), wanted), 40),
          'user', public.make_friend_code());
  return new;
end $$;
-- Findings 3 and 6: legacy objects
do $$
declare r record;
begin
  for r in select unnest(array['admin_activity_logs','feedback_entries','friend_links','friend_messages',
    'game_catalog_overrides','signin_code_attempts','user_presence','user_profiles','user_save_revisions',
    'user_saves','user_settings','user_staff_roles']) t loop
    if to_regclass('public.' || r.t) is not null then
      execute format('revoke all on public.%I from anon, authenticated', r.t);
    end if;
  end loop;
  for r in select p.oid::regprocedure f from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname = any(array['admin_log_action','admin_set_staff_role_by_email','current_user_staff_role',
    'admin_list_users','admin_list_activity','admin_set_ban','is_admin_email','public_list_online_presence',
    'upsert_my_presence','list_my_friends','resolve_signin_email','consume_signin_code_attempt',
    'upsert_my_user_settings','admin_list_activity_filtered','current_user_is_dev_or_admin',
    'current_user_is_moderator','admin_set_staff_role','admin_get_user_saves','admin_set_user_saves',
    'list_game_visibility_overrides','restore_my_save_revision','remove_friend_link','public_online_user_count',
    'set_game_visibility_override','send_friend_message','admin_list_feedback','admin_delete_account',
    'admin_create_manual_account','prune_user_save_revisions','admin_edit_user_game_save','submit_feedback_entry',
    'list_my_save_revisions','list_my_unread_friend_messages','admin_restore_user_save','upsert_friend_link',
    'user_requires_signin_code','current_user_is_admin','admin_get_user_save_bundle','mark_friend_message_read',
    'public_list_hidden_games']) loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.f);
  end loop;
end $$;
drop trigger if exists archive_user_saves_revision on public.user_saves;
drop policy if exists "Users can upload own friend chat attachments" on storage.objects;
drop policy if exists "Users can update own friend chat attachments" on storage.objects;
-- Finding 4: direct writes
revoke insert, update, delete on public.saves, public.messages, public.playlists, public.playlist_items from anon, authenticated;
revoke insert, update on public.game_saves, public.notifications from anon, authenticated;
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (display_name, bio, accepts_dms, show_activity, avatar_url) on public.profiles to authenticated;
revoke update on public.friendships from anon, authenticated;
drop policy if exists friendships_insert on public.friendships;
create policy friendships_insert on public.friendships for insert to authenticated with check (
  requester = auth.uid() and addressee <> auth.uid() and state = 'pending' and blocked_by is null
  and public.is_active() and not public.blocked_between(auth.uid(), addressee)
  and exists (select 1 from public.profiles p where p.id = addressee and p.state = 'active'));
-- Finding 5: game saves
alter table public.game_saves add column if not exists bytes bigint;
create or replace function public.put_game_save(p_host text, payload jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare
  n int; new_size bigint := octet_length(coalesce(payload, '{}'::jsonb)::text);
  old_size bigint; others bigint; cnt int;
begin
  perform public.require_active();
  if p_host !~ '^[A-Za-z0-9._-]{1,64}$' then raise exception 'Unknown game host.'; end if;
  if new_size > (case when p_host like 'game.%' then 16777216 else 4194304 end) then
    raise exception 'That host''s saves are too large.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 7));
  select coalesce(g.bytes, pg_column_size(g.payload)) into old_size
    from public.game_saves g where g.user_id = auth.uid() and g.host = p_host;
  if old_size is null or new_size > old_size then
    select coalesce(sum(coalesce(g.bytes, pg_column_size(g.payload))), 0), count(*) into others, cnt
      from public.game_saves g where g.user_id = auth.uid() and g.host <> p_host;
    if others + new_size > 67108864 or cnt >= 300 then
      raise exception 'Your cloud saves are full (64 MB in total), so this game was not saved to your account.'; end if;
    if pg_database_size(current_database()) > 6::bigint * 1024 * 1024 * 1024 then
      raise exception 'Cloud saves are paused right now. Your progress is still on this device.'; end if;
  end if;
  n := (select count(*) from jsonb_object_keys(coalesce(payload, '{}'::jsonb)));
  insert into public.game_saves (user_id, host, payload, keys, bytes, updated_at)
  values (auth.uid(), p_host, coalesce(payload, '{}'::jsonb), n, new_size, now())
  on conflict (user_id, host) do update
    set payload = excluded.payload, keys = excluded.keys, bytes = excluded.bytes, updated_at = now();
  return n;
end $$;
-- saves: hard cap on the merged row (sync_save writes through it)
alter table public.saves add constraint saves_size check (octet_length(payload::text) <= 1048576) not valid;
-- Finding 9: text limits and rates
alter table public.feedback add constraint feedback_sizes check
  (length(page) <= 200 and length(game_id) <= 120 and length(agent) <= 300 and length(reply) <= 4000) not valid;
alter table public.reports add constraint reports_target_size check (length(target) <= 200) not valid;
alter table public.support_tickets add constraint tickets_subject_size check (length(subject) <= 200) not valid;
alter table public.support_messages add constraint ticket_body_size check (length(body) <= 5000) not valid;
create or replace function public.throttle_inserts() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int; who text := to_jsonb(new)->>tg_argv[0];
begin
  execute format('select count(*) from public.%I where %I is not distinct from $1::uuid and created_at > now() - interval ''1 hour''',
    tg_table_name, tg_argv[0]) into n using who;
  if n >= tg_argv[1]::int then raise exception 'Too many in the last hour. Try again later.'; end if;
  return new;
end $$;
create trigger feedback_rate before insert on public.feedback for each row execute function public.throttle_inserts('user_id','20');
create trigger reports_rate  before insert on public.reports  for each row execute function public.throttle_inserts('reporter','20');
create trigger tickets_rate  before insert on public.support_tickets for each row execute function public.throttle_inserts('user_id','10');
create trigger ticket_msgs_rate before insert on public.support_messages for each row execute function public.throttle_inserts('sender_id','60');
create trigger attach_rate before insert on public.attachments for each row execute function public.throttle_inserts('uploader','40');
create trigger messages_rate before insert on public.messages for each row execute function public.throttle_inserts('sender','600');
-- Finding 8: storage
drop policy if exists "avatars public read" on storage.objects;
create policy "avatars own read" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);
drop policy if exists "avatars owner write" on storage.objects;
create policy "avatars owner write" on storage.objects for insert to authenticated with check (
  bucket_id = 'avatars' and name ~ ('^' || auth.uid()::text || '/profile\.(png|webp|gif|jpg)$'));
drop policy if exists "avatars owner update" on storage.objects;
create policy "avatars owner update" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1])
  with check (bucket_id = 'avatars' and name ~ ('^' || auth.uid()::text || '/profile\.(png|webp|gif|jpg)$'));
update storage.buckets set file_size_limit = 1024 where id = 'friend-chat-attachments';
-- Finding 12: metadata cap
create or replace function public.cap_user_metadata() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if octet_length(new.raw_user_meta_data::text) > 32768
     and (tg_op = 'INSERT' or new.raw_user_meta_data is distinct from old.raw_user_meta_data) then
    raise exception 'Those settings are too large.';
  end if;
  return new;
end $$;
drop trigger if exists cap_user_metadata on auth.users;
create trigger cap_user_metadata before insert or update on auth.users for each row execute function public.cap_user_metadata();
commit;
begin;
-- Finding 10: login throttle
create index if not exists login_throttle_at_idx on public.login_throttle (at);
create or replace function public.email_for_login(identifier text, pw text)
returns text language plpgsql volatile security definer set search_path = public, auth, extensions as $$
declare
  k text := lower(trim(coalesce(identifier, '')));
  h json := nullif(current_setting('request.headers', true), '')::json;
  ip text := coalesce(h->>'cf-connecting-ip', trim(split_part(h->>'x-forwarded-for', ',', -1)), 'none');
  v_id uuid; v_email text; v_hash text; v_ban boolean; v_why text;
begin
  if k = '' or coalesce(pw, '') = '' or length(k) > 254 or length(pw) > 200 then return null; end if;
  if k like '%@%' then
    select u.id into v_id from auth.users u where lower(u.email) = k limit 1;
  elsif k ~ '^[a-z][a-z0-9_]{2,19}$' then
    select p.id into v_id from public.profiles p where p.username = k::citext;
  end if;
  k := coalesce(v_id::text, k);                 -- email and username share one counter
  delete from public.login_throttle where at < now() - interval '1 day';
  if (select count(*) from public.login_throttle t where t.key = ip || '|' || k and t.at > now() - interval '15 minutes') >= 10
  or (select count(*) from public.login_throttle t where t.key = k and t.at > now() - interval '15 minutes') >= 100 then
    raise exception 'Too many sign-in attempts. Wait a few minutes and try again.';
  end if;
  select u.email, u.encrypted_password, coalesce(p.banned, false), p.ban_reason into v_email, v_hash, v_ban, v_why
    from auth.users u left join public.profiles p on p.id = u.id where u.id = v_id;
  if extensions.crypt(pw, coalesce(v_hash, '$2a$10$abcdefghijklmnopqrstuuKq1d0GZ0p0p0p0p0p0p0p0p0p0p0p0p')) is distinct from v_hash then
    insert into public.login_throttle(key) values (ip || '|' || k), (k);
    return null;
  end if;
  if v_ban then raise exception 'Banned: %', coalesce(nullif(trim(v_why), ''), 'This account has been banned.'); end if;
  return v_email;
end $$;
commit;

begin;
CREATE OR REPLACE FUNCTION public.verify_email_code(code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  uid uuid := auth.uid();
  rec public.email_verifications%rowtype;
begin
  if uid is null then raise exception 'Sign in required.'; end if;

  if (select email_verified from public.profiles where id = uid) then
    return true;
  end if;

  select * into rec from public.email_verifications where user_id = uid;
  if rec.user_id is null then raise exception 'Request a code first.'; end if;
  if now() > rec.expires_at then raise exception 'That code has expired. Request a new one.'; end if;
  if rec.attempts >= 6 then raise exception 'Too many attempts. Request a new code.'; end if;

  update public.email_verifications set attempts = attempts + 1 where user_id = uid;

  if extensions.crypt(trim(coalesce(code, '')), rec.code_hash) = rec.code_hash then
    update public.profiles set email_verified = true where id = uid;
    delete from public.email_verifications where user_id = uid;
    return true;
  end if;

  return false;
end;
$function$
;
commit;
