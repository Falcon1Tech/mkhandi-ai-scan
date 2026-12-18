-- Restore Data API privileges for signed-in users.
-- Row ownership remains enforced by the existing RLS policies on both tables.
grant select, insert, update, delete on table public.mkhandi_saved_signals to authenticated;
grant select, insert, update, delete on table public.mkhandi_saved_signal_events to authenticated;

-- Saved trading signals and their events must not be available to anonymous clients.
revoke all on table public.mkhandi_saved_signals from anon;
revoke all on table public.mkhandi_saved_signal_events from anon;
