-- Journal reconciliation for the Phase 1 rollback.
--
-- After the paired down-migration (0001_init.down.sql) drops the
-- application tables, the row in Prisma's migration journal still records
-- this migration as successfully applied. Deleting that row restores a
-- consistent "pristine database" state (empty schema, empty journal), so a
-- subsequent `prisma migrate deploy` re-applies the (fixed) migration.
--
-- NOTE: this is deliberately explicit SQL, not an official Prisma command —
-- Prisma 6 has no first-class "unapply". The officially supported
-- alternative is `prisma migrate reset --force` (drop + replay everything).
-- See docs/DATA-MODEL.md, "Migration & rollback procedure".

DELETE FROM "_prisma_migrations"
WHERE migration_name = '20261101185711_init_phase1';
