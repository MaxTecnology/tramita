-- On its own: a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "GenerationStatus" ADD VALUE 'SKIPPED';
