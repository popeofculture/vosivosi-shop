create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule(
  'vosivosi-expire-checkout-reservations',
  '* * * * *',
  'select private.vosivosi_expire_checkout_reservations();'
);
