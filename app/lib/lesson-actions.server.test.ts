import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { LessonProgressStatus, QuestionType } from "~/db/schema";
import { isBookmarked } from "./bookmarks.server";
import { getNote } from "~/modules/lesson-notes/index.server";
import { getLessonProgress } from "./lesson-progress.server";
import { getLessonThread } from "./lesson-thread.server";
import { getBestAttempt } from "./lesson-quiz.server";
import { fakeNotifications } from "./notifications.fake.server";
import {
  LESSON_INTENTS,
  type LessonActionContext,
  type LessonIntent,
} from "./lesson-actions.server";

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

type Fields = Record<string, string>;

function toFormData(fields: Fields) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  return formData;
}

function context(fields: Fields, userId = base.user.id): LessonActionContext {
  return {
    db,
    now: NOW,
    notifications: async () => fakeNotifications(),
    formData: toFormData(fields),
    userId,
    lessonId: lessonIds[0],
    canModerate: () => false,
  };
}

function act(intent: LessonIntent, fields: Fields = {}, userId?: number) {
  return LESSON_INTENTS[intent](context({ intent, ...fields }, userId));
}

/** The status of a thrown data() response. */
async function statusOf(run: () => unknown) {
  try {
    await run();
  } catch (error) {
    return (error as { init?: { status?: number } }).init?.status;
  }
  throw new Error("did not throw");
}

describe("comments", () => {
  it("posts, edits and deletes a comment on the lesson", async () => {
    expect(await act("create-comment", { body: "A question" })).toEqual({
      ok: true,
    });
    const [posted] = getLessonThread(db, lessonIds[0]);

    expect(
      await act("edit-comment", {
        commentId: String(posted.id),
        body: "A better question",
      })
    ).toEqual({ ok: true });
    expect(getLessonThread(db, lessonIds[0])[0]).toMatchObject({
      body: "A better question",
      editedAt: NOW.toISOString(),
    });

    expect(
      await act("delete-comment", { commentId: String(posted.id) })
    ).toEqual({ ok: true });
    expect(getLessonThread(db, lessonIds[0])).toEqual([]);
  });

  it("explains an empty or malformed comment instead of failing", async () => {
    expect(await act("create-comment", {})).toEqual({
      ok: false,
      error: "Enter a comment before posting.",
    });
    expect(await act("create-comment", { body: "   " })).toEqual({
      ok: false,
      error: "Comment cannot be empty",
    });
    expect(await act("edit-comment", { body: "x" })).toEqual({
      ok: false,
      error: "Enter a comment before saving.",
    });
    expect(await act("delete-comment", {})).toEqual({
      ok: false,
      error: "Could not delete that comment.",
    });
  });

  it("refuses to delete someone else's comment without moderating", async () => {
    await act("create-comment", { body: "Mine" }, base.instructor.id);
    const [posted] = getLessonThread(db, lessonIds[0]);

    const result = await act("delete-comment", {
      commentId: String(posted.id),
    });

    expect(result).toMatchObject({ ok: false });
    expect(getLessonThread(db, lessonIds[0])).toHaveLength(1);
  });

  it("refuses to edit someone else's comment", async () => {
    await act("create-comment", { body: "Mine" }, base.instructor.id);
    const [posted] = getLessonThread(db, lessonIds[0]);

    const result = await act("edit-comment", {
      commentId: String(posted.id),
      body: "Not yours",
    });

    expect(result).toMatchObject({ ok: false });
    expect(getLessonThread(db, lessonIds[0])[0].body).toBe("Mine");
  });

  it("does not reach a comment on another lesson", async () => {
    await LESSON_INTENTS["create-comment"]({
      ...context({ intent: "create-comment", body: "Elsewhere" }),
      lessonId: lessonIds[1],
    });
    const [elsewhere] = getLessonThread(db, lessonIds[1]);
    const commentId = String(elsewhere.id);

    expect(
      await statusOf(() => act("edit-comment", { commentId, body: "x" }))
    ).toBe(404);
    expect(await statusOf(() => act("delete-comment", { commentId }))).toBe(
      404
    );
  });
});

describe("bookmarks, notes and progress", () => {
  it("toggles the Bookmark", async () => {
    expect(await act("toggle-bookmark")).toEqual({
      ok: true,
      bookmarked: true,
    });
    expect(isBookmarked(db, base.user.id, lessonIds[0])).toBe(true);
    expect(await act("toggle-bookmark")).toEqual({
      ok: true,
      bookmarked: false,
    });
  });

  it("saves the Note trimmed", async () => {
    expect(await act("save-note", { body: "  Rewatch  " })).toEqual({
      ok: true,
    });
    expect(getNote(db, base.user.id, lessonIds[0])).toMatchObject({
      body: "Rewatch",
      updatedAt: NOW.toISOString(),
    });
  });

  it("refuses an empty Note, or one over the limit", async () => {
    expect(await act("save-note", { body: "   " })).toEqual({
      ok: false,
      error: "Write something before saving your note.",
    });
    expect(await act("save-note", { body: "a".repeat(2001) })).toEqual({
      ok: false,
      error: "Your note is over 2,000 characters, so it was not saved.",
    });
    expect(getNote(db, base.user.id, lessonIds[0])).toBeUndefined();
  });

  it("completes the lesson", async () => {
    expect(await act("mark-complete")).toEqual({ success: true });
    expect(
      getLessonProgress(db, { userId: base.user.id, lessonId: lessonIds[0] })
    ).toMatchObject({
      status: LessonProgressStatus.Completed,
      completedAt: NOW.toISOString(),
    });
  });
});

function insertQuiz(lessonId: number) {
  const quiz = db
    .insert(schema.quizzes)
    .values({ lessonId, title: "Quiz", passingScore: 0.7 })
    .returning()
    .get();
  const question = db
    .insert(schema.quizQuestions)
    .values({
      quizId: quiz.id,
      questionText: "True?",
      questionType: QuestionType.TrueFalse,
      position: 1,
    })
    .returning()
    .get();
  const right = db
    .insert(schema.quizOptions)
    .values({ questionId: question.id, optionText: "True", isCorrect: true })
    .returning()
    .get();
  return { quizId: quiz.id, questionId: question.id, rightId: right.id };
}

describe("submitting a quiz", () => {
  it("scores the answers and records the attempt", async () => {
    const { quizId, questionId, rightId } = insertQuiz(lessonIds[0]);

    const result = await act("submit-quiz", {
      quizId: String(quizId),
      [`question-${questionId}`]: String(rightId),
      "question-": "1",
      "question-abc": String(rightId),
      [`xquestion${questionId}`]: "999",
    });

    expect(result).toMatchObject({
      quizResult: { score: 1, passed: true, totalQuestions: 1 },
    });
    expect(getBestAttempt(db, base.user.id, quizId)?.score).toBe(1);
  });

  it("counts an empty answer as unanswered", async () => {
    const { quizId, questionId } = insertQuiz(lessonIds[0]);

    const result = await act("submit-quiz", {
      quizId: String(quizId),
      [`question-${questionId}`]: "",
    });

    expect(result).toMatchObject({ quizResult: { totalCorrect: 0 } });
  });

  it("refuses a missing quiz id, and a quiz on another lesson", async () => {
    const { quizId } = insertQuiz(lessonIds[1]);

    expect(await statusOf(() => act("submit-quiz", { quizId: "" }))).toBe(400);
    expect(
      await statusOf(() => act("submit-quiz", { quizId: String(quizId) }))
    ).toBe(404);
  });
});
