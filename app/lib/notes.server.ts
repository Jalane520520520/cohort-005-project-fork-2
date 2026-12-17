import { and, desc, eq } from "drizzle-orm";
import { courses, lessons, modules, notes } from "~/db/schema";
import { noteBodySchema } from "~/lib/notes";
import { savedLessonColumns, type Db } from "~/lib/saved-lesson.server";

// ─── Notes ───
// A Student's own writing about a Lesson. See GLOSSARY.md for the language.
//
// A Note is private to the Student who wrote it: only pass the signed-in
// person's own id as `userId`. No Instructor or Platform Admin view may read
// Note bodies.
//
// Every function takes the database first, so tests can hand in an in-memory
// one. Uses positional parameters (project convention). Callers check content
// access.

type Note = typeof notes.$inferSelect;

function ownNote(userId: number, lessonId: number) {
  return and(eq(notes.userId, userId), eq(notes.lessonId, lessonId));
}

export function getNote(db: Db, userId: number, lessonId: number) {
  return db.select().from(notes).where(ownNote(userId, lessonId)).get();
}

export type SaveNoteResult =
  { ok: true; note: Note | null } | { ok: false; error: string };

/**
 * Writes the Student's Note on a Lesson, replacing the body of the one they
 * have. Saving an empty body deletes the Note.
 */
export function saveNote(
  db: Db,
  userId: number,
  lessonId: number,
  body: string,
  now: Date
): SaveNoteResult {
  const parsed = noteBodySchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0].message };
  }

  if (parsed.data === "") {
    db.delete(notes).where(ownNote(userId, lessonId)).run();
    return { ok: true, note: null };
  }

  const savedAt = now.toISOString();
  const note = db
    .insert(notes)
    .values({
      userId,
      lessonId,
      body: parsed.data,
      createdAt: savedAt,
      updatedAt: savedAt,
    })
    .onConflictDoUpdate({
      target: [notes.userId, notes.lessonId],
      set: { body: parsed.data, updatedAt: savedAt },
    })
    .returning()
    .get();

  return { ok: true, note };
}

/** The Student's own Notes, most recently edited first. */
export function listNotes(db: Db, userId: number) {
  return db
    .select({
      id: notes.id,
      body: notes.body,
      updatedAt: notes.updatedAt,
      ...savedLessonColumns,
    })
    .from(notes)
    .innerJoin(lessons, eq(lessons.id, notes.lessonId))
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .innerJoin(courses, eq(courses.id, modules.courseId))
    .where(eq(notes.userId, userId))
    .orderBy(desc(notes.updatedAt), desc(notes.id))
    .all();
}
