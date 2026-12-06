-- MAERSK only: midnight surcharge window is 2300 - 0700.
update job_options set note = '2300 - 0700'
where "optionType" ilike 'MIDNIGHT SURCHARGE%' and note ~ '^\s*0000\s*-\s*0600\s*$';

update jobs set details = regexp_replace(details, '0000\s*-\s*0600', '2300 - 0700', 'g')
where "jobType" ilike 'MIDNIGHT SURCHARGE%' and details ~ '0000\s*-\s*0600';
