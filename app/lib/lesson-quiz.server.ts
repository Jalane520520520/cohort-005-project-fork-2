import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import {
  quizzes,
  quizQuestions,
  quizOptions,
  quizAttempts,
  quizAnswers,
  QuestionType,
} from "~/db/schema";
import type { LessonQuiz, QuestionResult, QuizResult } from "~/lib/lesson-quiz";
import { and, desc, eq, inArray } from "drizzle-orm";

export type Db = BetterSQLite3Database<typeof schema>;

export function getQuizByLessonId(db: Db, lessonId: number) {
  return db.select().from(quizzes).where(eq(quizzes.lessonId, lessonId)).get();
}

/** The quiz, if it is attached to this lesson: a quiz elsewhere is not found. */
export function getQuizInLesson(db: Db, quizId: number, lessonId: number) {
  return db
    .select()
    .from(quizzes)
    .where(and(eq(quizzes.id, quizId), eq(quizzes.lessonId, lessonId)))
    .get();
}

export function getQuizWithQuestions(db: Db, quizId: number) {
  const quiz = db.select().from(quizzes).where(eq(quizzes.id, quizId)).get();
  if (!quiz) return null;

  const questions = db
    .select()
    .from(quizQuestions)
    .where(eq(quizQuestions.quizId, quizId))
    .orderBy(quizQuestions.position)
    .all();

  const options =
    questions.length === 0
      ? []
      : db
          .select()
          .from(quizOptions)
          .where(
            inArray(
              quizOptions.questionId,
              questions.map((question) => question.id)
            )
          )
          .orderBy(quizOptions.id)
          .all();

  const questionsWithOptions = questions.map((question) => ({
    ...question,
    options: options.filter((option) => option.questionId === question.id),
  }));

  return { ...quiz, questions: questionsWithOptions };
}

export function getBestAttempt(db: Db, userId: number, quizId: number) {
  return db
    .select()
    .from(quizAttempts)
    .where(
      and(eq(quizAttempts.userId, userId), eq(quizAttempts.quizId, quizId))
    )
    .orderBy(desc(quizAttempts.score))
    .limit(1)
    .get();
}

/** The lesson's quiz without its answers, so they never reach the client. */
function withoutAnswers(
  quiz: NonNullable<ReturnType<typeof getQuizWithQuestions>>
): LessonQuiz {
  return {
    id: quiz.id,
    title: quiz.title,
    passingScore: quiz.passingScore,
    questions: quiz.questions.map((q) => ({
      id: q.id,
      questionText: q.questionText,
      questionType: q.questionType,
      position: q.position,
      options: q.options.map((o) => ({ id: o.id, optionText: o.optionText })),
    })),
  };
}

export type StudentQuiz = {
  quiz: LessonQuiz | null;
  bestAttempt: { score: number; passed: boolean } | null;
};

/** The lesson's quiz as a Student sees it, with their best attempt so far. */
export function getStudentQuiz(
  db: Db,
  lessonId: number,
  userId: number | null
): StudentQuiz {
  const quizRecord = getQuizByLessonId(db, lessonId);
  if (!quizRecord) return { quiz: null, bestAttempt: null };

  const quiz = getQuizWithQuestions(db, quizRecord.id);
  const best = userId ? getBestAttempt(db, userId, quizRecord.id) : undefined;
  return {
    quiz: quiz ? withoutAnswers(quiz) : null,
    bestAttempt: best ? { score: best.score, passed: best.passed } : null,
  };
}

function calculateGrade(score: number): string {
  if (score >= 0.9) return "A";
  if (score >= 0.8) return "B";
  if (score >= 0.7) return "C";
  if (score >= 0.6) return "D";
  return "F";
}

type QuizQuestion = typeof quizQuestions.$inferSelect & {
  options: Array<typeof quizOptions.$inferSelect>;
};

function findCorrectOptionId(q: QuizQuestion) {
  if (
    q.questionType !== QuestionType.MultipleChoice &&
    q.questionType !== QuestionType.TrueFalse
  ) {
    return null;
  }
  return q.options.find((o) => o.isCorrect)?.id ?? null;
}

function scoreQuestion(
  q: QuizQuestion,
  selected: number | undefined
): QuestionResult {
  if (!selected) {
    return {
      questionId: q.id,
      correct: false,
      selectedOptionId: null,
      correctOptionId: null,
    };
  }

  const correctOptionId = findCorrectOptionId(q);
  return {
    questionId: q.id,
    correct: selected === correctOptionId,
    selectedOptionId: selected,
    correctOptionId,
  };
}

function recordAttempt(
  db: Db,
  attempt: { userId: number; quizId: number; score: number; passed: boolean },
  questionResults: QuestionResult[]
) {
  return db.transaction((tx) => {
    const saved = tx.insert(quizAttempts).values(attempt).returning().get();

    for (const result of questionResults) {
      if (result.selectedOptionId !== null) {
        tx.insert(quizAnswers)
          .values({
            attemptId: saved.id,
            questionId: result.questionId,
            selectedOptionId: result.selectedOptionId,
          })
          .run();
      }
    }

    return saved;
  });
}

export type QuizSubmission = {
  userId: number;
  quizId: number;
  selectedAnswers: Record<number, number>;
};

export function computeResult(
  db: Db,
  { userId, quizId, selectedAnswers }: QuizSubmission
): QuizResult | null {
  try {
    const quiz = getQuizWithQuestions(db, quizId);
    if (!quiz) {
      console.error("quiz not found");
      return null;
    }
    const { questions } = quiz;

    const questionResults = questions.map((q) =>
      scoreQuestion(q, selectedAnswers[q.id])
    );
    const correct = questionResults.filter((r) => r.correct).length;
    const total = questions.length;

    const scoreValue = total > 0 ? correct / total : 0;
    const passed = scoreValue > 0.7;
    const grade = calculateGrade(scoreValue);

    const attempt = recordAttempt(
      db,
      { userId, quizId, score: scoreValue, passed },
      questionResults
    );

    return {
      attemptId: attempt.id,
      score: scoreValue,
      passed,
      grade,
      totalCorrect: correct,
      totalQuestions: total,
      questionResults,
    };
  } catch (error) {
    console.error(error);
    return null;
  }
}
