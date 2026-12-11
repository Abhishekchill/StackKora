-- The last contract that was valid, and the ETag of the file that was last read (which may be a broken one).
-- It is a settings file, not source code. Deleted with the repository row (uninstall).
alter table repositories add column contract_yaml text check (octet_length(contract_yaml) <= 32768);
alter table repositories add column contract_etag text;
