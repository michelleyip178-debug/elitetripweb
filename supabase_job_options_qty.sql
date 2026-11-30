-- Qty for additional options (used by MIDNIGHT SURCHARGE). "amount" stays the line total.
alter table job_options add column if not exists qty numeric;
alter table job_options_nonmaersk add column if not exists qty numeric;
