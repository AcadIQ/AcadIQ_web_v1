-- =============================================================================
-- Module 1 rules, second step. Run once in the Supabase SQL Editor, after
-- module1.sql. Safe to run again.
--   1. every activity log entry records the client IP and the request reference
--   2. an account with history cannot be deleted
--   3. anyone who is not an admin reads only the items assigned to them
--   4. a password changed anywhere, also directly in Supabase, ends earlier sessions
--   5. a temporary password gives no rights until the person has set their own
-- =============================================================================
BEGIN;

-- 1. The backend sets app.client_ip and app.request_id on each transaction.
CREATE OR REPLACE FUNCTION app.stamp_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_ip      text := nullif(current_setting('app.client_ip', true), '');
    v_request text := nullif(current_setting('app.request_id', true), '');
BEGIN
    IF NEW.ip IS NULL AND v_ip IS NOT NULL THEN
        BEGIN
            NEW.ip := v_ip::inet;
        EXCEPTION WHEN invalid_text_representation THEN
            NEW.ip := NULL;
        END;
    END IF;
    IF v_request IS NOT NULL AND NOT NEW.detail ? 'request_id' THEN
        NEW.detail := NEW.detail || jsonb_build_object('request_id', v_request);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_activity_log_stamp ON public.activity_log;
CREATE TRIGGER trg_activity_log_stamp
    BEFORE INSERT ON public.activity_log
    FOR EACH ROW EXECUTE FUNCTION app.stamp_activity();

-- 2. History: signed in once, did anything, or is named on an item. Failed sign-ins
--    do not count, because anyone can cause those.
CREATE OR REPLACE FUNCTION app.guard_user_delete()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF OLD.last_login_at IS NOT NULL
       OR EXISTS (
           SELECT 1 FROM public.activity_log l
            WHERE l.actor_id = OLD.id
              AND (l.action = 'login.success' OR l.action NOT LIKE 'login.%'))
       OR EXISTS (
           SELECT 1 FROM public.data_items i
            WHERE i.owners @> jsonb_build_array(jsonb_build_object('user_id', OLD.id))
               OR i.owners @> jsonb_build_array(jsonb_build_object('created_by', OLD.id))
               OR i.entries @> jsonb_build_array(jsonb_build_object('submitted_by', OLD.id))
               OR i.entries @> jsonb_build_array(jsonb_build_object('verified_by', OLD.id)))
    THEN
        RAISE EXCEPTION 'This person has history. Disable the account instead.' USING ERRCODE = '23503';
    END IF;
    RETURN OLD;
END;
$$;

-- 3. Admins read every item; others read the items they hold now or from a later date.
DROP POLICY IF EXISTS data_items_ssdf_select ON public.data_items;
CREATE POLICY data_items_ssdf_select ON public.data_items FOR SELECT TO ssdf_app
    USING (
        (SELECT app.current_is_admin())
        OR ((SELECT app.current_is_active_user()) AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(owners) AS a (j)
             WHERE a.j ->> 'user_id' = (SELECT app.current_user_id())::text
               AND a.j ->> 'revoked_at' IS NULL
               AND COALESCE((a.j ->> 'ends_on')::date, 'infinity') >= (SELECT app.today())))
    );

-- 4. Recorded in the log rather than on the user row: the app holds that row locked
--    while it asks Supabase to change a password.
CREATE OR REPLACE FUNCTION app.record_password_change()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    INSERT INTO public.activity_log (actor_id, action, target_type, target_id)
    VALUES (NULL, 'auth.password_changed', 'user', NEW.id::text);
    RETURN NEW;
END;
$$;

-- Created only when missing: dropping a trigger on auth.users needs ownership of that table,
-- which the SQL Editor does not have.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger
                   WHERE tgrelid = 'auth.users'::regclass AND tgname = 'trg_auth_users_password_changed') THEN
        CREATE TRIGGER trg_auth_users_password_changed
            AFTER UPDATE OF encrypted_password ON auth.users
            FOR EACH ROW WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password)
            EXECUTE FUNCTION app.record_password_change();
    END IF;
END $$;

CREATE OR REPLACE FUNCTION app.get_access_state(p_user uuid)
RETURNS TABLE (
    user_exists          boolean,
    active               boolean,
    must_change_password boolean,
    temp_expired         boolean,
    role                 text,
    sessions_valid_after timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT
        u.id IS NOT NULL,
        COALESCE(u.active, false),
        COALESCE(u.must_change_password, false),
        COALESCE(u.must_change_password AND u.temp_password_expires_at <= now(), false),
        CASE WHEN u.is_admin THEN 'admin' WHEN u.id IS NOT NULL THEN 'owner' END,
        -- greatest() skips NULLs.
        greatest(u.sessions_valid_after, (
            SELECT date_trunc('second', max(l.at)) FROM public.activity_log l
             WHERE l.target_type = 'user' AND l.target_id = u.id::text
               AND l.action = 'auth.password_changed'))
    FROM (SELECT 1) AS one
    LEFT JOIN public.users u ON u.id = p_user;
$$;

REVOKE ALL ON FUNCTION app.stamp_activity(), app.record_password_change() FROM PUBLIC, anon, authenticated;

-- 5. The application already refuses; these make the database refuse too.
CREATE OR REPLACE FUNCTION app.current_is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM public.users u
        WHERE u.id = (SELECT app.current_user_id()) AND u.active AND NOT u.must_change_password);
$$;

CREATE OR REPLACE FUNCTION app.current_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM public.users u
        WHERE u.id = (SELECT app.current_user_id()) AND u.active AND u.is_admin AND NOT u.must_change_password);
$$;

CREATE OR REPLACE FUNCTION app.can_edit_item(p_framework text, p_element text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.users u
         WHERE u.id = (SELECT app.current_user_id())
           AND u.active
           AND NOT u.must_change_password
           AND (u.is_admin OR EXISTS (
                   SELECT 1
                     FROM public.data_items i
                     JOIN app.v_assignments a ON a.item_id = i.id
                    WHERE i.framework = p_framework
                      AND i.code = p_element
                      AND i.active
                      AND a.user_id = u.id
                      AND a.revoked_at IS NULL
                      AND a.starts_on <= app.today()
                      AND (a.ends_on IS NULL OR a.ends_on >= app.today())))
    );
$$;

COMMIT;

SELECT 'Module 1 rules are installed' AS result;
