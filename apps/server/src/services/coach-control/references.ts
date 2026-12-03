import type { PgExecutor } from "../../data/postgres/index.js";
import { randomUUID } from "node:crypto";
import { lockVenue } from "./storage.js";
import type { CoachPackageReference, CoachPackageReferencePort, CoachReleaseReason, CoachUnitOfWork } from "./types.js";

export function queueReferenceRelease(tx: PgExecutor, input: CoachPackageReference, reason: CoachReleaseReason) {
  return tx.query(`INSERT INTO coach_reference_releases(operation_id,venue_id,package_id,reason)
    VALUES($1,$2,$3,$4) ON CONFLICT(operation_id) DO NOTHING`,[input.operationId,input.ownerId,input.packageId,reason]);
}
/** Unknown commit/cleanup outcomes retain the external delete guard, even at the cost of a leak. */
export function definitelyNotCommitted(error: unknown, callbackCompleted: boolean): boolean {
  if(error instanceof AggregateError)return false;
  const outcome=(error as {outcome?:unknown})?.outcome;
  if(outcome!==undefined)return outcome==="not-committed";
  return !callbackCompleted;
}
/** Remote calls stay outside DB locks. Duplicate delivery is safe because release is operation-scoped/idempotent. */
export async function flushCoachReferenceReleases(uow: CoachUnitOfWork, port: CoachPackageReferencePort, limit=20): Promise<number> {
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error("Invalid release batch");
  const rows=await uow.transaction(async tx=>(await tx.query(`SELECT operation_id,venue_id,package_id,reason
    FROM coach_reference_releases WHERE completed_at IS NULL ORDER BY created_at,operation_id LIMIT $1`,[limit])).rows);
  let count=0;
  for(const row of rows){
    await port.release({operationId:row.operation_id,ownerId:row.venue_id,packageId:Number(row.package_id)},row.reason);
    await uow.transaction(tx=>tx.query("UPDATE coach_reference_releases SET completed_at=clock_timestamp() WHERE operation_id=$1 AND completed_at IS NULL",[row.operation_id]));
    count++;
  }
  return count;
}

/** Explicit migration step, including venues with active imported sessions. No playback/revision changes. */
export async function reserveImportedCoachBindings(uow: CoachUnitOfWork, port: CoachPackageReferencePort, venueId: string): Promise<number> {
  const bindings=await uow.transaction(async tx=>(await tx.query(
    "SELECT package_id FROM coach_bindings WHERE venue_id=$1 AND reservation_operation_id IS NULL ORDER BY sort_order",[venueId])).rows);
  let count=0;
  for(const row of bindings){
    const input={ownerId:venueId,packageId:Number(row.package_id),operationId:randomUUID()};
    await port.reserve(input);
    let callbackCompleted=false;
    try{
      const attached=await uow.transaction(async tx=>{
        await lockVenue(tx,venueId);
        const result=await tx.query(`UPDATE coach_bindings SET reservation_operation_id=$3
          WHERE venue_id=$1 AND package_id=$2 AND reservation_operation_id IS NULL`,[venueId,input.packageId,input.operationId]);
        if(!result.rowCount)await queueReferenceRelease(tx,input,"bind_rolled_back");
        callbackCompleted=true;return result.rowCount;
      });
      count+=attached;
    }catch(error){
      if(definitelyNotCommitted(error,callbackCompleted)){
        try{await uow.transaction(tx=>queueReferenceRelease(tx,input,"bind_rolled_back"));}catch{/* Retain external guard for reconciliation. */}
      }
      throw error;
    }
  }
  return count;
}
