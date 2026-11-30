create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create schema if not exists eldelas_cron;
revoke all on schema eldelas_cron from public;

create or replace function eldelas_cron.tick() returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  for r in
    select id, status_code, content, created
    from net._http_response
    where created > now() - interval '10 minutes'
    order by id
  loop
    perform collector.process_response(r.status_code, r.content, r.created, r.id);
  end loop;

  perform net.http_get(
    url := 'https://gtfsrt.renfe.com/trip_updates.json',
    timeout_milliseconds := 15000
  );
end;
$$;

revoke all on function eldelas_cron.tick() from public;

select cron.unschedule(jobid) from cron.job where jobname in ('eldelas-collector', 'eldelas-cron-cleanup');

select cron.schedule('eldelas-collector', '30 seconds', 'select eldelas_cron.tick()');

select cron.schedule(
  'eldelas-cron-cleanup',
  '0 4 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '2 days'$$
);
