import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { createComment, deleteComment } from "./comments.server";
import { fakeNotifications } from "./notifications.fake.server";
import { getCommentById, getLessonThread } from "./lesson-thread.server";

const NOW = new Date("2026-10-06T12:00:00.000Z");

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let lessonId: number;
let minutes = 0;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  minutes = 0;
  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();
  lessonId = db
    .insert(schema.lessons)
    .values({ moduleId: module.id, title: "Lesson 1", position: 1 })
    .returning()
    .get().id;
});

/** Posts a comment a minute after the last one, so the thread has an order. */
async function post(authorId: number, body: string, parentId?: number) {
  minutes += 1;
  const result = await createComment(
    db,
    authorId,
    lessonId,
    parentId ?? null,
    body,
    new Date(NOW.getTime() + minutes * 60_000),
    fakeNotifications()
  );
  if (!result.ok) throw new Error(result.error);
  return result.comment.id;
}

async function remove(commentId: number, userId: number) {
  await deleteComment(db, commentId, userId, false, NOW, fakeNotifications());
}

describe("a lesson's thread", () => {
  it("nests replies under their question, oldest first", async () => {
    const first = await post(base.user.id, "First question");
    const second = await post(base.user.id, "Second question");
    const reply = await post(base.instructor.id, "An answer", first);

    const thread = getLessonThread(db, lessonId);

    expect(thread.map((c) => c.id)).toEqual([first, second]);
    expect(thread[0].replies.map((c) => c.id)).toEqual([reply]);
    expect(thread[0]).toMatchObject({
      body: "First question",
      deleted: false,
      editedAt: null,
      author: {
        id: base.user.id,
        name: "Test User",
        isInstructor: false,
        isPlatformAdmin: false,
      },
    });
  });

  it("marks the course's Instructor and a Platform Admin", async () => {
    const admin = db
      .insert(schema.users)
      .values({ name: "Pat", email: "pat@example.com", role: UserRole.Admin })
      .returning()
      .get();
    await post(base.instructor.id, "From the instructor");
    await post(admin.id, "From an admin");

    const authors = getLessonThread(db, lessonId).map((c) => c.author);

    expect(authors).toMatchObject([
      { isInstructor: true, isPlatformAdmin: false },
      { isInstructor: false, isPlatformAdmin: true },
    ]);
  });

  it("keeps a deleted question, emptied, while it has replies", async () => {
    const question = await post(base.user.id, "A question");
    await post(base.instructor.id, "An answer", question);
    await remove(question, base.user.id);

    expect(getLessonThread(db, lessonId)).toMatchObject([
      { id: question, deleted: true, body: "", editedAt: null },
    ]);
  });

  it("drops a deleted question with no replies left", async () => {
    const question = await post(base.user.id, "A question");
    const reply = await post(base.instructor.id, "An answer", question);
    await remove(reply, base.instructor.id);
    await remove(question, base.user.id);

    expect(getLessonThread(db, lessonId)).toEqual([]);
  });

  it("drops a deleted reply", async () => {
    const question = await post(base.user.id, "A question");
    const reply = await post(base.instructor.id, "An answer", question);
    await remove(reply, base.instructor.id);

    expect(getLessonThread(db, lessonId)[0].replies).toEqual([]);
  });

  it("is empty for a lesson that does not exist", () => {
    expect(getLessonThread(db, 999)).toEqual([]);
  });
});

describe("a comment by id", () => {
  it("is found with its lesson", async () => {
    const id = await post(base.user.id, "A question");
    expect(getCommentById(db, id)).toMatchObject({ id, lessonId });
    expect(getCommentById(db, 999)).toBeUndefined();
  });
});
