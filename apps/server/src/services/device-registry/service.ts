import { randomBytes, randomUUID } from 'node:crypto';
import type { PgExecutor } from '../../data/postgres/index.js';
import { ACTIVE, DeviceCredentialProtection, emptyRecord, namespace, numeric, record, snapshot, telemetry, text, type DeviceRecord } from './model.js';
import { assertNoDispatchGate, assertVenueLifecycle, history, lockDevice, lockLifecycleRead, writeDevice } from './repository.js';
import { DeviceRegistryError, type DeviceAction, type DeviceCommandSource, type DevicePayload, type DevicePorts, type DeviceScope, type DeviceUnitOfWork } from './ports.js';

export class PostgresDeviceRegistry {
  constructor(private readonly uow: DeviceUnitOfWork, private readonly ports: DevicePorts,
    private readonly protection: DeviceCredentialProtection, private readonly clock: () => number = Date.now,
    private readonly dependencyTimeoutMs = 5000) {
    if (!uow?.transaction || !protection || !ports?.permissions?.authorize || !ports.venues?.byId ||
        !ports.venues?.byNamespace || !ports.sessions?.current || !ports.packages?.byId) throw new Error('Explicit device ports and credential protection required');
    if (!Number.isSafeInteger(dependencyTimeoutMs) || dependencyTimeoutMs < 1 || dependencyTimeoutMs > 2_147_483_647) throw new Error('Invalid device dependency timeout');
  }
  private now() { return new Date(this.clock()).toISOString(); }
  private async dependency<T>(work: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([Promise.resolve().then(work), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Dependency timeout')), this.dependencyTimeoutMs);
    })]); } catch { throw new DeviceRegistryError('DEVICE_DEPENDENCY_UNAVAILABLE', 503); }
    finally { clearTimeout(timer); }
  }
  private async permit(actor: unknown, action: DeviceAction, scope: DeviceScope) {
    const allowed = await this.dependency(() => this.ports.permissions.authorize(actor, action, Object.freeze({ ...scope })));
    if (allowed !== true) throw new DeviceRegistryError('DEVICE_FORBIDDEN', 403);
  }
  private scope(value: DeviceRecord): DeviceScope {
    return { deviceId: value.deviceId, accountNamespace: value.accountNamespace,
      previousAccountNamespace: value.previousAccountNamespace, screenNumber: value.screenNumber };
  }
  private id(value: unknown) {
    const id = text(value);
    if (!id || id.length > 191) throw new DeviceRegistryError('INVALID_DEVICE_ID', 400);
    return id;
  }
  private source(source: DeviceCommandSource) {
    if (!['coach-web','admin-web'].includes(source)) throw new DeviceRegistryError('INVALID_COMMAND_SOURCE',400);
    return source;
  }
  private async venue(ns: string, tx?:PgExecutor) {
    const venue = await this.dependency(() => this.ports.venues.byNamespace(ns));
    if (!venue || !venue.enabled || namespace(venue.accountNamespace) !== ns) throw new DeviceRegistryError('VENUE_NOT_AVAILABLE', 404);
    if(tx)await assertVenueLifecycle(tx,venue.id,ns);
    else await this.transaction(sql=>assertVenueLifecycle(sql,venue.id,ns));
    return venue;
  }
  private async transaction<T>(work: (tx: PgExecutor) => Promise<T>): Promise<T> {
    try { return await this.uow.transaction(async tx=>{await lockLifecycleRead(tx);return work(tx);}); }
    catch (error) {
      if ((error as { code?: string }).code === '23505') throw new DeviceRegistryError('DEVICE_OR_SLOT_CONFLICT', 409);
      throw error;
    }
  }
  private async verify(tx: PgExecutor, value: DeviceRecord, token: unknown) {
    const credential = (await tx.query('SELECT * FROM device_pair_credentials WHERE screen_id=$1', [value.id])).rows[0];
    if (!credential || credential.revoked || !this.protection.matches(value.deviceId, token, credential.pair_digest)) {
      throw new DeviceRegistryError('DEVICE_CREDENTIAL_REJECTED', 403);
    }
  }
  private async queue(tx: PgExecutor, value: DeviceRecord, type: string, ns: string, command: Record<string, unknown>, operationId: string) {
    await assertNoDispatchGate(tx,value.id);
    const jobId = randomUUID();
    await tx.query(`INSERT INTO device_jobs(id,screen_id,binding_revision,command_type,account_namespace,payload,created_at,operation_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [jobId, value.id, value.revision, type, ns, JSON.stringify(command), this.now(), operationId]);
    await tx.query(`INSERT INTO device_job_dispatch(job_id,screen_id,expires_at_ms)
      VALUES($1,$2,floor(extract(epoch FROM clock_timestamp())*1000)::bigint+120000)`,[jobId,value.id]);
    return jobId;
  }
  private async cancelJobs(tx: PgExecutor, value: DeviceRecord) {
    await tx.query("UPDATE device_jobs SET status='cancelled' WHERE screen_id=$1 AND status='pending'", [value.id]);
  }

  // Never call coach current while holding a device write lock: the sole
  // publisher holds the coach venue lock before calling device admission.
  private async sessionForReport(deviceId:string, requestedNamespace='') {
    const rows=await this.transaction(tx=>tx.query('SELECT account_namespace FROM device_screens WHERE device_id=$1',[deviceId]));
    const ns=rows.rows.length ? rows.rows[0].account_namespace : namespace(requestedNamespace);
    return {namespace:ns,session:ns ? await this.dependency(()=>this.ports.sessions.current(ns)) : null};
  }

  bindTvScreen(actor: unknown, payload: DevicePayload, accountNamespace = '', source: DeviceCommandSource = 'coach-web', operationId = randomUUID()) {
    return this.bind(actor, payload, accountNamespace, 'bind', source, operationId);
  }
  bindTvScreenByPairing(actor: unknown, payload: DevicePayload, accountNamespace: string, source: DeviceCommandSource = 'coach-web', operationId = randomUUID()) {
    return this.bind(actor, payload, accountNamespace, 'pair-bind', source, operationId);
  }
  reassignTvScreen(actor: unknown, payload: DevicePayload, accountNamespace: string, source: DeviceCommandSource = 'coach-web', operationId = randomUUID()) {
    return this.bind(actor, payload, accountNamespace, 'reassign', source, operationId);
  }
  private async bind(actor: unknown, payload: DevicePayload, requestedNamespace: string, action: 'bind' | 'pair-bind' | 'reassign', source: DeviceCommandSource, operationId: string) {
    this.source(source);
    const deviceId = this.id(payload.deviceId);
    let ns = namespace(requestedNamespace), screen = ns ? Number(payload.screenNumber) : 0;
    if ((ns && (!Number.isInteger(screen) || screen < 1 || screen > 5)) || (!ns && action !== 'bind')) throw new DeviceRegistryError('INVALID_SCREEN', 400);
    await this.permit(actor, action, { deviceId, targetAccountNamespace: ns, screenNumber: screen, targetScreenNumber: screen });
    return this.transaction(async tx => {
      const existing = await lockDevice(tx, deviceId), before = existing || emptyRecord(deviceId);
      // Legacy self-bind treats an omitted/empty namespace as the existing binding,
      // not an unbind command. Explicit unbind remains its own revoking operation.
      if (action === 'bind' && existing?.accountNamespace && !ns) {
        ns = existing.accountNamespace;
        screen = Number(payload.screenNumber) || existing.screenNumber;
        if (!Number.isInteger(screen) || screen < 1 || screen > 5) throw new DeviceRegistryError('INVALID_SCREEN',400);
      }
      await this.permit(actor, action, { ...this.scope(before), targetAccountNamespace: ns, targetScreenNumber: screen });
      if (ns) await this.venue(ns,tx);
      if (action === 'pair-bind') {
        if (!existing || existing.accountNamespace) throw new DeviceRegistryError('DEVICE_NOT_PAIRABLE', 409);
        await this.verify(tx, existing, payload.pairToken);
      } else if (action === 'reassign') {
        if (!existing) throw new DeviceRegistryError('DEVICE_NOT_FOUND', 404);
        const credential = (await tx.query('SELECT revoked FROM device_pair_credentials WHERE screen_id=$1', [existing.id])).rows[0];
        if (!credential || credential.revoked) throw new DeviceRegistryError('DEVICE_REENROLL_REQUIRED', 403);
      } else if (existing) {
        const credential = (await tx.query('SELECT * FROM device_pair_credentials WHERE screen_id=$1', [existing.id])).rows[0];
        if (credential?.revoked && !existing.accountNamespace && !ns) {
          const digest = this.protection.digest(deviceId, payload.pairToken);
          if (digest === credential.pair_digest) throw new DeviceRegistryError('FRESH_PAIR_CREDENTIAL_REQUIRED', 403);
          await tx.query('UPDATE device_pair_credentials SET pair_digest=$2,revoked=false,pair_updated_at=$3 WHERE screen_id=$1', [existing.id, digest, this.now()]);
        } else await this.verify(tx, existing, payload.pairToken);
      }
      let next = telemetry(before, payload, this.now());
      next.accountNamespace = ns; next.screenNumber = screen;
      const changed = !existing || before.accountNamespace !== ns || before.screenNumber !== screen;
      if (changed) {
        next.previousAccountNamespace = before.accountNamespace || before.previousAccountNamespace;
        next.previousScreenNumber = before.screenNumber || before.previousScreenNumber;
        next.boundAt = ns ? this.now() : ''; next.unboundAt = ns ? '' : before.unboundAt;
        next.revision = String(BigInt(before.revision) + 1n);
      }
      next = await writeDevice(tx, next);
      if (!existing) await tx.query('INSERT INTO device_pair_credentials(screen_id,pair_digest,pair_updated_at) VALUES($1,$2,$3)',
        [next.id, this.protection.digest(deviceId, payload.pairToken), this.now()]);
      if (changed) {
        await history(tx, before, next, action, this.now());
        await this.cancelJobs(tx, next);
      }
      // Device self-registration never emitted a control command. Explicit console
      // reassignment may intentionally repeat notification even at the same slot.
      if (ns && (action !== 'bind' || source === 'admin-web')) {
        const targets = source === 'admin-web' ? new Set(['__unbound__', ns, ...(before.accountNamespace ? [before.accountNamespace] : [])])
          : new Set([action === 'pair-bind' ? '__unbound__' : before.accountNamespace || ns]);
        for (const target of targets) await this.queue(tx, next, 'assign_screen', target, {
          type: 'assign_screen', source, deviceId, screenNumber: screen, accountNamespace: ns, venueId: ns, requestedAt: this.clock(),
        }, operationId);
      }
      return snapshot(next, this.clock());
    });
  }

  /** Installed Android sends no credential when bound. This is legacy public
   * presence, NOT device authentication. It cannot move an existing binding,
   * resurrect a revoked token, publish controls or authorize diagnostic uploads. */
  reportLegacyTvPresence(actor: unknown, payload: DevicePayload, heartbeat: true): ReturnType<PostgresDeviceRegistry['heartbeatTvScreen']>;
  reportLegacyTvPresence(actor: unknown, payload: DevicePayload, heartbeat: false): Promise<ReturnType<typeof snapshot>>;
  async reportLegacyTvPresence(actor: unknown, payload: DevicePayload, heartbeat: boolean) {
    const deviceId = this.id(payload.deviceId);
    await this.permit(actor,'legacy-presence',{deviceId});
    const observed=heartbeat ? await this.sessionForReport(deviceId,namespace(payload.accountNamespace)) : null;
    return this.transaction(async tx => {
      const existing = await lockDevice(tx,deviceId), before = existing || emptyRecord(deviceId);
      await this.permit(actor,'legacy-presence',this.scope(before));
      const ns = existing ? before.accountNamespace : namespace(payload.accountNamespace);
      if(heartbeat && ns && ns!==observed!.namespace)throw new DeviceRegistryError('DEVICE_DEPENDENCY_UNAVAILABLE',503);
      const screen = existing ? before.screenNumber : ns ? Number(payload.screenNumber) : 0;
      if(ns && (!Number.isInteger(screen) || screen < 1 || screen > 5)) throw new DeviceRegistryError('INVALID_SCREEN',400);
      if(ns) await this.venue(ns,tx);
      const credential = existing ? (await tx.query('SELECT * FROM device_pair_credentials WHERE screen_id=$1',[before.id])).rows[0] : null;
      const supplied = text(payload.pairToken);
      if(supplied.length > 128) throw new DeviceRegistryError('INVALID_PAIR_CREDENTIAL',400);
      const next = await writeDevice(tx,{...telemetry(before,payload,this.now()),accountNamespace:ns,screenNumber:screen,
        ...(!existing ? {revision:'1',boundAt:ns ? this.now() : ''} : {})});
      if(!existing) {
        // Some installed bound clients have no pairing code. Store an unusable
        // random verifier, never manufacture a known/default credential for them.
        await tx.query('INSERT INTO device_pair_credentials(screen_id,pair_digest,pair_updated_at) VALUES($1,$2,$3)',
          [next.id,this.protection.digest(deviceId,supplied || randomBytes(32).toString('hex')),this.now()]);
        await history(tx,before,next,'bind',this.now());
      } else if(!ns && credential?.revoked && supplied && !this.protection.matches(deviceId,supplied,credential.pair_digest)) {
        await tx.query('UPDATE device_pair_credentials SET pair_digest=$2,revoked=false,pair_updated_at=$3 WHERE screen_id=$1',
          [next.id,this.protection.digest(deviceId,supplied),this.now()]);
      }
      if(!heartbeat) return snapshot(next,this.clock());
      return this.heartbeatSnapshot(next,payload,ns ? observed!.session : null);
    });
  }

  private heartbeatSnapshot(next: DeviceRecord, payload: DevicePayload, session: Awaited<ReturnType<DevicePorts['sessions']['current']>>) {
    const active = session && ACTIVE.includes(session.state.toUpperCase()) ? session : null;
    const outdated = Boolean(active && (text(payload.playbackSessionId) !== active.id ||
      numeric(payload.sessionVersion,numeric(payload.playbackSessionVersion)) < active.version ||
      (active.state.toUpperCase() === 'PREVIEW' && (next.playbackState !== 'PREVIEW' || !next.previewMode))));
    return {...snapshot(next,this.clock()),serverNowMs:this.clock(),sessionOutdated:outdated,session:outdated ? active : null};
  }

  async heartbeatTvScreen(actor: unknown, payload: DevicePayload) {
    const deviceId = this.id(payload.deviceId);
    await this.permit(actor, 'heartbeat', { deviceId });
    const observed=await this.sessionForReport(deviceId);
    return this.transaction(async tx => {
      const before = await lockDevice(tx, deviceId);
      if (!before) throw new DeviceRegistryError('DEVICE_NOT_FOUND', 404);
      await this.permit(actor, 'heartbeat', this.scope(before));
      await this.verify(tx, before, payload.pairToken);
      if (before.accountNamespace && ((payload.accountNamespace !== undefined && namespace(payload.accountNamespace) !== before.accountNamespace) ||
          (payload.screenNumber !== undefined && Number(payload.screenNumber) !== before.screenNumber))) throw new DeviceRegistryError('DEVICE_BINDING_MISMATCH', 403);
      if(before.accountNamespace && before.accountNamespace!==observed.namespace)throw new DeviceRegistryError('DEVICE_DEPENDENCY_UNAVAILABLE',503);
      const session = before.accountNamespace ? observed.session : null;
      const next = await writeDevice(tx, telemetry(before, payload, this.now()));
      return this.heartbeatSnapshot(next,payload,session);
    });
  }

  private async target(tx: PgExecutor, payload: DevicePayload, ns: string) {
    const id = text(payload.deviceId);
    if (id) return lockDevice(tx, id);
    const result = await tx.query('SELECT * FROM device_screens WHERE account_namespace=$1 AND screen_number=$2 FOR UPDATE', [ns, Number(payload.screenNumber)]);
    return result.rows[0] ? record(result.rows[0]) : null;
  }
  async unbindTvScreen(actor: unknown, payload: DevicePayload, requestedNamespace: string, source: DeviceCommandSource = 'coach-web', operationId = randomUUID()) {
    this.source(source);
    const ns = namespace(requestedNamespace);
    if (!ns) throw new DeviceRegistryError('INVALID_NAMESPACE', 400);
    await this.permit(actor, 'unbind', { accountNamespace: ns, deviceId: text(payload.deviceId) });
    return this.transaction(async tx => {
      const before = await this.target(tx, payload, ns);
      if (!before || before.accountNamespace !== ns) return null;
      await this.permit(actor, 'unbind', this.scope(before));
      const next = await writeDevice(tx, { ...before, accountNamespace: '', screenNumber: 0,
        previousAccountNamespace: ns, previousScreenNumber: before.screenNumber, playbackState: 'IDLE', activeScheduleId: '', previewMode: false,
        playbackSessionId: '', bundleChecksum: '', playbackElapsedMs: 0, unboundAt: this.now(), lastSeenAt: this.now(), revision: String(BigInt(before.revision) + 1n) });
      await tx.query('UPDATE device_pair_credentials SET revoked=true WHERE screen_id=$1', [before.id]);
      await history(tx, before, next, 'unbind', this.now());
      await this.cancelJobs(tx, next);
      await this.queue(tx, next, 'unbind_screen', ns, { type: 'unbind_screen', source, deviceId: before.deviceId,
        screenNumber: before.screenNumber, accountNamespace: ns, venueId: ns, requestedAt: this.clock() }, operationId);
      return snapshot(next, this.clock());
    });
  }

  async listTvScreens(actor: unknown, requestedNamespace: string) {
    return this.readTvScreens(actor,requestedNamespace,'list-screens');
  }
  async lookupTvScreens(actor: unknown, requestedNamespace: string) {
    return this.readTvScreens(actor,requestedNamespace,'lookup');
  }
  private async readTvScreens(actor: unknown, requestedNamespace: string, action: 'list-screens' | 'lookup') {
    const ns = namespace(requestedNamespace);
    if (!ns) throw new DeviceRegistryError('INVALID_NAMESPACE', 400);
    await this.permit(actor, action, { accountNamespace: ns });
    await this.venue(ns);
    const rows = await this.transaction(tx => tx.query(`SELECT * FROM device_screens WHERE account_namespace=$1 OR
      (account_namespace='' AND (previous_account_namespace='' OR previous_account_namespace=$1)) ORDER BY id`, [ns]));
    const values = rows.rows.map(row => snapshot(record(row), this.clock()));
    return { generatedAt: this.now(), screens: Array.from({ length: 5 }, (_, i) => {
      const bound = values.find(value => value.accountNamespace === ns && value.screenNumber === i + 1);
      if (bound) return bound;
      const { accountNamespace: _ns, ...empty } = snapshot({ ...emptyRecord(''), screenNumber: i + 1 }, this.clock());
      return empty;
    }), unboundDevices: values.filter(value => !value.accountNamespace).sort((a, b) => Date.parse(b.lastSeenAt || b.unboundAt) - Date.parse(a.lastSeenAt || a.unboundAt)) };
  }
  async listTvDevices(actor: unknown, filters: { venueId?: string; onlineOnly?: boolean } = {}) {
    await this.permit(actor, 'list-devices', { venueId: filters.venueId });
    const venue = filters.venueId ? await this.dependency(() => this.ports.venues.byId(filters.venueId!)) : null;
    if (filters.venueId && !venue) throw new DeviceRegistryError('VENUE_NOT_AVAILABLE', 404);
    const ns = venue ? namespace(venue.accountNamespace) : '';
    const result = await this.transaction(tx => tx.query(`SELECT * FROM device_screens WHERE $1='' OR account_namespace=$1 OR
      (account_namespace='' AND previous_account_namespace=$1) ORDER BY id`, [ns]));
    const devices = [];
    const venueCache = new Map<string, Awaited<ReturnType<DevicePorts['venues']['byNamespace']>>>();
    const find = async (name: string) => {
      if (!name) return null;
      if (!venueCache.has(name)) venueCache.set(name, await this.dependency(() => this.ports.venues.byNamespace(name)));
      return venueCache.get(name);
    };
    for (const row of result.rows) {
      const value = snapshot(record(row), this.clock());
      if (filters.onlineOnly && !value.online) continue;
      const current = await find(value.accountNamespace), previous = await find(value.previousAccountNamespace);
      devices.push({ ...value, venueId: current?.id || '', venueName: current?.name || '', previousVenueId: previous?.id || '',
        previousVenueName: previous?.name || '', bindingState: value.accountNamespace ? 'BOUND' : 'UNBOUND' });
    }
    devices.sort((a, b) => Number(b.online) - Number(a.online) || Number(Boolean(b.accountNamespace)) - Number(Boolean(a.accountNamespace)) ||
      Date.parse(b.lastSeenAt || b.unboundAt) - Date.parse(a.lastSeenAt || a.unboundAt));
    return { generatedAt: this.now(), devices };
  }

  async authenticateTvDiagnosticUpload(actor: unknown, headers: Record<string, string | string[] | undefined>) {
    return this.verifyDiagnostic(actor,headers,'diagnostics');
  }
  async authenticateInternalTvDiagnosticUpload(actor: unknown, headers: Record<string, string | string[] | undefined>) {
    return this.verifyDiagnostic(actor,headers,'lookup');
  }
  private async verifyDiagnostic(actor: unknown, headers: Record<string, string | string[] | undefined>, action: 'diagnostics' | 'lookup') {
    const header = (key: string) => typeof headers[key] === 'string' ? headers[key] as string : '';
    const deviceId = header('x-infini-device-id'), ns = header('x-infini-namespace'), screen = Number(header('x-infini-screen-number'));
    const appVersion = header('x-infini-app-version');
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(deviceId) || !/^[A-Za-z0-9_-]{1,80}$/.test(ns) ||
        !/^[A-Za-z0-9._-]{1,40}$/.test(appVersion) || !Number.isInteger(screen) || screen < 1 || screen > 5) {
      throw new DeviceRegistryError('DEVICE_IDENTITY_MISMATCH', 403);
    }
    await this.permit(actor, action, { deviceId, accountNamespace: ns, screenNumber: screen });
    return this.transaction(async tx => {
      const value = await lockDevice(tx, deviceId);
      if (!value || !value.accountNamespace || value.accountNamespace !== ns || value.screenNumber !== screen) throw new DeviceRegistryError('DEVICE_IDENTITY_MISMATCH', 403);
      await this.verify(tx, value, header('x-infini-pair-token'));
      return { deviceId, accountNamespace: ns, screenNumber: screen, appVersion };
    });
  }

  async requestDeviceTask(actor: unknown, action: 'clear-cache' | 'install-package', payload: DevicePayload, requestedNamespace: string,
    source: DeviceCommandSource = 'coach-web', operationId = randomUUID()) {
    this.source(source);
    if (!['clear-cache','install-package'].includes(action)) throw new DeviceRegistryError('INVALID_DEVICE_TASK',400);
    const ns = namespace(requestedNamespace);
    if (!ns) throw new DeviceRegistryError('INVALID_NAMESPACE', 400);
    await this.permit(actor, action, { deviceId: text(payload.deviceId), accountNamespace: ns });
    const session = await this.dependency(() => this.ports.sessions.current(ns));
    if (session && ACTIVE.includes(session.state.toUpperCase())) throw new DeviceRegistryError('VENUE_SESSION_ACTIVE', 409);
    return this.transaction(async tx => {
      const value = await this.target(tx, payload, ns);
      if (!value || (value.accountNamespace !== ns && (value.accountNamespace || value.previousAccountNamespace !== ns))) throw new DeviceRegistryError('DEVICE_NOT_FOUND', 404);
      await this.permit(actor, action, this.scope(value));
      await this.venue(ns,tx);
      if (!snapshot(value, this.clock()).online || value.playbackState !== 'IDLE') throw new DeviceRegistryError('DEVICE_NOT_IDLE_ONLINE', 409);
      let appPackage = null;
      if (action === 'install-package') {
        const id = Number(payload.packageId);
        if (!Number.isSafeInteger(id) || id < 1) throw new DeviceRegistryError('INVALID_PACKAGE_ID', 400);
        appPackage = await this.dependency(() => this.ports.packages.byId(id));
        if (!appPackage || appPackage.id !== id) throw new DeviceRegistryError('PACKAGE_NOT_FOUND', 404);
        if (appPackage.platform !== 'tv') throw new DeviceRegistryError('PACKAGE_NOT_TV', 409);
      }
      const command = { type: action === 'clear-cache' ? 'clear_cache' : 'install_app_update', source,
        deviceId: value.deviceId, screenNumber: value.screenNumber, accountNamespace: ns, venueId: ns, requestedAt: this.clock(),
        ...(appPackage ? { packageId: appPackage.id, platform: appPackage.platform, version: appPackage.version, label: appPackage.label,
          filename: appPackage.filename, checksum: appPackage.checksum, sizeBytes: appPackage.sizeBytes, downloadUrl: appPackage.downloadPath } : {}) };
      // Installed clients have no idempotency key. Coalesce an identical task on
      // this binding for the bounded command lifetime, including a lost HTTP ACK.
      const duplicate = (await tx.query(`SELECT j.id,j.operation_id,j.payload FROM device_jobs j
        JOIN device_job_dispatch d ON d.job_id=j.id WHERE j.screen_id=$1 AND j.binding_revision=$2
        AND j.command_type=$3 AND j.account_namespace=$4 AND j.status IN ('pending','sent','failed')
        AND d.state IN ('pending','claimed','in_flight','published','unknown')
        AND (d.expires_at_ms>floor(extract(epoch FROM clock_timestamp())*1000)::bigint OR d.state IN ('in_flight','unknown'))
        AND (j.payload::jsonb-'requestedAt')=($5::jsonb-'requestedAt') ORDER BY d.ordinal LIMIT 1`,
        [value.id,value.revision,command.type,ns,JSON.stringify(command)])).rows[0];
      if(duplicate) return {jobId:duplicate.id,operationId:duplicate.operation_id,status:'pending' as const,
        command:JSON.parse(duplicate.payload),...(appPackage ? {package:appPackage} : {})};
      const jobId = await this.queue(tx, value, command.type, ns, command, operationId);
      return { jobId, operationId, status: 'pending' as const, command, ...(appPackage ? { package: appPackage } : {}) };
    });
  }

  async findVenueById(actor: unknown, id: string) {
    await this.permit(actor, 'list-screens', { venueId: id });
    return this.dependency(() => this.ports.venues.byId(id));
  }

  async findTvScreen(actor: unknown, payload: DevicePayload, accountNamespace = '') {
    const ns = namespace(accountNamespace), deviceId = text(payload.deviceId), screen = Number(payload.screenNumber);
    if (!deviceId && (!ns || !Number.isInteger(screen) || screen < 1 || screen > 5)) throw new DeviceRegistryError('INVALID_DEVICE_LOOKUP',400);
    await this.permit(actor, 'lookup', { deviceId, accountNamespace: ns, screenNumber: Number.isInteger(screen) ? screen : undefined });
    return this.transaction(async tx => {
      const rows = deviceId ? await tx.query('SELECT * FROM device_screens WHERE device_id=$1', [deviceId])
        : await tx.query('SELECT * FROM device_screens WHERE account_namespace=$1 AND screen_number=$2', [ns, screen]);
      if (!rows.rows[0]) return null;
      const value = record(rows.rows[0]);
      if (ns && value.accountNamespace !== ns && (value.accountNamespace || value.previousAccountNamespace !== ns)) return null;
      await this.permit(actor, 'lookup', this.scope(value));
      return snapshot(value, this.clock());
    });
  }

  async listOperationJobs(actor: unknown, operationId: string) {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(operationId)) throw new DeviceRegistryError('INVALID_OPERATION_ID',400);
    await this.permit(actor, 'delivery-read', {});
    return this.transaction(async tx => {
      const rows = await tx.query(`SELECT j.*,s.device_id FROM device_jobs j JOIN device_screens s ON s.id=j.screen_id
        WHERE j.operation_id=$1 ORDER BY j.created_at,j.id`, [operationId]);
      return rows.rows.map(row => ({ jobId: row.id, operationId: row.operation_id, deviceId: row.device_id,
        bindingRevision: String(row.binding_revision), accountNamespace: row.account_namespace, commandType: row.command_type,
        payload: JSON.parse(row.payload), status: row.status, createdAt: row.created_at }));
    });
  }

  /** Matches legacy findTvScreenForRequest: case-insensitive device ID within an
   * explicit namespace, OR that namespace's physical slot. No global default. */
  async lookupTvScreenForRequest(actor: unknown, payload: DevicePayload) {
    const ns = namespace(payload.accountNamespace), deviceId = text(payload.deviceId).toUpperCase();
    const screen = Number(payload.screenNumber) || 0;
    await this.permit(actor,'lookup',{deviceId,accountNamespace:ns,screenNumber:screen});
    return this.transaction(async tx => {
      const rows = await tx.query(`SELECT * FROM device_screens WHERE
        ($1 <> '' AND upper(device_id)=$1 AND ($2='' OR account_namespace=$2)) OR
        ($2 <> '' AND $3 >= 1 AND account_namespace=$2 AND screen_number=$3)
        ORDER BY id LIMIT 1`,[deviceId,ns,screen]);
      if (!rows.rows[0]) return null;
      const value = record(rows.rows[0]);
      await this.permit(actor,'lookup',this.scope(value));
      return snapshot(value,this.clock());
    });
  }
  async resolveTvRequestNamespace(actor: unknown, payload: DevicePayload): Promise<string> {
    const requested = namespace(payload.accountNamespace);
    const matched = await this.lookupTvScreenForRequest(actor,payload);
    return namespace(matched?.accountNamespace) || requested;
  }
}
