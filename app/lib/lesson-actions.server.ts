import { data } from "react-router";
import { z } from "zod";
import {
  createComment,
  deleteComment,
  editComment,
} from "~/lib/comments.server";
import type { Notifications } from "~/lib/notifications.server";
import { toggleBookmark } from "~/lib/bookmarks.server";
import { saveNote } from "~/modules/lesson-notes/index.server";
import { EMPTY_NOTE_MESSAGE, MAX_NOTE_LENGTH } from "~/modules/lesson-notes";
import { markLessonComplete } from "~/lib/lesson-progress.server";
import { getCommentById, type Db } from "~/lib/lesson-thread.server";
import { computeResult, getQuizInLesson } from "~/lib/lesson-quiz.server";
import { parseFormData } from "~/lib/validation";

/** What every intent on the Lesson page acts on, once its capability is checked. */
export type LessonActionContext = {
  db: Db;
  now: Date;
  /** Opened only by the intents that notify someone. */
  notifications: () => Promise<Notifications>;
  formData: FormData;
  userId: number;
  lessonId: number;
  /** Whether the person may moderate this course's Discussions. */
  canModerate: () => boolean;
};

export const idSchema = z.coerce.number().int().positive();

const createCommentSchema = z.object({
  intent: z.literal("create-comment"),
  body: z.string(),
  parentId: z.coerce.number().int().optional(),
});

const editCommentSchema = z.object({
  intent: z.literal("edit-comment"),
  commentId: z.coerce.number().int(),
  body: z.string(),
});

const saveNoteSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, EMPTY_NOTE_MESSAGE)
    .max(
      MAX_NOTE_LENGTH,
      `Your note is over ${MAX_NOTE_LENGTH.toLocaleString("en")} characters, so it was not saved.`
    ),
});

const deleteCommentSchema = z.object({
  intent: z.literal("delete-comment"),
  commentId: z.coerce.number().int(),
});

const submitQuizSchema = z.object({ quizId: idSchema });

/** Answers arrive as fields named "question-{questionId}" holding an option id. */
function parseSelectedAnswers(formData: FormData): Record<number, number> {
  const selected: Record<number, number> = {};
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("question-")) continue;
    const questionId = idSchema.safeParse(key.slice("question-".length));
    const optionId = idSchema.safeParse(value);
    if (questionId.success && optionId.success) {
      selected[questionId.data] = optionId.data;
    }
  }
  return selected;
}

/** Scope the id to this lesson so a comment elsewhere can't be reached by posting its id to this route. */
function requireCommentInLesson(
  { db, lessonId }: LessonActionContext,
  commentId: number
) {
  const existing = getCommentById(db, commentId);
  if (!existing || existing.lessonId !== lessonId) {
    throw data("Comment not found", { status: 404 });
  }
}

async function createLessonComment(context: LessonActionContext) {
  const { db, now, formData, userId, lessonId } = context;
  const parsed = parseFormData(formData, createCommentSchema);
  if (!parsed.success) {
    return { ok: false, error: "Enter a comment before posting." };
  }
  const created = await createComment(
    db,
    userId,
    lessonId,
    parsed.data.parentId ?? null,
    parsed.data.body,
    now,
    await context.notifications()
  );
  if (!created.ok) return created;
  return { ok: true };
}

function editLessonComment(context: LessonActionContext) {
  const { db, now, formData, userId } = context;
  const parsed = parseFormData(formData, editCommentSchema);
  if (!parsed.success) {
    return { ok: false, error: "Enter a comment before saving." };
  }
  requireCommentInLesson(context, parsed.data.commentId);
  const edited = editComment(
    db,
    parsed.data.commentId,
    userId,
    parsed.data.body,
    now
  );
  if (!edited.ok) return edited;
  return { ok: true };
}

async function deleteLessonComment(context: LessonActionContext) {
  const parsed = parseFormData(context.formData, deleteCommentSchema);
  if (!parsed.success) {
    return { ok: false, error: "Could not delete that comment." };
  }
  requireCommentInLesson(context, parsed.data.commentId);
  const deleted = await deleteComment(
    context.db,
    parsed.data.commentId,
    context.userId,
    context.canModerate(),
    context.now,
    await context.notifications()
  );
  if (!deleted.ok) return deleted;
  return { ok: true };
}

/**
 * Service validation failures are user-correctable, so they come back as an
 * error; anything thrown as a Response (a 404) keeps bubbling.
 */
async function asUserError<T>(run: () => T | Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Error) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

function toggleLessonBookmark({
  db,
  now,
  userId,
  lessonId,
}: LessonActionContext) {
  const bookmarked = toggleBookmark(db, userId, lessonId, now);
  return { ok: true, bookmarked };
}

function saveLessonNote({
  db,
  now,
  formData,
  userId,
  lessonId,
}: LessonActionContext) {
  const parsed = parseFormData(formData, saveNoteSchema);
  if (!parsed.success) {
    return { ok: false, error: parsed.errors.body };
  }
  const saved = saveNote(
    db,
    { studentId: userId, lessonId, body: parsed.data.body },
    now
  );
  if (!saved.ok) return saved;
  return { ok: true };
}

function completeLesson({ db, now, userId, lessonId }: LessonActionContext) {
  markLessonComplete(db, { userId, lessonId }, now);
  return { success: true };
}

function submitQuiz({ db, formData, userId, lessonId }: LessonActionContext) {
  const parsed = parseFormData(formData, submitQuizSchema);
  if (!parsed.success) {
    throw data("Invalid quiz ID", { status: 400 });
  }
  const { quizId } = parsed.data;
  if (!getQuizInLesson(db, quizId, lessonId)) {
    throw data("Quiz not found", { status: 404 });
  }
  const result = computeResult(db, {
    userId,
    quizId,
    selectedAnswers: parseSelectedAnswers(formData),
  });
  if (!result) {
    throw data("Failed to score quiz", { status: 500 });
  }
  return { quizResult: result };
}

/** Each intent the Lesson page posts, and what it does. */
export const LESSON_INTENTS = {
  "create-comment": (c: LessonActionContext) =>
    asUserError(() => createLessonComment(c)),
  "edit-comment": (c: LessonActionContext) =>
    asUserError(() => editLessonComment(c)),
  "delete-comment": (c: LessonActionContext) =>
    asUserError(() => deleteLessonComment(c)),
  "toggle-bookmark": toggleLessonBookmark,
  "save-note": saveLessonNote,
  "mark-complete": completeLesson,
  "submit-quiz": submitQuiz,
};

export type LessonIntent = keyof typeof LESSON_INTENTS;
