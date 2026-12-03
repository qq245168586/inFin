import { sortByNewest } from "../../utils/record-order.js";
import { assertJsonValue, packageFields, packageId, serializeCoursePackage, type CoursePackageRecord } from "./model.js";
import type { CourseCatalogTransaction, CourseCatalogUnitOfWork, CoursePackageReferences } from "./transaction.js";

const columns = "name, description, access_scope, is_default, create_time, update_time, course_ids_null, absent_fields, extensions";

/** Independent repository: no JSON store imports, schema creation, or authorization bypass. */
export class CoursePackageRepository {
  constructor(
    private readonly uow: CourseCatalogUnitOfWork,
    private readonly references: CoursePackageReferences,
    private readonly clock = () => new Date().toISOString()
  ) {}

  private async read(tx: CourseCatalogTransaction, id?: number): Promise<CoursePackageRecord[]> {
    const { rows } = await tx.query(
      `SELECT * FROM course_packages WHERE deleted_at IS NULL${id === undefined ? "" : " AND id = $1"} ORDER BY source_ordinal FOR UPDATE`,
      id === undefined ? [] : [id]
    );
    const records: CoursePackageRecord[] = [];
    for (const row of rows) {
      const { rows: links } = await tx.query(
        "SELECT course_id FROM course_package_links WHERE package_id = $1 ORDER BY sort_order", [row.id]
      );
      const record: CoursePackageRecord = {
        ...row.extensions, id: packageId(row.id), name: row.name, description: row.description,
        accessScope: row.access_scope, isDefault: row.is_default,
        createTime: row.create_time, updateTime: row.update_time,
        courseIds: row.course_ids_null ? null : links.map(link => packageId(link.course_id))
      };
      for (const key of row.absent_fields) delete record[key];
      records.push(record);
    }
    return records;
  }

  async getRecord(id: number) {
    return this.uow.transaction(async tx => (await this.read(tx, packageId(id)))[0] ?? null);
  }

  async get(id: number) {
    const record = await this.getRecord(id);
    return record ? serializeCoursePackage(record, this.clock()) : null;
  }

  async existingPackageIds(ids: readonly number[]): Promise<number[]> {
    const requested = [...new Set(ids.map(packageId))];
    if (!requested.length) return [];
    return this.uow.transaction(async tx => {
      const result = await tx.query('SELECT id FROM course_packages WHERE deleted_at IS NULL AND id=ANY($1::bigint[])', [requested]);
      const existing = new Set(result.rows.map(row => Number(row.id)));
      return requested.filter(id => existing.has(id));
    });
  }

  async list() {
    return this.uow.transaction(async tx => sortByNewest(await this.read(tx), "updateTime")
      .map(record => serializeCoursePackage(record, this.clock())));
  }

  /** Reader is course-domain only and must use this transaction, never another schema. */
  async readScopeSnapshot<T>(readCourses: (tx: CourseCatalogTransaction) => Promise<T>) {
    return this.uow.transaction(async tx => ({ packages: await this.read(tx), courses: await readCourses(tx) }));
  }

  private async allocateOrdinal(tx: CourseCatalogTransaction, explicit?: number) {
    const { rows } = await tx.query("SELECT next_ordinal FROM course_package_order WHERE singleton_id = 1 FOR UPDATE");
    if (rows.length !== 1) throw new Error("Course package order allocator missing");
    const next = Number(rows[0].next_ordinal);
    const ordinal = explicit ?? next;
    if (!Number.isSafeInteger(ordinal) || ordinal < 0 || !Number.isSafeInteger(Math.max(next, ordinal) + 1)) {
      throw new Error("Invalid source ordinal");
    }
    await tx.query("UPDATE course_package_order SET next_ordinal = $1 WHERE singleton_id = 1", [Math.max(next, ordinal + 1)]);
    return ordinal;
  }

  private values(record: CoursePackageRecord) {
    assertJsonValue(record);
    for (const field of ["name", "description", "accessScope", "createTime", "updateTime"]) {
      if (record[field] != null && typeof record[field] !== "string") throw new Error(`Invalid ${field}`);
    }
    if (record.isDefault != null && typeof record.isDefault !== "boolean") throw new Error("Invalid isDefault");
    if (record.courseIds != null && !Array.isArray(record.courseIds)) throw new Error("Invalid courseIds");
    const extensions = Object.fromEntries(Object.entries(record).filter(([key]) => !packageFields.includes(key as any)));
    return [record.name ?? null, record.description ?? null, record.accessScope ?? null,
      record.isDefault ?? null, record.createTime ?? null, record.updateTime ?? null,
      record.courseIds === null, JSON.stringify(packageFields.filter(key => key !== "id" && !Object.hasOwn(record, key))),
      JSON.stringify(extensions)];
  }

  private async links(tx: CourseCatalogTransaction, record: CoursePackageRecord) {
    await tx.query("DELETE FROM course_package_links WHERE package_id = $1", [record.id]);
    for (const [order, id] of (record.courseIds ?? []).entries()) {
      await tx.query("INSERT INTO course_package_links (package_id, sort_order, course_id) VALUES ($1, $2, $3)",
        [record.id, order, packageId(id)]);
    }
  }

  /** Explicit restore/import API: retains IDs, null/missing fields and unknown JSON fields. */
  async insertRecord(record: CoursePackageRecord, sourceOrdinal?: number) {
    packageId(record.id);
    return this.uow.transaction(async tx => {
      const ordinal = await this.allocateOrdinal(tx, sourceOrdinal);
      await tx.query(`INSERT INTO course_packages (id, source_ordinal, ${columns}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [record.id, ordinal, ...this.values(record)]);
      await this.links(tx, record);
      // Explicit identity inserts do not advance PostgreSQL's sequence. All writers
      // take the allocator lock first; never rewind even after failed transactions.
      await tx.query("SELECT setval(pg_get_serial_sequence('course_packages', 'id'), GREATEST($1::bigint, nextval(pg_get_serial_sequence('course_packages', 'id'))), true)", [record.id]);
      return (await this.read(tx, record.id))[0];
    });
  }

  /** Legacy admin save intentionally ignores payload.courseIds, even on create. */
  async save(payload: Partial<CoursePackageRecord> = {}) {
    return this.uow.transaction(async tx => {
      // All creates take the allocator first, including absent payload IDs.
      // Updates leave their ordinal unchanged; unused allocation gaps are harmless.
      const ordinal = await this.allocateOrdinal(tx);
      const existing = payload.id ? (await this.read(tx, packageId(payload.id)))[0] : undefined;
      const now = this.clock();
      const merged = { ...existing, ...payload, id: existing?.id ?? 1,
        courseIds: existing?.courseIds || [], createTime: existing?.createTime || now, updateTime: now };
      const { courseCount: _count, ...normalized } = serializeCoursePackage(merged, now);
      const record = { ...merged, ...normalized };
      if (existing) {
        await tx.query(`UPDATE course_packages SET ${columns.split(", ").map((column, index) => `${column} = $${index + 1}`).join(", ")} WHERE id = $10`,
          [...this.values(record), existing.id]);
      } else {
        const result = await tx.query<{ id: string }>(
          `INSERT INTO course_packages (source_ordinal, ${columns}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [ordinal, ...this.values(record)]);
        record.id = packageId(result.rows[0].id);
      }
      await this.links(tx, record);
      return serializeCoursePackage(record, now);
    });
  }

  async delete(id: number): Promise<{ ok: boolean; message?: string }> {
    packageId(id);
    return this.references.withDeletionGuard(id, (refs, guardedTx) => {
      const remove = async (tx: CourseCatalogTransaction) => {
        const record = (await this.read(tx, id))[0];
        if (!record) return { ok: false, message: "课程包不存在。" };
        if (record.isDefault) return { ok: false, message: "默认课程包不能删除。" };
        if (![refs.hasVenueBindings, refs.hasSchedules, refs.hasOwnedCourses].every(value => typeof value === "boolean")) {
          throw new Error("Incomplete course package references");
        }
        if (refs.hasVenueBindings) return { ok: false, message: "课程包已绑定场馆，不能删除。" };
        if (refs.hasSchedules) return { ok: false, message: "课程包已有排课，不能删除。" };
        // Keep links and the record for historical references; ordinary reads hide tombstones.
        await tx.query("UPDATE course_packages SET deleted_at = $1 WHERE id = $2", [this.clock(), id]);
        return { ok: true };
      };
      return guardedTx ? remove(guardedTx) : this.uow.transaction(remove);
    });
  }
}
