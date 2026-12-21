import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import {
  adjacentLessons,
  getCourseWithDetails,
  getLessonById,
  getModuleById,
  getUserById,
} from "./lesson-page.server";

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

function insertModule(courseId: number, title: string, position: number) {
  return db
    .insert(schema.modules)
    .values({ courseId, title, position })
    .returning()
    .get().id;
}

function insertLesson(moduleId: number, title: string, position: number) {
  return db
    .insert(schema.lessons)
    .values({ moduleId, title, position })
    .returning()
    .get().id;
}

describe("a course with its curriculum", () => {
  it("lists modules and their lessons by position", () => {
    const second = insertModule(base.course.id, "Second", 2);
    const first = insertModule(base.course.id, "First", 1);
    const b = insertLesson(first, "B", 2);
    const a = insertLesson(first, "A", 1);
    const c = insertLesson(second, "C", 1);

    const course = getCourseWithDetails(db, base.course.id);

    expect(course).toMatchObject({
      id: base.course.id,
      instructorName: "Test Instructor",
      categoryName: "Programming",
    });
    expect(
      course?.modules.map((m) => [m.title, m.lessons.map((l) => l.id)])
    ).toEqual([
      ["First", [a, b]],
      ["Second", [c]],
    ]);
  });

  it("has no modules before any are added", () => {
    expect(getCourseWithDetails(db, base.course.id)?.modules).toEqual([]);
  });

  it("is null for an unknown course", () => {
    expect(getCourseWithDetails(db, 999)).toBeNull();
  });
});

describe("lessons either side", () => {
  it("crosses module boundaries, and stops at each end", () => {
    const first = insertModule(base.course.id, "First", 1);
    const second = insertModule(base.course.id, "Second", 2);
    const a = insertLesson(first, "A", 1);
    const b = insertLesson(second, "B", 1);
    const c = insertLesson(second, "C", 2);
    const course = getCourseWithDetails(db, base.course.id);
    if (!course) throw new Error("no course");

    expect(adjacentLessons(course, a)).toEqual({
      prevLesson: null,
      nextLesson: {
        id: b,
        title: "B",
        moduleId: second,
        moduleTitle: "Second",
      },
    });
    expect(adjacentLessons(course, b)).toMatchObject({
      prevLesson: { id: a, moduleTitle: "First" },
      nextLesson: { id: c },
    });
    expect(adjacentLessons(course, c)).toMatchObject({
      prevLesson: { id: b },
      nextLesson: null,
    });
  });
});

describe("single rows", () => {
  it("are found by id, or not at all", () => {
    const moduleId = insertModule(base.course.id, "First", 1);
    const lessonId = insertLesson(moduleId, "A", 1);

    expect(getLessonById(db, lessonId)?.title).toBe("A");
    expect(getModuleById(db, moduleId)?.title).toBe("First");
    expect(getUserById(db, base.user.id)?.name).toBe("Test User");
    expect(getLessonById(db, 999)).toBeUndefined();
  });
});
