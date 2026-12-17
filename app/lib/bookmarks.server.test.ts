import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import {
  isBookmarked,
  listBookmarks,
  toggleBookmark,
} from "./bookmarks.server";

const MONDAY = new Date(2026, 9, 5, 12, 0, 0);
const TUESDAY = new Date(2026, 9, 6, 12, 0, 0);

let db: ReturnType<typeof createTestDb>;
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

describe("toggling a Bookmark", () => {
  it("bookmarks a Lesson with no Bookmark", () => {
    expect(toggleBookmark(db, base.user.id, lessonIds[0], MONDAY)).toBe(true);
    expect(isBookmarked(db, base.user.id, lessonIds[0])).toBe(true);
    expect(isBookmarked(db, base.user.id, lessonIds[1])).toBe(false);
  });

  it("removes the Bookmark when toggled again", () => {
    toggleBookmark(db, base.user.id, lessonIds[0], MONDAY);

    expect(toggleBookmark(db, base.user.id, lessonIds[0], TUESDAY)).toBe(false);
    expect(isBookmarked(db, base.user.id, lessonIds[0])).toBe(false);
  });

  it("leaves another person's Bookmark on the same Lesson alone", () => {
    toggleBookmark(db, base.user.id, lessonIds[0], MONDAY);
    toggleBookmark(db, base.instructor.id, lessonIds[0], MONDAY);
    toggleBookmark(db, base.instructor.id, lessonIds[0], TUESDAY);

    expect(isBookmarked(db, base.user.id, lessonIds[0])).toBe(true);
  });

  it("cannot leave a Student with two Bookmarks on the same Lesson", () => {
    toggleBookmark(db, base.user.id, lessonIds[0], MONDAY);

    expect(() =>
      db
        .insert(schema.bookmarks)
        .values({ userId: base.user.id, lessonId: lessonIds[0] })
        .run()
    ).toThrow(/UNIQUE/);
  });
});

describe("listing Bookmarks", () => {
  it("lists only the Student's own, newest first, with their Lesson and Course", () => {
    toggleBookmark(db, base.user.id, lessonIds[1], MONDAY);
    toggleBookmark(db, base.user.id, lessonIds[0], TUESDAY);
    toggleBookmark(db, base.instructor.id, lessonIds[0], TUESDAY);

    expect(listBookmarks(db, base.user.id)).toMatchObject([
      {
        lessonId: lessonIds[0],
        lessonTitle: "Lesson 1",
        courseTitle: "Test Course",
        courseSlug: "test-course",
      },
      { lessonId: lessonIds[1], lessonTitle: "Lesson 2" },
    ]);
  });
});
