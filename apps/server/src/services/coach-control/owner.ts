import type { OwnerApplication, OwnerContext } from "../service-runtime/context.js";
import { requireInternalCredential, validateInternalToken } from "../service-runtime/internal.js";
import { CoachControlService } from "./index.js";
import { createCoachRemotePorts } from "./dependency-rpc.js";
import { createCoachHttpHandler } from "./http.js";
import { CoachInternalReads, createCoachInternalHandler } from "./http-internal.js";
import { flushCoachReferenceReleases } from "./references.js";
import { createOpsDatabaseStatusHandler } from "../ops-api/database-status.js";
import { coachTopicOptions } from "./topics.js";
import { CoachPlatformLifecycle,createCoachPlatformLifecycleHandler } from "./platform-lifecycle.js";

/** The host owns the pool. Broker authority is a separate explicit runtime, never an HTTP fallback. */
export async function createCoachOwner(ctx: OwnerContext): Promise<OwnerApplication> {
  if(ctx.config.name!=="coach"||!ctx.uow)throw new Error("Coach owner requires its PostgreSQL unit of work");
  const uow=ctx.uow,token=ctx.config.internalToken;validateInternalToken(token);
  const ports=createCoachRemotePorts(ctx.rpc("course"),ctx.rpc("platform"),ctx.rpc("device"));
  const control=new CoachControlService(uow,ports.reads,coachTopicOptions(ctx.config.env));
  const readiness=async()=>{
    await uow.transaction(async tx=>{
      await tx.query("SELECT venue_id,account_namespace,active_package_id,revision,current_session_id,platform_revision,deleted FROM coach_venues LIMIT 0");
      await tx.query("SELECT event_id,venue_id,source_revision,payload_sha256 FROM coach_platform_receipts LIMIT 0");
      await tx.query("SELECT venue_id,package_id,sort_order,reservation_operation_id FROM coach_bindings LIMIT 0");
      if((await tx.query("SELECT 1 FROM coach_bindings WHERE reservation_operation_id IS NULL LIMIT 1")).rowCount)
        throw new Error("Coach imported bindings require explicit course reservation backfill");
      await tx.query("SELECT operation_id,venue_id,package_id,reason,completed_at FROM coach_reference_releases LIMIT 0");
      await tx.query("SELECT id,venue_id,state,version,bundle_checksum FROM coach_sessions LIMIT 0");
      await tx.query("SELECT session_id,command_id,ordinal FROM coach_commands LIMIT 0");
      await tx.query("SELECT event_id,venue_id,session_id,session_version,venue_revision,terminal FROM coach_outbox_intents LIMIT 0");
      await tx.query("SELECT aggregate_id,fence,lease_owner FROM outbox_streams LIMIT 0");
      await tx.query("SELECT event_id,sequence,status,payload FROM outbox_events LIMIT 0");
      await tx.query("SELECT event_id,outcome FROM outbox_claims LIMIT 0");
    });
  };
  await readiness();
  let releasing:Promise<unknown>|undefined;
  const timer=setInterval(()=>{
    if(!releasing)releasing=flushCoachReferenceReleases(uow,ports.reads.references!)
      .catch(()=>{/* Pending intents remain durable; no remote failure becomes a success marker. */})
      .finally(()=>{releasing=undefined;});
  },1000);
  timer.unref();
  return {handlers:[createCoachPlatformLifecycleHandler(new CoachPlatformLifecycle(uow,coachTopicOptions(ctx.config.env).controlTopic),req=>requireInternalCredential(req,token)),
    createOpsDatabaseStatusHandler(ctx),createCoachInternalHandler(new CoachInternalReads(uow),req=>requireInternalCredential(req,token),async ns=>{
    const venueId=await control.venueForNamespace(ns);return venueId?control.current(venueId):null;
  }),
    createCoachHttpHandler({identity:ctx.identity,control,plans:ports.plans,devices:ports.devices})],readiness,
    async close(){clearInterval(timer);await releasing;}};
}
