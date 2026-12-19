import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { markdown } from "~/lib/text";
import { createComment, deleteComment } from "./comments.server";
import { fakeNotifications } from "./notifications.fake.server";
import {
  getInstructorAnalytics,
  type AnalyticsAsk,
  type AnalyticsViewer,
} from "./instructor-analytics.server";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const DAY = 86_400_000;

function daysBefore(days: number) {
  return new Date(NOW.getTime() - days * DAY);
}

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

function addInstructorWithCourse(name: string) {
  const instructor = db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: schema.UserRole.Instructor,
    })
    .returning()
    .get();
  const course = db
    .insert(schema.courses)
    .values({
      title: `${name}'s Course`,
      slug: `${name.toLowerCase()}-course`,
      description: "A course",
      salesCopy: markdown("Sales copy"),
      instructorId: instructor.id,
      categoryId: base.category.id,
      status: schema.CourseStatus.Published,
    })
    .returning()
    .get();
  return { instructor, course };
}

function addPlatformAdmin() {
  return db
    .insert(schema.users)
    .values({
      name: "Admin",
      email: "admin@example.com",
      role: schema.UserRole.Admin,
    })
    .returning()
    .get();
}

function addLesson(courseId: number) {
  const mod = db
    .insert(schema.modules)
    .values({ courseId, title: "Module 1", position: 1 })
    .returning()
    .get();
  return db
    .insert(schema.lessons)
    .values({ moduleId: mod.id, title: "Lesson 1", position: 1 })
    .returning()
    .get();
}

function addPurchase(courseId: number, amountPaid: number, at: Date) {
  db.insert(schema.purchases)
    .values({
      userId: base.user.id,
      courseId,
      amountPaid,
      createdAt: at.toISOString(),
    })
    .run();
}

async function ask(lessonId: number, authorId: number, at: Date) {
  const result = await createComment(
    db,
    authorId,
    lessonId,
    null,
    "How does this work?",
    at,
    fakeNotifications()
  );
  if (!result.ok) throw new Error(result.error);
  return result.comment;
}

async function reply(lessonId: number, questionId: number, authorId: number) {
  const result = await createComment(
    db,
    authorId,
    lessonId,
    questionId,
    "Like this.",
    NOW,
    fakeNotifications()
  );
  if (!result.ok) throw new Error(result.error);
  return result.comment;
}

function analyticsFor(viewer: AnalyticsViewer, askFor: Partial<AnalyticsAsk>) {
  return getInstructorAnalytics(
    db,
    viewer,
    { range: "30d", instructorId: null, courseId: null, ...askFor },
    NOW
  );
}

function asInstructor(): AnalyticsViewer {
  return { userId: base.instructor.id, isPlatformAdmin: false };
}

describe("getInstructorAnalytics", () => {
  describe("whose figures a viewer sees", () => {
    it("pins an Instructor to their own figures, whoever they ask for", () => {
      const other = addInstructorWithCourse("Other");

      const result = getInstructorAnalytics(
        db,
        { userId: base.instructor.id, isPlatformAdmin: false },
        { range: "30d", instructorId: other.instructor.id, courseId: null },
        NOW
      );

      expect(result.instructorId).toBe(base.instructor.id);
      expect(result.courseOptions).toEqual([
        { courseId: base.course.id, title: "Test Course" },
      ]);
    });

    it("shows a Platform Admin every Instructor when none is picked", () => {
      const other = addInstructorWithCourse("Other");
      const admin = addPlatformAdmin();

      const result = analyticsFor(
        { userId: admin.id, isPlatformAdmin: true },
        {}
      );

      expect(result.instructorId).toBeNull();
      expect(result.courseOptions.map((c) => c.courseId)).toEqual([
        other.course.id,
        base.course.id,
      ]);
    });

    it("shows a Platform Admin the Instructor they pick", () => {
      const other = addInstructorWithCourse("Other");
      const admin = addPlatformAdmin();

      const result = analyticsFor(
        { userId: admin.id, isPlatformAdmin: true },
        { instructorId: other.instructor.id }
      );

      expect(result.instructorId).toBe(other.instructor.id);
      expect(result.courseOptions.map((c) => c.courseId)).toEqual([
        other.course.id,
      ]);
    });
  });

  describe("which course the course tab opens", () => {
    it("refuses another Instructor's course and leaves every course panel empty", () => {
      const other = addInstructorWithCourse("Other");

      const result = analyticsFor(asInstructor(), {
        courseId: other.course.id,
      });

      expect(result.selectedCourseId).toBeNull();
      expect(result.progress).toBeNull();
      expect(result.funnel).toBeNull();
      expect(result.quizzes).toBeNull();
      expect(result.countries).toBeNull();
    });

    it("opens the Instructor's own course", () => {
      const result = analyticsFor(asInstructor(), {
        courseId: base.course.id,
      });

      expect(result.selectedCourseId).toBe(base.course.id);
      expect(result.funnel).not.toBeNull();
    });
  });

  describe("the time range", () => {
    it("counts a purchase inside the window and leaves out one before it", () => {
      addPurchase(base.course.id, 10_000, daysBefore(29));
      addPurchase(base.course.id, 5_000, daysBefore(31));

      const result = analyticsFor(asInstructor(), { range: "30d" });

      expect(result.summary.purchaseCount).toBe(1);
      expect(result.summary.grossCents).toBe(10_000);
    });

    it("counts every purchase for all time", () => {
      addPurchase(base.course.id, 10_000, daysBefore(29));
      addPurchase(base.course.id, 5_000, daysBefore(400));

      const result = analyticsFor(asInstructor(), { range: "all" });

      expect(result.summary.purchaseCount).toBe(2);
      expect(result.summary.grossCents).toBe(15_000);
    });
  });

  describe("unanswered Discussion Questions", () => {
    it("counts a Student's question nobody has answered", async () => {
      const lesson = addLesson(base.course.id);
      await ask(lesson.id, base.user.id, daysBefore(1));

      const result = analyticsFor(asInstructor(), {});

      expect(result.questions).toEqual({ inRange: 1, older: 0 });
    });

    it("stops counting a question once the course's Instructor replies", async () => {
      const lesson = addLesson(base.course.id);
      const question = await ask(lesson.id, base.user.id, daysBefore(1));
      await reply(lesson.id, question.id, base.instructor.id);

      const result = analyticsFor(asInstructor(), {});

      expect(result.questions).toEqual({ inRange: 0, older: 0 });
    });

    it("counts the question again when the Instructor's reply is deleted", async () => {
      const lesson = addLesson(base.course.id);
      const question = await ask(lesson.id, base.user.id, daysBefore(1));
      const answer = await reply(lesson.id, question.id, base.instructor.id);
      await deleteComment(
        db,
        answer.id,
        base.instructor.id,
        true,
        NOW,
        fakeNotifications()
      );

      const result = analyticsFor(asInstructor(), {});

      expect(result.questions).toEqual({ inRange: 1, older: 0 });
    });

    it("leaves out a question the Instructor asked themselves", async () => {
      const lesson = addLesson(base.course.id);
      await ask(lesson.id, base.instructor.id, daysBefore(1));

      const result = analyticsFor(asInstructor(), {});

      expect(result.questions).toEqual({ inRange: 0, older: 0 });
    });

    it("still reports a question older than the range, as older", async () => {
      const lesson = addLesson(base.course.id);
      await ask(lesson.id, base.user.id, daysBefore(40));

      const result = analyticsFor(asInstructor(), { range: "30d" });

      expect(result.questions).toEqual({ inRange: 0, older: 1 });
    });
  });

  describe("revenue", () => {
    it("lists only the viewer's courses, biggest earner first", () => {
      const second = db
        .insert(schema.courses)
        .values({
          title: "Second Course",
          slug: "second-course",
          description: "Another course",
          salesCopy: markdown("Sales copy"),
          instructorId: base.instructor.id,
          categoryId: base.category.id,
          status: schema.CourseStatus.Published,
        })
        .returning()
        .get();
      const other = addInstructorWithCourse("Other");
      addPurchase(base.course.id, 2_000, daysBefore(1));
      addPurchase(second.id, 9_000, daysBefore(1));
      addPurchase(other.course.id, 50_000, daysBefore(1));

      const result = analyticsFor(asInstructor(), {});

      expect(result.courses.map((c) => [c.courseId, c.grossCents])).toEqual([
        [second.id, 9_000],
        [base.course.id, 2_000],
      ]);
    });
  });

  describe("the publish-your-first-course prompt", () => {
    it("shows for an Instructor with no Published course", () => {
      const draft = addInstructorWithCourse("Drafty");
      db.update(schema.courses)
        .set({ status: schema.CourseStatus.Draft })
        .where(eq(schema.courses.id, draft.course.id))
        .run();

      const result = analyticsFor(
        { userId: draft.instructor.id, isPlatformAdmin: false },
        {}
      );

      expect(result.unpublished).toBe(true);
    });

    it("stays hidden once the Instructor has a Published course", () => {
      const result = analyticsFor(asInstructor(), {});

      expect(result.unpublished).toBe(false);
    });
  });
});
