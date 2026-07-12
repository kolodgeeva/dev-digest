DROP INDEX "eval_run_batches_agent_idx";--> statement-breakpoint
ALTER TABLE "eval_run_batches" ALTER COLUMN "agent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_run_batches" ALTER COLUMN "agent_version" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_run_batches" ADD COLUMN "owner_kind" text;--> statement-breakpoint
ALTER TABLE "eval_run_batches" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
CREATE INDEX "eval_run_batches_owner_idx" ON "eval_run_batches" USING btree ("owner_kind","owner_id");