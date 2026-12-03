import type { PgExecutor } from "../../data/postgres/index.js";
import { assertJsonValue, packageId } from "../course-catalog/model.js";
import type { ScheduleRecord, ScheduleUnitOfWork } from "./ports.js";

const fields = ["id", "courseId", "coursePackageId", "courseName", "version", "beginTime", "duration"];
const columns = ["course_id", "course_package_id", "course_name", "version", "begin_time", "begin_at", "duration", "absent_fields", "extensions"];

export class ScheduleTransaction {
  constructor(readonly tx: PgExecutor) {}
  async records(start?: string, end?: string, timeZone = "Asia/Shanghai") {
    const result = await this.tx.query(`SELECT * FROM course_schedules${start === undefined ? "" :
      " WHERE begin_at >= ($1::date::timestamp AT TIME ZONE $3) AND begin_at < ($2::date::timestamp AT TIME ZONE $3)"} ORDER BY source_ordinal`,
    start === undefined ? [] : [start, end, timeZone]);
    return result.rows.map(row => this.decode(row));
  }
  private decode(row: Record<string, any>): ScheduleRecord {
    const record: ScheduleRecord = { ...row.extensions, id: packageId(row.id),
      courseId: row.course_id === null ? null : Number(row.course_id),
      coursePackageId: row.course_package_id === null ? null : Number(row.course_package_id),
      courseName: row.course_name, version: row.version, beginTime: row.begin_time, duration: row.duration };
    for (const field of row.absent_fields) delete record[field];
    return record;
  }
  async get(id: number) {
    const { rows } = await this.tx.query("SELECT * FROM course_schedules WHERE id = $1", [id]);
    return rows.length ? this.decode(rows[0]) : null;
  }
  private values(record: Omit<ScheduleRecord, "id">) {
    assertJsonValue(record);
    for (const field of ["courseId", "coursePackageId"]) {
      if (record[field] != null && (!Number.isSafeInteger(record[field]) || Number(record[field]) < 0)) throw new Error(`Invalid ${field}`);
    }
    for (const field of ["courseName", "version", "beginTime"]) {
      if (record[field] != null && typeof record[field] !== "string") throw new Error(`Invalid ${field}`);
    }
    if (record.duration != null && typeof record.duration !== "number") throw new Error("Invalid duration");
    const begin = typeof record.beginTime === "string" ? Date.parse(record.beginTime) : NaN;
    return [record.courseId ?? null, record.coursePackageId ?? null, record.courseName ?? null, record.version ?? null,
      record.beginTime ?? null, Number.isFinite(begin) ? new Date(begin).toISOString() : null, record.duration ?? null,
      JSON.stringify(fields.filter(field => field !== "id" && !Object.hasOwn(record, field))),
      JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key]) => !fields.includes(key))))];
  }
  async insert(record: Omit<ScheduleRecord, "id">, id?: number, sourceOrdinal?: number) {
    if (id !== undefined) packageId(id);
    const { rows } = await this.tx.query("SELECT next_ordinal FROM course_schedule_guard WHERE singleton_id = 1");
    const next = Number(rows[0].next_ordinal);
    const ordinal = sourceOrdinal ?? next;
    if (!Number.isSafeInteger(ordinal) || ordinal < 0 || !Number.isSafeInteger(Math.max(next, ordinal + 1))) throw new Error("Invalid source ordinal");
    await this.tx.query("UPDATE course_schedule_guard SET next_ordinal = $1 WHERE singleton_id = 1", [Math.max(next, ordinal + 1)]);
    const result = await this.tx.query<{ id: string }>(
      `INSERT INTO course_schedules (id, source_ordinal, ${columns.join(", ")}) VALUES (${id === undefined ? "DEFAULT" : "$11"}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [ordinal, ...this.values(record), ...(id === undefined ? [] : [id])]);
    const assigned = packageId(result.rows[0].id);
    if (id !== undefined) await this.tx.query("SELECT setval(pg_get_serial_sequence('course_schedules', 'id'), GREATEST($1::bigint, nextval(pg_get_serial_sequence('course_schedules', 'id'))), true)", [id]);
    return { ...record, id: assigned } as ScheduleRecord;
  }
  async update(record: ScheduleRecord) {
    await this.tx.query(`UPDATE course_schedules SET ${columns.map((column, index) => `${column} = $${index + 1}`).join(", ")} WHERE id = $10`,
      [...this.values(record), record.id]);
    return record;
  }
  async delete(ids: number[]) {
    if (ids.length) await this.tx.query("DELETE FROM course_schedules WHERE id = ANY($1::bigint[])", [ids]);
  }
}

export class ScheduleRepository {
  constructor(private readonly uow: ScheduleUnitOfWork) {}
  transaction<T>(write: boolean, work: (session: ScheduleTransaction) => Promise<T>) {
    return this.uow.transaction(tx => this.inTransaction(tx, write, work));
  }
  /** Caller owns commit/rollback. Composed writes must take UPDATE before any read. */
  async inTransaction<T>(tx: PgExecutor, write: boolean, work: (session: ScheduleTransaction) => Promise<T>) {
    const result = await tx.query(`SELECT singleton_id FROM course_schedule_guard WHERE singleton_id = 1 FOR ${write ? "UPDATE" : "SHARE"}`);
    if (result.rowCount !== 1) throw new Error("Schedule migration/guard missing");
    return work(new ScheduleTransaction(tx));
  }
  importSchedules(records: ScheduleRecord[], firstSourceOrdinal = 0) {
    return this.transaction(true, async session => {
      const imported: ScheduleRecord[] = [];
      for (const [index, record] of records.entries()) {
        imported.push(await session.insert(record, record.id, firstSourceOrdinal + index));
      }
      return imported;
    });
  }
  getScheduleRecord(id: number) {
    return this.transaction(false, session => session.get(packageId(id)));
  }
}
