import type { ContentOptions, ContentUser } from './model.js';
import type { CourseContentRepository } from './repository.js';

export interface ContentMetadataOptions extends ContentOptions {
  courseId?: unknown; includeFullCourses?: boolean; includeSchedules?: boolean;
  includeActions?: boolean; includeTemplates?: boolean;
}
export interface CatalogMetadataPort {
  listCoursePackagesForUser(user: ContentUser | null): Promise<unknown[]>;
}
export interface SchedulesMetadataPort {
  listSchedulesByScope(scope: string, options: ContentOptions & { user: ContentUser | null }): Promise<unknown[]>;
}
export interface CourseMetadataPort {
  getMetaPayload(user: ContentUser | null, options: ContentMetadataOptions): Promise<unknown>;
}

/** Aggregate explicit owner ports; an unavailable dependency fails the whole request. */
export function createCourseMetadataService(content: CourseContentRepository, catalog: CatalogMetadataPort,
  schedules: SchedulesMetadataPort): CourseMetadataPort {
  return {
    async getMetaPayload(user, options) {
      const snapshot = await content.readEditorContent(user, options);
      const coursePackages = await catalog.listCoursePackagesForUser(user);
      const scheduleOptions = { user, ...(Number(options.coursePackageId) > 0 ? { coursePackageId: Number(options.coursePackageId) } : {}) };
      // Bounded sequential reads avoid exhausting the shared course pool during bootstrap.
      const grouped = options.includeSchedules === false ? { currentWeek: [], lastWeek: [], history: [] } : {
        currentWeek: await schedules.listSchedulesByScope('CURRENTWEEK', scheduleOptions),
        lastWeek: await schedules.listSchedulesByScope('LASTWEEK', scheduleOptions),
        history: await schedules.listSchedulesByScope('HISTORY', scheduleOptions),
      };
      return { actionTypes: snapshot.actionTypes, lessonTypes: snapshot.lessonTypes, coursePackages,
        actions: snapshot.actions, courses: snapshot.courses, coursesMode: snapshot.coursesMode,
        templates: snapshot.templates, schedules: grouped };
    },
  };
}
