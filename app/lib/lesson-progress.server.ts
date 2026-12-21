import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import {
  lessonProgress,
  lessons,
  modules,
  videoWatchEvents,
  LessonProgressStatus,
} from "~/db/schema";
import { and, desc, eq, or, sql } from "drizzle-orm";

export type Db = BetterSQLite3Database<typeof schema>;

/** One learner on one lesson. */
export type LearnerLesson = { userId: number; lessonId: number };

export function getLessonProgress(db: Db, { userId, lessonId }: LearnerLesson) {
  return db
    .select()
    .from(lessonProgress)
    .where(
      and(
        eq(lessonProgress.userId, userId),
        eq(lessonProgress.lessonId, lessonId)
      )
    )
    .get();
}

export function getLessonProgressForCourse(
  db: Db,
  userId: number,
  courseId: number
) {
  const courseModules = db
    .select({ id: modules.id })
    .from(modules)
    .where(eq(modules.courseId, courseId))
    .all();

  if (courseModules.length === 0) return [];

  const courseLessons = db
    .select({ id: lessons.id })
    .from(lessons)
    .where(or(...courseModules.map((m) => eq(lessons.moduleId, m.id))))
    .all();

  if (courseLessons.length === 0) return [];

  return db
    .select()
    .from(lessonProgress)
    .where(
      and(
        eq(lessonProgress.userId, userId),
        or(...courseLessons.map((l) => eq(lessonProgress.lessonId, l.id)))
      )
    )
    .all();
}

export function markLessonComplete(
  db: Db,
  { userId, lessonId }: LearnerLesson,
  now: Date
) {
  const existing = getLessonProgress(db, { userId, lessonId });

  if (existing) {
    return db
      .update(lessonProgress)
      .set({
        status: LessonProgressStatus.Completed,
        completedAt: now.toISOString(),
      })
      .where(eq(lessonProgress.id, existing.id))
      .returning()
      .get();
  }

  return db
    .insert(lessonProgress)
    .values({
      userId,
      lessonId,
      status: LessonProgressStatus.Completed,
      completedAt: now.toISOString(),
    })
    .returning()
    .get();
}

export function markLessonInProgress(
  db: Db,
  { userId, lessonId }: LearnerLesson
) {
  const existing = getLessonProgress(db, { userId, lessonId });

  if (existing) {
    if (existing.status === LessonProgressStatus.Completed) {
      return existing;
    }
    return db
      .update(lessonProgress)
      .set({ status: LessonProgressStatus.InProgress })
      .where(eq(lessonProgress.id, existing.id))
      .returning()
      .get();
  }

  return db
    .insert(lessonProgress)
    .values({
      userId,
      lessonId,
      status: LessonProgressStatus.InProgress,
    })
    .returning()
    .get();
}

export function getLastWatchPosition(
  db: Db,
  { userId, lessonId }: LearnerLesson
) {
  const lastEvent = db
    .select()
    .from(videoWatchEvents)
    .where(
      and(
        eq(videoWatchEvents.userId, userId),
        eq(videoWatchEvents.lessonId, lessonId)
      )
    )
    .orderBy(desc(videoWatchEvents.createdAt))
    .limit(1)
    .get();

  return lastEvent?.positionSeconds ?? 0;
}

export function calculateWatchProgress(
  db: Db,
  { userId, lessonId }: LearnerLesson,
  videoDurationSeconds: number
) {
  if (videoDurationSeconds <= 0) return 0;

  const result = db
    .select({ maxPos: sql<number>`max(${videoWatchEvents.positionSeconds})` })
    .from(videoWatchEvents)
    .where(
      and(
        eq(videoWatchEvents.userId, userId),
        eq(videoWatchEvents.lessonId, lessonId)
      )
    )
    .get();

  const maxPosition = result?.maxPos ?? 0;

  return Math.min(Math.round((maxPosition / videoDurationSeconds) * 100), 100);
}

export type LearnerProgress = {
  lessonStatus: string | null;
  lastWatchPosition: number;
  watchProgress: number;
  lessonProgressMap: Record<number, string>;
};

export const NO_PROGRESS: LearnerProgress = {
  lessonStatus: null,
  lastWatchPosition: 0,
  watchProgress: 0,
  lessonProgressMap: {},
};

type VisitedLesson = {
  id: number;
  videoUrl: string | null;
  durationMinutes: number | null;
};

function readWatchState(db: Db, userId: number, lesson: VisitedLesson) {
  if (!lesson.videoUrl) return { lastWatchPosition: 0, watchProgress: 0 };
  const videoDurationSeconds = (lesson.durationMinutes ?? 0) * 60;
  return {
    lastWatchPosition: getLastWatchPosition(db, {
      userId,
      lessonId: lesson.id,
    }),
    watchProgress:
      videoDurationSeconds > 0
        ? calculateWatchProgress(
            db,
            { userId, lessonId: lesson.id },
            videoDurationSeconds
          )
        : 0,
  };
}

/**
 * Marks the lesson in progress for this learner, then reads their progress
 * through the course and their place in the lesson's video.
 */
export function visitLesson(
  db: Db,
  { userId, courseId }: { userId: number; courseId: number },
  lesson: VisitedLesson
): LearnerProgress {
  markLessonInProgress(db, { userId, lessonId: lesson.id });
  const lessonProgressMap: Record<number, string> = {};
  for (const record of getLessonProgressForCourse(db, userId, courseId)) {
    lessonProgressMap[record.lessonId] = record.status;
  }
  return {
    lessonStatus:
      getLessonProgress(db, { userId, lessonId: lesson.id })?.status ?? null,
    lessonProgressMap,
    ...readWatchState(db, userId, lesson),
  };
}
