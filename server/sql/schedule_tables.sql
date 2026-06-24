-- Corrected schema for the schedule tables, aligned with how server/services/scheduleService.js
-- actually uses them. Changes vs. the original DDL:
--   * generated_schedule_id is now auto-generated (IDENTITY) — the app never supplies it on
--     INSERT, so a plain INTEGER NOT NULL column would make every insert fail.
--   * Dropped the unused "total_credits" column (the code only uses total_credits_of_schedule);
--     the >= 0 CHECK now guards the column that is actually written.
--   * One index per column (removed the duplicate email/crn indexes and the schedule_id index
--     that the composite PK already covers).
--   * fk_items_section uses ON DELETE RESTRICT instead of CASCADE, so reloading course_sections
--     can't silently wipe users' saved schedule items. (course_sections.crn is a PRIMARY KEY,
--     so this FK is valid.)

-- =====================================================================================
-- Option A: fresh create (e.g. a new database)
-- =====================================================================================

CREATE TABLE "generated_schedules" (
    "generated_schedule_id"     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "email"                     VARCHAR(255) NOT NULL,
    "term"                      VARCHAR(255) NOT NULL,
    "saved_name"                VARCHAR(255) NOT NULL,
    "score"                     NUMERIC(6,2) NULL DEFAULT NULL,
    "total_credits_of_schedule" NUMERIC      NOT NULL DEFAULT 0,
    "created_at"                TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fk_schedules_user"
        FOREIGN KEY ("email") REFERENCES "users" ("email")
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT "generated_schedules_credits_check"
        CHECK ("total_credits_of_schedule" >= 0)
);

CREATE INDEX "generated_schedules_email_idx" ON "generated_schedules" ("email");

-- One schedule per (user, term, name). Each term holds its own set of named
-- schedules, and a name is unique within a term so saving by name upserts.
CREATE UNIQUE INDEX "generated_schedules_email_term_name_idx"
    ON "generated_schedules" ("email", "term", "saved_name");

CREATE TABLE "generated_schedule_items" (
    "generated_schedule_id" INTEGER NOT NULL,
    "crn"                   INTEGER NOT NULL,
    PRIMARY KEY ("generated_schedule_id", "crn"),
    CONSTRAINT "fk_items_schedule"
        FOREIGN KEY ("generated_schedule_id")
        REFERENCES "generated_schedules" ("generated_schedule_id")
        ON UPDATE CASCADE ON DELETE CASCADE,
    -- RESTRICT: a section that is part of a saved schedule cannot be hard-deleted.
    -- Prefer UPSERT (insert ... on conflict do update) when re-importing course_sections
    -- so CRNs persist and this never blocks an import.
    CONSTRAINT "fk_items_section"
        FOREIGN KEY ("crn")
        REFERENCES "course_sections" ("crn")
        ON UPDATE CASCADE ON DELETE RESTRICT
);

-- Composite PK already indexes generated_schedule_id as its leading column, so only crn
-- needs its own index (for the FK / joins on crn).
CREATE INDEX "generated_schedule_items_crn_idx" ON "generated_schedule_items" ("crn");


-- =====================================================================================
-- Option B: migrate an EXISTING database in place (safe to run repeatedly)
-- Run these instead of Option A if the tables already exist.
-- =====================================================================================

-- 0. Per-term schedules: add the term column, drop legacy rows that predate it
--    (term IS NULL = old combined-all-terms schedules), enforce NOT NULL, and add
--    the (email, term, saved_name) unique index that the save upsert targets.
ALTER TABLE "generated_schedules" ADD COLUMN IF NOT EXISTS "term" VARCHAR(255);
DELETE FROM "generated_schedule_items"
    WHERE "generated_schedule_id" IN (
        SELECT "generated_schedule_id" FROM "generated_schedules" WHERE "term" IS NULL
    );
DELETE FROM "generated_schedules" WHERE "term" IS NULL;
UPDATE "generated_schedules" SET "saved_name" = 'My Schedule'
    WHERE "saved_name" IS NULL OR TRIM("saved_name") = '';
ALTER TABLE "generated_schedules" ALTER COLUMN "term" SET NOT NULL;
ALTER TABLE "generated_schedules" ALTER COLUMN "saved_name" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "generated_schedules_email_term_name_idx"
    ON "generated_schedules" ("email", "term", "saved_name");

-- 1. Drop the unused duplicate credit column (if present).
ALTER TABLE "generated_schedules" DROP COLUMN IF EXISTS "total_credits";

-- 2. Ensure the used credit column is NOT NULL with a sane default + non-negative check.
ALTER TABLE "generated_schedules"
    ALTER COLUMN "total_credits_of_schedule" SET DEFAULT 0;
UPDATE "generated_schedules" SET "total_credits_of_schedule" = 0
    WHERE "total_credits_of_schedule" IS NULL;
ALTER TABLE "generated_schedules"
    ALTER COLUMN "total_credits_of_schedule" SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'generated_schedules_credits_check') THEN
        ALTER TABLE "generated_schedules"
            ADD CONSTRAINT "generated_schedules_credits_check"
            CHECK ("total_credits_of_schedule" >= 0);
    END IF;
END $$;

-- 3. Add the foreign keys (only if missing).
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_schedules_user') THEN
        ALTER TABLE "generated_schedules"
            ADD CONSTRAINT "fk_schedules_user"
            FOREIGN KEY ("email") REFERENCES "users" ("email")
            ON UPDATE CASCADE ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_items_schedule') THEN
        ALTER TABLE "generated_schedule_items"
            ADD CONSTRAINT "fk_items_schedule"
            FOREIGN KEY ("generated_schedule_id")
            REFERENCES "generated_schedules" ("generated_schedule_id")
            ON UPDATE CASCADE ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_items_section') THEN
        ALTER TABLE "generated_schedule_items"
            ADD CONSTRAINT "fk_items_section"
            FOREIGN KEY ("crn") REFERENCES "course_sections" ("crn")
            ON UPDATE CASCADE ON DELETE RESTRICT;
    END IF;
END $$;

-- 4. Remove the duplicate / redundant indexes.
DROP INDEX IF EXISTS "idx_schedules_email";                  -- dup of generated_schedules_email_idx
DROP INDEX IF EXISTS "idx_items_crn";                        -- dup of generated_schedule_items_crn_idx
DROP INDEX IF EXISTS "generated_schedule_items_schedule_idx"; -- covered by the composite PK

-- Keep these single indexes (create if they don't already exist):
CREATE INDEX IF NOT EXISTS "generated_schedules_email_idx"
    ON "generated_schedules" ("email");
CREATE INDEX IF NOT EXISTS "generated_schedule_items_crn_idx"
    ON "generated_schedule_items" ("crn");

-- Note: if your existing generated_schedule_id is a plain INTEGER without a sequence/identity,
-- convert it (the app relies on auto-generation). The current server/db.js already creates it as
-- SERIAL, so a live DB created by the app does not need this. For a plain-integer table:
--   CREATE SEQUENCE IF NOT EXISTS generated_schedules_id_seq OWNED BY generated_schedules.generated_schedule_id;
--   SELECT setval('generated_schedules_id_seq', COALESCE((SELECT MAX(generated_schedule_id) FROM generated_schedules), 0) + 1, false);
--   ALTER TABLE generated_schedules ALTER COLUMN generated_schedule_id SET DEFAULT nextval('generated_schedules_id_seq');
