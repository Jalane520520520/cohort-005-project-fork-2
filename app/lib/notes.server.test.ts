import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { MAX_NOTE_LENGTH } from "./notes";
import { getNote, listNotes, saveNote } from "./notes.server";

const MONDAY = new Date(2026, 9, 5, 12, 0, 0);
const TUESDAY = new Date(2026, 9, 6, 12, 0, 0);
const WEDNESDAY = new Date(2026, 9, 7, 12, 0, 0);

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

describe("saving a Note", () => {
  it("writes a Note with the body trimmed and otherwise as typed", () => {
    saveNote(
      db,
      base.user.id,
      lessonIds[0],
      "  # not a\n\n*heading*  ",
      MONDAY
    );

    expect(getNote(db, base.user.id, lessonIds[0])).toMatchObject({
      body: "# not a\n\n*heading*",
      createdAt: MONDAY.toISOString(),
      updatedAt: MONDAY.toISOString(),
    });
  });

  it("replaces the body and moves the last edited time on when saved again", () => {
    saveNote(db, base.user.id, lessonIds[0], "First", MONDAY);
    saveNote(db, base.user.id, lessonIds[0], "Second", TUESDAY);

    expect(listNotes(db, base.user.id)).toHaveLength(1);
    expect(getNote(db, base.user.id, lessonIds[0])).toMatchObject({
      body: "Second",
      createdAt: MONDAY.toISOString(),
      updatedAt: TUESDAY.toISOString(),
    });
  });

  it("leaves another person's Note on the same Lesson alone", () => {
    saveNote(db, base.user.id, lessonIds[0], "Mine", MONDAY);
    saveNote(db, base.instructor.id, lessonIds[0], "Theirs", TUESDAY);
    saveNote(db, base.instructor.id, lessonIds[0], "", WEDNESDAY);

    expect(getNote(db, base.user.id, lessonIds[0])?.body).toBe("Mine");
  });

  it("accepts a Note at exactly the cap", () => {
    expect(MAX_NOTE_LENGTH).toBe(2000);
    expect(
      saveNote(db, base.user.id, lessonIds[0], "x".repeat(2000), MONDAY).ok
    ).toBe(true);
  });

  it("refuses a Note over the cap and keeps the one already there", () => {
    saveNote(db, base.user.id, lessonIds[0], "Short", MONDAY);

    expect(
      saveNote(db, base.user.id, lessonIds[0], "x".repeat(2001), TUESDAY)
    ).toEqual({ ok: false, error: "Note must be 2000 characters or fewer" });
    expect(getNote(db, base.user.id, lessonIds[0])?.body).toBe("Short");
  });

  it("deletes the Note when the body is only whitespace", () => {
    saveNote(db, base.user.id, lessonIds[0], "Short", MONDAY);

    expect(saveNote(db, base.user.id, lessonIds[0], "  \n ", TUESDAY)).toEqual({
      ok: true,
      note: null,
    });
    expect(getNote(db, base.user.id, lessonIds[0])).toBeUndefined();
  });
});

describe("listing Notes", () => {
  it("lists only the Student's own, most recently edited first, with their Lesson and Course", () => {
    saveNote(db, base.user.id, lessonIds[0], "One", MONDAY);
    saveNote(db, base.user.id, lessonIds[1], "Two", TUESDAY);
    saveNote(db, base.user.id, lessonIds[0], "One, edited", WEDNESDAY);
    saveNote(db, base.instructor.id, lessonIds[0], "Theirs", WEDNESDAY);

    expect(listNotes(db, base.user.id)).toMatchObject([
      {
        body: "One, edited",
        lessonId: lessonIds[0],
        lessonTitle: "Lesson 1",
        courseTitle: "Test Course",
        courseSlug: "test-course",
      },
      { body: "Two", lessonId: lessonIds[1], lessonTitle: "Lesson 2" },
    ]);
  });
});
