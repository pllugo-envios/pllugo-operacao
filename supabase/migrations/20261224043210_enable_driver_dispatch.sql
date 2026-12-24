create or replace function app.dispatch_driver_push()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from app.driver_push_attempts where attempted_at < now() - interval '7 days';
  if not exists (
    select 1 from app.alerts a where a.delivered_at is null and a.read_at is null
      and a.created_at >= now() - interval '24 hours'
      and (a.push_attempted_at is null or a.push_attempted_at < now() - interval '30 minutes')
      and exists (select 1 from app.push_subscriptions s where s.driver_id = a.driver_id)
  ) then return; end if;
  perform net.http_post(
    url := 'https://dfaoyjlzxnbephvcgkfz.supabase.co/functions/v1/push-send',
    headers := jsonb_build_object('content-type', 'application/json',
      'authorization', 'Bearer ' || k.decrypted_secret, 'x-pllugo-dispatch', s.decrypted_secret),
    timeout_milliseconds := 10000
  ) from vault.decrypted_secrets s cross join vault.decrypted_secrets k
  where s.name = 'pllugo_driver_dispatch' and k.name = 'pllugo_driver_gateway_anon';
end;
$$;

select cron.schedule('pllugo-driver-push', '*/2 * * * *', 'select app.dispatch_driver_push()');
select cron.schedule('pllugo-driver-sla', '*/10 * * * *', 'select app.queue_driver_sla_alerts()');
