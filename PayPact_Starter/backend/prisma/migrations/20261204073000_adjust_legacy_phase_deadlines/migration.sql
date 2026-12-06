-- Historical milestone due dates may predate their project creation. Avoid
-- carrying a stale project deadline into the start of the new phase workflow.
UPDATE "ProjectPhase"
SET "deadline" = (
  SELECT milestone."createdAt"
  FROM "Milestone" milestone
  WHERE "ProjectPhase"."id" = 'legacyphase_' || milestone."id"
    AND milestone."projectId" = "ProjectPhase"."projectId"
    AND milestone."dueDate" < milestone."createdAt"
)
AND EXISTS (
  SELECT 1
  FROM "Milestone" milestone
  WHERE "ProjectPhase"."id" = 'legacyphase_' || milestone."id"
    AND milestone."projectId" = "ProjectPhase"."projectId"
    AND milestone."dueDate" < milestone."createdAt"
);
