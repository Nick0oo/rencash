# PostgreSQL pilot access foundation

This draft requires PostgreSQL, not Supabase. It stores merchants and their memberships independently of the identity engine. It does not implement user provisioning, password verification, session issuance, a web dashboard, or connection credentials.

## Check in a disposable database

Configure `psql` to connect to an empty, isolated test database. Do not aim this command at an existing development or production database.

```sh
psql -X -w -v ON_ERROR_STOP=1 -1 -f db/migrations/001_pilot_access.sql
psql -X -w -v ON_ERROR_STOP=1 -f tests/postgres/pilot-access.test.sql
```

The SQL test rolls back its fixture records. The migration intentionally creates a fresh schema; repeated execution is not a supported migration runner. A server account must be granted the necessary private-schema privileges separately before mounting an API. Do not grant `PUBLIC` or client access to the tables or access lookup.

## Server boundary

Call `rencash.load_access($1)` using the verified server-side identity, not an ID from request JSON. Its JSON matches the session service's access port. A suspended merchant cannot yield an active membership. Return the permission snapshot for the current request only; do not cache it as lasting session authority. Revocation must be reflected by the next lookup.
