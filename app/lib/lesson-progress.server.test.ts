import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { LessonProgressStatus } from "~/db/schema";
import {
  getLessonProgress,
  markLessonComplete,
  NO_PROGRESS,
  visitLesson,
} from "./lesson-progress.server";

const NOW = new Date("2026-10-06T12:00:00.000Z");

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let lessonIds: number[];

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();
  lessonIds = [1, 2].map(
    (position) =>
      db
        .insert(schema.lessons)
        .values({ moduleId: module.id, title: `Lesson ${position}`, position })
        .returning()
        .get().id
  );
});

function lesson(
  id: number,
  video: { videoUrl?: string; durationMinutes?: number } = {}
) {
  return {
    id,
    videoUrl: video.videoUrl ?? null,
    durationMinutes: video.durationMinutes ?? null,
  };
}

let watchEvents = 0;

/** Records a watch event, each one a minute after the last. */
function watched(lessonId: number, positionSeconds: number) {
  watchEvents += 1;
  db.insert(schema.videoWatchEvents)
    .values({
      userId: base.user.id,
      lessonId,
      eventType: "progress",
      positionSeconds,
      createdAt: new Date(NOW.getTime() + watchEvents * 60_000).toISOString(),
    })
    .run();
}

function visit(lessonId: number, video = {}) {
  return visitLesson(
    db,
    { userId: base.user.id, courseId: base.course.id },
    lesson(lessonId, video)
  );
}

describe("visiting a lesson", () => {
  it("marks it in progress and maps the course's progress", () => {
    markLessonComplete(
      db,
      { userId: base.user.id, lessonId: lessonIds[1] },
      NOW
    );

    expect(visit(lessonIds[0])).toEqual({
      lessonStatus: LessonProgressStatus.InProgress,
      lessonProgressMap: {
        [lessonIds[0]]: LessonProgressStatus.InProgress,
        [lessonIds[1]]: LessonProgressStatus.Completed,
      },
      lastWatchPosition: 0,
      watchProgress: 0,
    });
  });

  it("maps only this course's lessons, and only this learner's progress", () => {
    const otherCourse = db
      .insert(schema.courses)
      .values({ ...base.course, id: undefined, slug: "other-course" })
      .returning()
      .get();
    const otherModule = db
      .insert(schema.modules)
      .values({ courseId: otherCourse.id, title: "Other", position: 1 })
      .returning()
      .get();
    const otherLesson = db
      .insert(schema.lessons)
      .values({ moduleId: otherModule.id, title: "Other", position: 1 })
      .returning()
      .get();
    markLessonComplete(
      db,
      { userId: base.user.id, lessonId: otherLesson.id },
      NOW
    );
    markLessonComplete(
      db,
      { userId: base.instructor.id, lessonId: lessonIds[1] },
      NOW
    );

    expect(visit(lessonIds[0]).lessonProgressMap).toEqual({
      [lessonIds[0]]: LessonProgressStatus.InProgress,
    });
  });

  it("starts a video the learner has not watched at the beginning", () => {
    expect(
      visit(lessonIds[0], {
        videoUrl: "https://example.com/v",
        durationMinutes: 4,
      })
    ).toMatchObject({ lastWatchPosition: 0, watchProgress: 0 });
  });

  it("leaves a completed lesson completed", () => {
    markLessonComplete(
      db,
      { userId: base.user.id, lessonId: lessonIds[0] },
      NOW
    );
    expect(visit(lessonIds[0]).lessonStatus).toBe(
      LessonProgressStatus.Completed
    );
  });

  it("moves a lesson back to in progress from any other status", () => {
    db.insert(schema.lessonProgress)
      .values({
        userId: base.user.id,
        lessonId: lessonIds[0],
        status: LessonProgressStatus.NotStarted,
      })
      .run();
    expect(visit(lessonIds[0]).lessonStatus).toBe(
      LessonProgressStatus.InProgress
    );
  });

  it("reads where the learner got to in the video, as a share of its length", () => {
    watched(lessonIds[0], 30);
    watched(lessonIds[0], 90);
    watched(lessonIds[0], 60);

    const progress = visit(lessonIds[0], {
      videoUrl: "https://example.com/v",
      durationMinutes: 4,
    });

    expect(progress.lastWatchPosition).toBe(60);
    expect(progress.watchProgress).toBe(38);
  });

  it("caps watch progress at 100%", () => {
    watched(lessonIds[0], 600);
    const progress = visit(lessonIds[0], {
      videoUrl: "https://example.com/v",
      durationMinutes: 1,
    });
    expect(progress.watchProgress).toBe(100);
  });

  it("has no watch progress for a video with no length", () => {
    watched(lessonIds[0], 30);
    const progress = visit(lessonIds[0], { videoUrl: "https://example.com/v" });
    expect(progress.lastWatchPosition).toBe(30);
    expect(progress.watchProgress).toBe(0);
  });

  it("reads no watch state for a lesson without a video", () => {
    watched(lessonIds[0], 30);
    expect(visit(lessonIds[0], { durationMinutes: 4 })).toMatchObject({
      lastWatchPosition: 0,
      watchProgress: 0,
    });
  });

  it("starts from nothing for someone who records no progress", () => {
    expect(NO_PROGRESS).toEqual({
      lessonStatus: null,
      lastWatchPosition: 0,
      watchProgress: 0,
      lessonProgressMap: {},
    });
  });
});

describe("completing a lesson", () => {
  const at = () => ({ userId: base.user.id, lessonId: lessonIds[0] });

  it("records the moment it was completed", () => {
    markLessonComplete(db, at(), NOW);
    expect(getLessonProgress(db, at())).toMatchObject({
      status: LessonProgressStatus.Completed,
      completedAt: NOW.toISOString(),
    });
  });

  it("completes a lesson already in progress, without a second row", () => {
    visit(lessonIds[0]);
    markLessonComplete(db, at(), NOW);
    expect(db.select().from(schema.lessonProgress).all()).toMatchObject([
      {
        status: LessonProgressStatus.Completed,
        completedAt: NOW.toISOString(),
      },
    ]);
  });
});
