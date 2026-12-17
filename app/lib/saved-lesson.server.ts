import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { courses, lessons, modules } from "~/db/schema";

export type Db = BetterSQLite3Database<typeof schema>;

/**
 * What a row on the Saved page shows about its Lesson. Select these from a
 * query that joins lessons, modules and courses.
 */
export const savedLessonColumns = {
  lessonId: lessons.id,
  lessonTitle: lessons.title,
  moduleTitle: modules.title,
  courseTitle: courses.title,
  courseSlug: courses.slug,
};
