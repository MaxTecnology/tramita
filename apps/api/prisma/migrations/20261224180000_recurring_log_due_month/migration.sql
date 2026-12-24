-- Each record keeps the month its period is due in: a week cannot say it alone (it depends on the due day), and
-- without it a change between weekly and monthly would not know which months already have their answer.

ALTER TABLE "recurring_generation_logs" ADD COLUMN "dueMonth" TIMESTAMP(3);

-- backfill:start
UPDATE "recurring_generation_logs" SET "dueMonth" = to_date("duePeriod" || '-01', 'YYYY-MM-DD')
WHERE "duePeriod" IS NOT NULL AND "duePeriod" NOT LIKE '%W%';

-- Weeks: Monday plus the due day of the client's own place, as the generation does. LEAST: a recurrence that is
-- monthly today may have day 31
UPDATE "recurring_generation_logs" g SET "dueMonth" = s.month
FROM (
  SELECT l."id", date_trunc('month', to_date(l."duePeriod", 'IYYY-"W"IW') + (LEAST(COALESCE(r."dueDayOfPeriod", t."dueDayOfPeriod"), 7) - 1)) AS month
  FROM "recurring_generation_logs" l
  JOIN "recurring_task_templates" t ON t."id" = l."templateId"
  LEFT JOIN "clients" c ON c."id" = l."clientId"
  LEFT JOIN "recurring_due_rules" r ON r."templateId" = t."id"
    AND ((t."dueScope" = 'STATE' AND r."uf" = c."estado") OR (t."dueScope" = 'CITY' AND r."ibgeCityCode" = c."ibgeCityCode"))
  WHERE l."duePeriod" LIKE '%W%'
) s
WHERE s."id" = g."id";
-- backfill:end
