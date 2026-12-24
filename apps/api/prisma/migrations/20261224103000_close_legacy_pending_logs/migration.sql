-- Rows left PENDING by the previous notification worker, stopped in the middle of a send (it wrote them right
-- before handing the message over, with no "noticeId"). Nothing takes them up again: it may have been
-- delivered, and the history has to say so. Same text as UNCONFIRMED in src/lib/delivery-error.ts.
UPDATE "notification_logs"
SET "status" = 'FAILED', "error" = 'Sem confirmação do provedor: a mensagem pode ter sido entregue'
WHERE "status" = 'PENDING' AND "noticeId" IS NULL;
