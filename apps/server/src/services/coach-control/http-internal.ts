import type { IncomingMessage, ServerResponse } from "node:http";
import { readInternalJson, type OwnerHttpHandler } from "../service-runtime/host.js";
import type { CoachUnitOfWork } from "./types.js";

export const COACH_ACTIVE_PACKAGE_PATH = "/internal/coach/active-package";
export const COACH_VENUE_PACKAGES_PATH = "/internal/coach/venue-packages";
export const COACH_RPC = Object.freeze({ activePackage: COACH_ACTIVE_PACKAGE_PATH, venuePackages: COACH_VENUE_PACKAGES_PATH,
  venuePackagesAlias: "/internal/coach/venues/packages/read", current: "/internal/coach/current" });
export interface ActivePackageSnapshot { coursePackageId: number; revision: string }
export interface VenuePackagesSnapshot { coursePackageIds: number[]; activeCoursePackageId: number; revision: string }
function packageId(value: unknown): number {
  const id = Number(value ?? 0);
  if (!Number.isSafeInteger(id) || id < 0) throw new Error("Invalid stored package ID");
  return id;
}
/** Single statement snapshots; deliberately no current/session materialization or row mutation. */
export class CoachInternalReads {
  constructor(private readonly uow: CoachUnitOfWork) {}
  activePackage(namespace: string): Promise<ActivePackageSnapshot> {
    return this.uow.transaction(async tx => {
      const row = (await tx.query("SELECT active_package_id,revision::text AS revision FROM coach_venues WHERE account_namespace=$1 AND NOT deleted",[namespace.trim().toLowerCase()])).rows[0];
      return row ? {coursePackageId:packageId(row.active_package_id),revision:row.revision} : {coursePackageId:0,revision:"0"};
    });
  }
  venuePackages(venueId: string): Promise<VenuePackagesSnapshot> {
    return this.uow.transaction(async tx => {
      const row = (await tx.query(`SELECT v.active_package_id,v.revision::text AS revision,
        ARRAY(SELECT b.package_id::text FROM coach_bindings b WHERE b.venue_id=v.venue_id ORDER BY b.sort_order) AS bindings
        FROM coach_venues v WHERE v.venue_id=$1 AND NOT v.deleted`,[venueId.trim()])).rows[0];
      return row ? {coursePackageIds:row.bindings.map(packageId),activeCoursePackageId:packageId(row.active_package_id),revision:row.revision}
        : {coursePackageIds:[],activeCoursePackageId:0,revision:"0"};
    });
  }
}
function reply(res: ServerResponse,status:number,value:unknown) {
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});res.end(JSON.stringify(value));
}
export function createCoachInternalHandler(reads: Pick<CoachInternalReads,"activePackage"|"venuePackages">,
  authorizeInternal: (req:IncomingMessage)=>boolean|Promise<boolean>,
  current?: (namespace:string)=>Promise<unknown>): OwnerHttpHandler {
  if(typeof authorizeInternal!=="function")throw new Error("Explicit internal authorization required");
  return async(req,res,url)=>{
    if(!(Object.values(COACH_RPC) as string[]).includes(url.pathname))return false;
    if(!await authorizeInternal(req)){reply(res,403,{code:"FORBIDDEN",message:"Internal credential required."});return true;}
    if(req.method!=="POST"){res.setHeader("Allow","POST");reply(res,405,{code:"METHOD_NOT_ALLOWED"});return true;}
    const input=await readInternalJson(req);
    if(url.pathname===COACH_RPC.current){
      if(typeof input.accountNamespace!=="string")throw new SyntaxError("Invalid accountNamespace");
      if(!current)throw new Error("Coach current reader unavailable");
      reply(res,200,{data:await current(input.accountNamespace)});return true;
    }
    const field=url.pathname===COACH_ACTIVE_PACKAGE_PATH?"namespace":"venueId";
    if(typeof input[field]!=="string")throw new SyntaxError(`Invalid ${field}`);
    const result=field==="namespace"?await reads.activePackage(input[field] as string):await reads.venuePackages(input[field] as string);
    // Dependency/auth failures reject to the host's 503 boundary, never become zero/empty success.
    reply(res,200,{data:result});return true;
  };
}
