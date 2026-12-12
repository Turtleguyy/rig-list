-- Fix for 20261211000010: lock rig_photo_list_id() down like every other
-- function (no default PUBLIC/anon execute). Signed-in users keep it, since
-- the rig-photos read policy calls it as them.
revoke execute on function public.rig_photo_list_id(text) from public, anon;
grant execute on function public.rig_photo_list_id(text) to authenticated;
