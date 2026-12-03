import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PgExecutor } from '../../data/postgres/index.js';
import type { DeviceDeliveryPort } from './http.js';
import { ACTIVE, record, snapshot } from './model.js';
import { assertVenueLifecycle, lockDevice, lockLifecycleRead } from './repository.js';
import { DeviceRegistryError, type DevicePorts, type DeviceUnitOfWork } from './ports.js';

const NOW = 'floor(extract(epoch FROM clock_timestamp())*1000)::bigint';
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export interface DeviceDispatchClaim {
  jobId:string; claimToken:string; leaseUntilMs:number; expiresAtMs:number;
  deviceId:string; bindingRevision:string; venueId:string; accountNamespace:string; commandType:string;
}
export interface DeviceDispatchIdentity { publisherId:string; jobId:string; claimToken:string }
export interface DeviceDispatchAdmission {
  jobId:string; claimToken:string; expiresAtMs:number; topic:string; payload:string; qos:0; retain:false;
}
export interface DeviceDispatchReceipt { topic:string; payload:Record<string,unknown>; publishedAt:string }
export interface DeviceDispatchSettlement extends DeviceDispatchIdentity {
  outcome:'published'|'not-sent'|'unknown'; receipt?:DeviceDispatchReceipt;
}
function publisherId(value:unknown): asserts value is string {
  if(typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) throw new SyntaxError('Invalid publisher');
}
function identity(input:DeviceDispatchIdentity) {
  publisherId(input.publisherId);
  if(!UUID.test(input.jobId || '') || !UUID.test(input.claimToken || '')) throw new SyntaxError('Invalid dispatch identity');
}

/** Device owns the binding gate; the sole publisher owns the coach venue lock
 * through transport admission. An uncertain admitted send never auto-replays. */
export class DeviceJobDispatch implements DeviceDeliveryPort {
  constructor(private readonly uow:DeviceUnitOfWork,private readonly ports:DevicePorts,
    private readonly controlTopic:string,private readonly waitMs=4000) {
    if(!uow?.transaction || !ports?.permissions?.authorize || !ports.sessions?.current || !ports.venues?.byNamespace || !ports.packages?.byId ||
      !controlTopic || /[\s+#\0]/.test(controlTopic) || controlTopic.endsWith('/') ||
      !Number.isSafeInteger(waitMs) || waitMs<1 || waitMs>60000) throw new Error('Explicit device dispatch configuration required');
  }
  private async now(tx:PgExecutor):Promise<number> { return Number((await tx.query(`SELECT ${NOW} AS now`)).rows[0].now); }
  private async dependency<T>(work:()=>Promise<T>):Promise<T> {
    let timer:ReturnType<typeof setTimeout>|undefined;
    try { return await Promise.race([Promise.resolve().then(work),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Device dispatch dependency timeout')),1500);})]); }
    finally {clearTimeout(timer);}
  }
  private async job(tx:PgExecutor,id:string) {
    await lockLifecycleRead(tx);
    const found=(await tx.query('SELECT s.device_id FROM device_jobs j JOIN device_screens s ON s.id=j.screen_id WHERE j.id=$1',[id])).rows[0];
    if(!found)return null;
    const screen=await lockDevice(tx,found.device_id);
    if(!screen)return null;
    const job=(await tx.query(`SELECT j.*,d.state,d.claim_token,d.publisher_id,d.claim_until_ms,d.expires_at_ms,
      d.attempts,d.retry_at_ms,d.receipt,d.ordinal FROM device_jobs j JOIN device_job_dispatch d ON d.job_id=j.id
      WHERE j.id=$1 FOR UPDATE OF j,d`,[id])).rows[0];
    return job ? {job,screen} : null;
  }
  private async retire(tx:PgExecutor,id:string,reason:string) {
    await tx.query("UPDATE device_job_dispatch SET state='cancelled',last_error=$2 WHERE job_id=$1",[id,reason]);
    await tx.query("UPDATE device_jobs SET status='cancelled' WHERE id=$1",[id]);
  }
  private topic(ns:string) {
    if(!/^[a-z0-9_-]+$/.test(ns))throw new Error('Invalid device command namespace');
    return `${this.controlTopic}/${ns}`;
  }
  private async validTask(job:any,screen:ReturnType<typeof record>,now:number) {
    if(!['clear_cache','install_app_update'].includes(job.command_type)) return true;
    if(!snapshot(screen,now).online || screen.playbackState!=='IDLE' ||
      (screen.accountNamespace || screen.previousAccountNamespace)!==job.account_namespace) return false;
    if(job.command_type==='install_app_update') {
      const payload=JSON.parse(job.payload), pkg=await this.dependency(()=>this.ports.packages.byId(payload.packageId));
      if(!pkg || pkg.platform!=='tv' || pkg.id!==payload.packageId || pkg.version!==payload.version ||
        pkg.checksum!==payload.checksum || pkg.filename!==payload.filename || pkg.sizeBytes!==payload.sizeBytes || pkg.downloadPath!==payload.downloadUrl)return false;
    }
    return true;
  }

  async claim(input:{publisherId:string;leaseMs?:number}):Promise<DeviceDispatchClaim|null> {
    publisherId(input.publisherId); const leaseMs=input.leaseMs ?? 5000;
    if(!Number.isSafeInteger(leaseMs) || leaseMs<100 || leaseMs>30000)throw new SyntaxError('Invalid claim lease');
    const candidates=await this.uow.transaction(tx=>tx.query(`SELECT d.job_id,j.account_namespace,j.command_type FROM device_job_dispatch d JOIN device_jobs j ON j.id=d.job_id
      WHERE d.state IN ('pending','claimed') AND j.status='pending' AND d.retry_at_ms<=${NOW}
      AND (d.state='pending' OR d.claim_until_ms<=${NOW})
      AND NOT EXISTS(SELECT 1 FROM device_job_dispatch g WHERE g.screen_id=d.screen_id AND g.state IN ('in_flight','unknown'))
      AND NOT EXISTS(SELECT 1 FROM device_job_dispatch p JOIN device_jobs pj ON pj.id=p.job_id
        WHERE p.screen_id=d.screen_id AND p.ordinal<d.ordinal AND pj.status='pending' AND p.state IN ('pending','claimed','in_flight','unknown'))
      ORDER BY d.ordinal LIMIT 16`));
    for(const candidate of candidates.rows) {
      // Coach current may materialize under its venue lock. Do not invert the
      // publisher's coach-lock -> device-lock order across RPC boundaries.
      const session=['clear_cache','install_app_update'].includes(candidate.command_type)
        ? await this.dependency(()=>this.ports.sessions.current(candidate.account_namespace)) : null;
      const sessionActive=Boolean(session && ACTIVE.includes(session.state.toUpperCase()));
      const claim=await this.uow.transaction(async tx=>{
        const current=await this.job(tx,candidate.job_id);if(!current)return null;
        const {job,screen}=current,now=await this.now(tx);
        if(job.status!=='pending' || !['pending','claimed'].includes(job.state) ||
          (job.state==='claimed' && Number(job.claim_until_ms)>now) || Number(job.retry_at_ms)>now)return null;
        if((await tx.query("SELECT 1 FROM device_job_dispatch WHERE screen_id=$1 AND state IN ('in_flight','unknown')",[screen.id])).rows.length)return null;
        if(sessionActive || String(job.binding_revision)!==screen.revision || Number(job.expires_at_ms)<=now || !await this.validTask(job,screen,now)) {
          await this.retire(tx,job.id,'stale-or-expired');return null;
        }
        if(Number(job.attempts)>=3) {
          await tx.query("UPDATE device_job_dispatch SET state='failed',last_error='attempts-exhausted' WHERE job_id=$1",[job.id]);
          await tx.query("UPDATE device_jobs SET status='failed' WHERE id=$1",[job.id]);return null;
        }
        const ns=screen.accountNamespace || screen.previousAccountNamespace;
        const venue=await this.dependency(()=>this.ports.venues.byNamespace(ns));
        if(!venue || !venue.enabled || venue.accountNamespace!==ns) {await this.retire(tx,job.id,'venue-unavailable');return null;}
        await assertVenueLifecycle(tx,venue.id,ns);
        this.topic(job.account_namespace);
        const claimToken=randomUUID(),leaseUntilMs=Math.min(now+leaseMs,Number(job.expires_at_ms));
        await tx.query(`UPDATE device_job_dispatch SET state='claimed',publisher_id=$2,claim_token=$3,
          claim_until_ms=$4,attempts=attempts+1 WHERE job_id=$1`,[job.id,input.publisherId,claimToken,leaseUntilMs]);
        return {jobId:job.id,claimToken,leaseUntilMs,expiresAtMs:Number(job.expires_at_ms),deviceId:screen.deviceId,
          bindingRevision:screen.revision,venueId:venue.id,accountNamespace:ns,commandType:job.command_type};
      });
      if(claim)return claim;
    }
    return null;
  }

  /** Caller must hold authoritative coach venue/session lock until transport
   * admission. No callback to coach here: that would deadlock the lock holder. */
  async admit(input:DeviceDispatchIdentity):Promise<DeviceDispatchAdmission|null> {
    identity(input);
    return this.uow.transaction(async tx=>{
      const current=await this.job(tx,input.jobId);if(!current)return null;
      const {job,screen}=current,now=await this.now(tx);
      if(job.state!=='claimed' || job.status!=='pending' || job.claim_token!==input.claimToken || job.publisher_id!==input.publisherId || Number(job.claim_until_ms)<=now)return null;
      if((await tx.query("SELECT 1 FROM device_job_dispatch WHERE screen_id=$1 AND state IN ('in_flight','unknown')",[screen.id])).rows.length)return null;
      if(String(job.binding_revision)!==screen.revision || Number(job.expires_at_ms)<=now || !await this.validTask(job,screen,now)) {
        await this.retire(tx,job.id,'stale-or-expired');return null;
      }
      const topic=this.topic(job.account_namespace);
      await tx.query("UPDATE device_job_dispatch SET state='in_flight' WHERE job_id=$1",[job.id]);
      return {jobId:job.id,claimToken:input.claimToken,expiresAtMs:Number(job.expires_at_ms),topic,payload:job.payload,qos:0,retain:false};
    });
  }

  async settle(input:DeviceDispatchSettlement):Promise<{settled:boolean}> {
    identity(input);
    if(!['published','not-sent','unknown'].includes(input.outcome))throw new SyntaxError('Invalid settlement');
    return this.uow.transaction(async tx=>{
      const current=await this.job(tx,input.jobId);if(!current)return {settled:false};
      const {job}=current;
      if(job.claim_token!==input.claimToken || job.publisher_id!==input.publisherId)return {settled:false};
      if(input.outcome==='published') {
        const receipt=input.receipt;
        if(!receipt || receipt.topic!==this.topic(job.account_namespace) || !isDeepStrictEqual(receipt.payload,JSON.parse(job.payload)) ||
          typeof receipt.publishedAt!=='string' || !Number.isFinite(Date.parse(receipt.publishedAt)))throw new SyntaxError('Invalid publication receipt');
        if(job.state==='published')return {settled:isDeepStrictEqual(JSON.parse(job.receipt),receipt)};
        if(job.state!=='in_flight')return {settled:false};
        await tx.query("UPDATE device_job_dispatch SET state='published',receipt=$2,last_error=NULL WHERE job_id=$1",[job.id,JSON.stringify(receipt)]);
        await tx.query("UPDATE device_jobs SET status='sent' WHERE id=$1",[job.id]);
      } else if(input.outcome==='unknown') {
        if(job.state==='unknown')return {settled:true};
        if(job.state!=='in_flight')return {settled:false};
        await tx.query("UPDATE device_job_dispatch SET state='unknown',last_error='publication-uncertain' WHERE job_id=$1",[job.id]);
        await tx.query("UPDATE device_jobs SET status='failed' WHERE id=$1",[job.id]);
      } else {
        if(!['claimed','in_flight'].includes(job.state))return {settled:false};
        const exhausted=Number(job.attempts)>=3 || Number(job.expires_at_ms)<=await this.now(tx);
        await tx.query(`UPDATE device_job_dispatch SET state=$2,retry_at_ms=${NOW}+1000,
          claim_until_ms=NULL,claim_token=NULL,publisher_id=NULL,last_error='confirmed-not-sent' WHERE job_id=$1`,[job.id,exhausted?'failed':'pending']);
        if(exhausted)await tx.query("UPDATE device_jobs SET status='failed' WHERE id=$1",[job.id]);
      }
      return {settled:true};
    });
  }

  async confirm(actor:unknown,operationId:string,signal:AbortSignal):Promise<{acknowledged:true;result:Record<string,unknown>}> {
    if(!UUID.test(operationId))throw new Error('Invalid device operation');
    const deadline=performance.now()+this.waitMs;
    while(!signal.aborted && performance.now()<deadline) {
      const rows=await this.uow.transaction(tx=>tx.query(`SELECT j.status,j.account_namespace,s.device_id,s.account_namespace AS bound_namespace,
        s.previous_account_namespace,d.state,d.receipt,d.expires_at_ms,${NOW} AS now
        FROM device_jobs j JOIN device_screens s ON s.id=j.screen_id LEFT JOIN device_job_dispatch d ON d.job_id=j.id
        WHERE j.operation_id=$1 ORDER BY d.ordinal`,[operationId]));
      if(!rows.rows.length)throw new Error('No device operation');
      for(const row of rows.rows) {
        if(await this.dependency(()=>this.ports.permissions.authorize(actor,'delivery-read',{deviceId:row.device_id,
          accountNamespace:row.bound_namespace,previousAccountNamespace:row.previous_account_namespace}))!==true)throw new DeviceRegistryError('DEVICE_FORBIDDEN',403);
        if(!row.state || ['cancelled','failed','unknown'].includes(row.state) || ['cancelled','failed'].includes(row.status) ||
          (row.state!=='published' && Number(row.expires_at_ms)<=Number(row.now)))throw new Error('Device publication not confirmed');
      }
      if(rows.rows.every(row=>row.status==='sent' && row.state==='published' && row.receipt)) {
        return {acknowledged:true,result:JSON.parse(rows.rows[0].receipt)};
      }
      await new Promise<void>(resolve=>{
        const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
        const timer=setTimeout(done,Math.max(1,Math.min(25,deadline-performance.now())));signal.addEventListener('abort',done,{once:true});
        if(signal.aborted)done();
      });
    }
    throw new Error('Device publication acknowledgement timed out');
  }
}
