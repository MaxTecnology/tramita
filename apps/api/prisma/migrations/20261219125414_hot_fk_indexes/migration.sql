-- CreateIndex
CREATE INDEX "attachments_taskId_idx" ON "attachments"("taskId");

-- CreateIndex
CREATE INDEX "boards_organizationId_type_isActive_idx" ON "boards"("organizationId", "type", "isActive");

-- CreateIndex
CREATE INDEX "boards_clientId_idx" ON "boards"("clientId");

-- CreateIndex
CREATE INDEX "columns_boardId_position_idx" ON "columns"("boardId", "position");

-- CreateIndex
CREATE INDEX "notification_logs_organizationId_createdAt_idx" ON "notification_logs"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "tasks_columnId_position_idx" ON "tasks"("columnId", "position");
