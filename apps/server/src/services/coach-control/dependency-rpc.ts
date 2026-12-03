import type { InternalRpcClient } from "../service-runtime/internal.js";
import { ServiceDependencyError } from "../service-runtime/internal.js";
import { PLATFORM_RPC } from "../service-runtime/contracts.js";
import { DEVICE_RPC } from "../device-registry/http-internal.js";
import { COURSE_PACKAGE_REFERENCE_PATHS } from "../course-catalog/http-references.js";
import type { CoachReadPorts, VenueSnapshot, PackageSnapshot, ScheduleSnapshot } from "./types.js";
import type { CoachDeviceIdentityPort, CoachPlanPort } from "./http.js";

export const COACH_DEPENDENCY_RPC = Object.freeze({
  package: "/internal/course/package", schedule: "/internal/course/coach-schedule", plan: "/internal/course/coach-plan",
});
type Rpc = Pick<InternalRpcClient, "call">;
const object = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
function requireValue(ok: unknown): asserts ok { if (!ok) throw new ServiceDependencyError(); }
function venue(value: unknown): VenueSnapshot | null {
  if (value === null) return null;
  requireValue(object(value) && typeof value.id === "string" && value.id && typeof value.name === "string"
    && typeof value.accountNamespace === "string" && value.accountNamespace);
  return {id:value.id as string,name:value.name as string,accountNamespace:value.accountNamespace as string};
}

/** No response fallback: a missing envelope, malformed DTO or remote outage is a dependency failure. */
export function createCoachRemotePorts(course: Rpc, platform: Rpc, device: Rpc): {
  reads: CoachReadPorts; plans: CoachPlanPort; devices: CoachDeviceIdentityPort;
} {
  return {
    reads: {
      references: {
        reserve: async input => {
          const result=await course.call<unknown>(COURSE_PACKAGE_REFERENCE_PATHS.reserve,input);
          requireValue(object(result)&&result.packageId===input.packageId&&result.ownerId===input.ownerId
            &&result.operationId===input.operationId&&(result.state==="reserved"||result.state==="confirmed"));
        },
        release: async (input,reason) => {
          const result=await course.call<unknown>(COURSE_PACKAGE_REFERENCE_PATHS.release,{...input,reason});
          requireValue(object(result)&&result.packageId===input.packageId&&result.ownerId===input.ownerId
            &&result.operationId===input.operationId&&result.state==="released");
        },
      },
      venues: {get: async venueId => {
        const result=venue(await platform.call<unknown>(PLATFORM_RPC.venue,{venueId}));
        requireValue(result===null || result.id===venueId);return result;
      }},
      packages: {get: async coursePackageId => {
        const result=await course.call<unknown>(COACH_DEPENDENCY_RPC.package,{coursePackageId});
        if(result===null)return null;
        requireValue(object(result)&&id(result.id)&&result.id===coursePackageId&&typeof result.name==="string");
        return result as PackageSnapshot;
      }},
      courses: {schedule: async (scheduleId,coursePackageId) => {
        const result=await course.call<unknown>(COACH_DEPENDENCY_RPC.schedule,{scheduleId,coursePackageId});
        if(result===null)return null;
        requireValue(object(result)&&result.scheduleId===scheduleId&&result.coursePackageId===coursePackageId
          &&id(result.courseId)&&typeof result.courseName==="string"
          &&[result.duration,result.estimatedDurationMs,result.scheduledStartAtMs].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0)
          &&typeof result.contentChecksum==="string"&&typeof result.bundleChecksum==="string");
        return result as unknown as ScheduleSnapshot;
      }},
    },
    plans: {read: async (venueId,coursePackageId,courseId) => {
      const result=await course.call<unknown>(COACH_DEPENDENCY_RPC.plan,{venueId,coursePackageId,courseId});
      if(result===null)return null;
      requireValue(object(result)&&typeof result.name==="string"&&Object.hasOwn(result,"plan")&&result.plan!==null);
      return {name:result.name as string,plan:result.plan};
    }},
    devices: {resolve: async (_request,query) => {
      // Android/Flutter current GET has no diagnostic credentials. This is the
      // old public read scope lookup, not authentication, and cannot authorize writes.
      const deviceId=(query.get("deviceId")||"").trim().toUpperCase();
      const requestedNamespace=(query.get("accountNamespace")||"").trim().toLowerCase();
      const screenNumber=Number(query.get("screenNumber"))||0;
      let screen:unknown=deviceId?await device.call<unknown>(DEVICE_RPC.lookup,{deviceId}):null;
      if(screen===null&&requestedNamespace&&screenNumber>=1&&screenNumber<=5){
        screen=await device.call<unknown>(DEVICE_RPC.lookup,{accountNamespace:requestedNamespace,screenNumber});
      }
      if(screen!==null)requireValue(object(screen)&&typeof screen.accountNamespace==="string"
        &&typeof screen.playbackSessionId==="string"&&typeof screen.previewMode==="boolean");
      const record=screen as {accountNamespace:string;playbackSessionId:string;previewMode:boolean}|null;
      const namespace=record?.accountNamespace.trim().toLowerCase()||requestedNamespace||"13689547720";
      const target=venue(await platform.call<unknown>(PLATFORM_RPC.venue,{namespace}));
      if(!target)return null;
      requireValue(target.accountNamespace===namespace);
      return {venueId:target.id,playbackSessionId:record?.playbackSessionId,previewMode:record?.previewMode};
    }},
  };
}
