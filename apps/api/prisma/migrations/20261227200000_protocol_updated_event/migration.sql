-- On its own: a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "NotificationEvent" ADD VALUE 'PROTOCOL_UPDATED' AFTER 'PROTOCOL_CREATED';
