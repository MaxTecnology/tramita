-- Read by task on every update of a generated task, on deleting one and on its screen
CREATE INDEX "task_deliverables_taskId_idx" ON "task_deliverables"("taskId");
CREATE INDEX "task_document_requirements_taskId_idx" ON "task_document_requirements"("taskId");
CREATE INDEX "protocols_taskId_idx" ON "protocols"("taskId");
CREATE INDEX "received_documents_taskId_idx" ON "received_documents"("taskId");
CREATE INDEX "recurring_generation_logs_taskId_idx" ON "recurring_generation_logs"("taskId");
