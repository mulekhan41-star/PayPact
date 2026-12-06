UPDATE "ProjectPhase"
SET "deadline" = (
  SELECT milestone."createdAt"
  FROM "Milestone" milestone
  WHERE "ProjectPhase"."id" = 'legacyphase_' || milestone."id"
    AND milestone."projectId" = "ProjectPhase"."projectId"
    AND milestone."dueDate" < milestone."createdAt"
)
WHERE EXISTS (
  SELECT 1
  FROM "Milestone" milestone
  WHERE "ProjectPhase"."id" = 'legacyphase_' || milestone."id"
    AND milestone."projectId" = "ProjectPhase"."projectId"
    AND milestone."dueDate" < milestone."createdAt"
);
