import { Link } from "react-router";
import type { Route } from "./+types/courses.$slug.lessons.$lessonId";
import {
  coursePermissions,
  type Capability,
  type CourseRef,
} from "~/modules/permissions/course-permissions.server";
import type { Person } from "~/modules/permissions/person.server";
import { isBookmarked } from "~/lib/bookmarks.server";
import { getNote } from "~/lib/notes.server";
import {
  adjacentLessons,
  getCourseWithDetails,
  getLessonById,
  getLessonThread,
  getModuleById,
  getUserById,
  NO_PROGRESS,
  visitLesson,
  type ThreadComment,
} from "~/lib/lesson-page.server";
import { getStudentQuiz } from "~/lib/lesson-quiz.server";
import {
  idSchema,
  LESSON_INTENTS,
  type LessonIntent,
} from "~/lib/lesson-actions.server";
import { renderComment } from "~/lib/comment-markdown.server";
import type { RenderedComment } from "~/components/comment-thread";
import { db } from "~/db";
import { Button } from "~/components/ui/button";
import { AlertTriangle } from "lucide-react";
import { FullLesson } from "~/components/lesson-full";
import { LockedLesson } from "~/components/lesson-locked";
import { renderMarkdown } from "~/lib/markdown.server";
import { data, isRouteErrorResponse } from "react-router";
import { z } from "zod";
import { parseParams } from "~/lib/validation";

const lessonParamsSchema = z.object({ lessonId: idSchema });

/**
 * The course named by this route's slug, through this lesson. A lesson in
 * another course, or a malformed lesson id, counts as not found.
 */
function lessonRef(params: { slug: string; lessonId: string }): CourseRef {
  return { slug: params.slug, lessonId: params.lessonId };
}

/**
 * What each action intent needs: comments, Bookmarks and Notes need view;
 * progress and quizzes need take. Moderating Discussions (deleting someone
 * else's post) additionally needs manage, checked in the delete intent.
 */
const INTENT_CAPABILITY: Record<LessonIntent, Capability> = {
  "create-comment": "view",
  "edit-comment": "view",
  "delete-comment": "view",
  "toggle-bookmark": "view",
  "save-note": "view",
  "mark-complete": "take",
  "submit-quiz": "take",
};

function isLessonIntent(intent: unknown): intent is LessonIntent {
  return typeof intent === "string" && Object.hasOwn(INTENT_CAPABILITY, intent);
}

/**
 * Renders every comment body to sanitised HTML, preserving the reply nesting.
 * Comments are untrusted input, so this must be renderComment — never
 * renderMarkdown, which lets raw HTML through for trusted lesson content.
 */
async function renderThread(
  nodes: ThreadComment[]
): Promise<RenderedComment[]> {
  return Promise.all(
    nodes.map(async (node) => ({
      ...node,
      bodyHtml: node.deleted ? "" : await renderComment(node.body),
      replies: await renderThread(node.replies),
    }))
  );
}

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.lesson?.title ?? "Lesson";
  const courseTitle = loaderData?.course?.title ?? "Course";
  return [{ title: `${title} — ${courseTitle} — Cadence` }];
}

function requireLessonPage(courseId: number, lessonId: number) {
  const course = getCourseWithDetails(courseId);
  const lesson = getLessonById(lessonId);
  const mod = lesson ? getModuleById(lesson.moduleId) : undefined;
  if (!course || !lesson || !mod) {
    throw data("Lesson not found", { status: 404 });
  }
  const curriculum = course.modules.map((m) => ({
    id: m.id,
    title: m.title,
    lessons: m.lessons.map((l) => ({ id: l.id, title: l.title })),
  }));
  return {
    course,
    lesson,
    curriculum,
    courseSummary: { id: course.id, title: course.title, slug: course.slug },
    module: { id: mod.id, title: mod.title },
  };
}

type LessonPage = ReturnType<typeof requireLessonPage>;

type FullViewer = {
  currentUserId: number | null;
  canTake: boolean;
  instructorId: number;
};

// Everything here is behind the can-view-content bar: comments, Bookmarks
// and Notes are confidential to the course.
async function loadFullLesson(
  { course, lesson, curriculum, courseSummary, module }: LessonPage,
  { currentUserId, canTake, instructorId }: FullViewer
) {
  const userId = currentUserId;
  const note = userId ? getNote(db, userId, lesson.id) : undefined;
  return {
    view: "full" as const,
    course: courseSummary,
    curriculum,
    module,
    lesson,
    contentHtml: lesson.content ? await renderMarkdown(lesson.content) : null,
    currentUserId,
    // Progress is recorded only for people who can take the course, so a
    // Student under a Country Lock gets none.
    ...(userId && canTake
      ? visitLesson(userId, course.id, lesson)
      : NO_PROGRESS),
    ...adjacentLessons(course, lesson.id),
    ...getStudentQuiz(db, lesson.id, userId),
    comments: await renderThread(getLessonThread(lesson.id)),
    instructorName: getUserById(instructorId)?.name ?? "your instructor",
    bookmarked: userId ? isBookmarked(db, userId, lesson.id) : false,
    note: note ? { body: note.body, updatedAt: note.updatedAt } : null,
  };
}

export async function loader({ params, request }: Route.LoaderArgs) {
  // Not found covers an unknown course, a malformed lesson id, and a lesson
  // from another course.
  const decisions = await coursePermissions.getCourseDecisions(
    request,
    lessonRef(params)
  );
  if (!decisions.found) {
    throw data("Lesson not found", { status: 404 });
  }

  const { course, person, enrolled, view, take, manage } = decisions;
  const { lessonId } = parseParams(params, lessonParamsSchema);
  const page = requireLessonPage(course.id, lessonId);

  // Someone who can't view the content gets the lesson's title, its module and
  // the course outline — never the body, video or quiz — plus the reason, so
  // the page can show the right call to action.
  if (!view.allowed) {
    return {
      view: "locked" as const,
      course: page.courseSummary,
      curriculum: page.curriculum,
      module: page.module,
      lesson: { id: page.lesson.id, title: page.lesson.title },
      enrolled,
      lockedReason: view.reason,
    };
  }

  const full = await loadFullLesson(page, {
    currentUserId: person?.id ?? null,
    canTake: take.allowed,
    instructorId: course.instructorId,
  });
  return { ...full, enrolled, canModerate: manage.allowed };
}

function canModerate(person: Person, ref: CourseRef) {
  const decisions = coursePermissions.decide(person, ref);
  return decisions.found && decisions.manage.allowed;
}

export async function action({ params, request }: Route.ActionArgs) {
  const formData = await request.formData();
  const intent = formData.get("intent");

  // Every intent checks its own capability here — loader guards don't protect
  // actions. The ref includes the lesson, so a lesson from another course (or
  // a malformed id) is a 404.
  if (!isLessonIntent(intent)) {
    throw data("Invalid action", { status: 400 });
  }
  const ref = lessonRef(params);
  const { person } = await coursePermissions.requireCapability(
    request,
    INTENT_CAPABILITY[intent],
    ref
  );
  const { lessonId } = parseParams(params, lessonParamsSchema);

  return LESSON_INTENTS[intent]({
    formData,
    userId: person.id,
    lessonId,
    canModerate: () => canModerate(person, ref),
  });
}

export type LessonLoaderData = Route.ComponentProps["loaderData"];

export default function LessonViewer({ loaderData }: Route.ComponentProps) {
  if (loaderData.view === "locked") {
    return <LockedLesson data={loaderData} />;
  }
  return <FullLesson data={loaderData} />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading this lesson.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 404) {
      title = "Lesson not found";
      message =
        "The lesson you're looking for doesn't exist or may have been removed.";
    } else if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Link to="/courses">
            <Button variant="outline">Browse Courses</Button>
          </Link>
          <Link to="/dashboard">
            <Button>My Dashboard</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
