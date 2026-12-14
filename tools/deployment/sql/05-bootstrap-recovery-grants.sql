-- TEMPLATE. CEO break-glass recovery (account.php reset-credentials) for the bootstrap account.
-- Apply AFTER migrate.php apply and 02-table-grants.sql, as the database administrator.
-- reset-credentials runs as tamos_bootstrap and, in one transaction: clears the CEO password hash,
-- ends every session of that user, revokes the user's open tokens and issues a new activation token.
-- 02-table-grants.sql gives tamos_bootstrap SELECT/INSERT only, which is enough for create-ceo but
-- not for these UPDATEs. Column-level, least privilege; no DELETE, no other table, no DDL.
-- tamos_bootstrap stays ACCOUNT LOCK between uses; unlock it only for the recovery itself.
GRANT UPDATE (password_hash, updated_at) ON `tamos`.`users` TO 'tamos_bootstrap'@'127.0.0.1';
GRANT SELECT (user_id, revoked_at), UPDATE (revoked_at) ON `tamos`.`sessions` TO 'tamos_bootstrap'@'127.0.0.1';
GRANT UPDATE (revoked_at) ON `tamos`.`account_tokens` TO 'tamos_bootstrap'@'127.0.0.1';
