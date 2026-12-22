import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { QuestionType } from "~/db/schema";
import {
  computeResult,
  getBestAttempt,
  getQuizByLessonId,
  getQuizInLesson,
  getQuizWithQuestions,
  getStudentQuiz,
} from "./lesson-quiz.server";

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let lessonId: number;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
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

type OptionSpec = { text: string; correct: boolean };

type QuestionSpec = {
  position: number;
  questionType: QuestionType;
  options: OptionSpec[];
};

function insertQuestion(
  quizId: number,
  { position, questionType, options }: QuestionSpec
) {
  const question = db
    .insert(schema.quizQuestions)
    .values({
      quizId,
      questionText: `Question ${position}`,
      questionType,
      position,
    })
    .returning()
    .get();
  const optionIds = options.map(
    (option) =>
      db
        .insert(schema.quizOptions)
        .values({
          questionId: question.id,
          optionText: option.text,
          isCorrect: option.correct,
        })
        .returning()
        .get().id
  );
  return { id: question.id, optionIds };
}

/** A quiz with a multiple-choice question and a true/false one, in that order. */
function insertQuiz() {
  const quiz = db
    .insert(schema.quizzes)
    .values({ lessonId, title: "Check yourself", passingScore: 0.7 })
    .returning()
    .get();
  // Inserted out of order, to show the questions come back by position.
  const trueFalse = insertQuestion(quiz.id, {
    position: 2,
    questionType: QuestionType.TrueFalse,
    options: [
      { text: "True", correct: true },
      { text: "False", correct: false },
    ],
  });
  const multipleChoice = insertQuestion(quiz.id, {
    position: 1,
    questionType: QuestionType.MultipleChoice,
    options: [
      { text: "A", correct: false },
      { text: "B", correct: true },
      { text: "C", correct: false },
    ],
  });
  return { quiz, multipleChoice, trueFalse };
}

function submit(quizId: number, selectedAnswers: Record<number, number>) {
  return computeResult(db, {
    userId: base.user.id,
    quizId,
    selectedAnswers,
  });
}

function answersFor(db: TestDb) {
  return db.select().from(schema.quizAnswers).all();
}

describe("reading a quiz", () => {
  it("finds the quiz attached to a lesson", () => {
    const { quiz } = insertQuiz();
    expect(getQuizByLessonId(db, lessonId)?.id).toBe(quiz.id);
  });

  it("finds nothing for a lesson without a quiz", () => {
    expect(getQuizByLessonId(db, lessonId)).toBeUndefined();
  });

  it("finds a quiz by id only within its own lesson", () => {
    const { quiz } = insertQuiz();
    expect(getQuizInLesson(db, quiz.id, lessonId)?.id).toBe(quiz.id);
    expect(getQuizInLesson(db, quiz.id, lessonId + 1)).toBeUndefined();
    expect(getQuizInLesson(db, 999, lessonId)).toBeUndefined();
  });

  it("returns the questions by position, each with its own options", () => {
    const { quiz, multipleChoice, trueFalse } = insertQuiz();

    const loaded = getQuizWithQuestions(db, quiz.id);

    expect(loaded?.title).toBe("Check yourself");
    expect(loaded?.questions.map((q) => q.id)).toEqual([
      multipleChoice.id,
      trueFalse.id,
    ]);
    expect(loaded?.questions[0].options.map((o) => o.id)).toEqual(
      multipleChoice.optionIds
    );
    expect(loaded?.questions[1].options.map((o) => o.id)).toEqual(
      trueFalse.optionIds
    );
  });

  it("returns a quiz with no questions", () => {
    const quiz = db
      .insert(schema.quizzes)
      .values({ lessonId, title: "Empty", passingScore: 0.7 })
      .returning()
      .get();
    expect(getQuizWithQuestions(db, quiz.id)?.questions).toEqual([]);
  });

  it("returns null for an unknown quiz", () => {
    expect(getQuizWithQuestions(db, 999)).toBeNull();
  });
});

describe("scoring a quiz", () => {
  it("marks each question against its correct option", () => {
    const { quiz, multipleChoice, trueFalse } = insertQuiz();

    const result = submit(quiz.id, {
      [multipleChoice.id]: multipleChoice.optionIds[1],
      [trueFalse.id]: trueFalse.optionIds[1],
    });

    expect(result).toMatchObject({
      score: 0.5,
      passed: false,
      grade: "F",
      totalCorrect: 1,
      totalQuestions: 2,
    });
    expect(result?.questionResults).toEqual([
      {
        questionId: multipleChoice.id,
        correct: true,
        selectedOptionId: multipleChoice.optionIds[1],
        correctOptionId: multipleChoice.optionIds[1],
      },
      {
        questionId: trueFalse.id,
        correct: false,
        selectedOptionId: trueFalse.optionIds[1],
        correctOptionId: trueFalse.optionIds[0],
      },
    ]);
  });

  it("passes and grades A when every answer is right", () => {
    const { quiz, multipleChoice, trueFalse } = insertQuiz();

    const result = submit(quiz.id, {
      [multipleChoice.id]: multipleChoice.optionIds[1],
      [trueFalse.id]: trueFalse.optionIds[0],
    });

    expect(result).toMatchObject({ score: 1, passed: true, grade: "A" });
  });

  it("counts an unanswered question as wrong, with no correct option shown", () => {
    const { quiz, multipleChoice, trueFalse } = insertQuiz();

    const result = submit(quiz.id, {
      [trueFalse.id]: trueFalse.optionIds[0],
    });

    expect(result?.questionResults[0]).toEqual({
      questionId: multipleChoice.id,
      correct: false,
      selectedOptionId: null,
      correctOptionId: null,
    });
    expect(result?.totalCorrect).toBe(1);
  });

  it("records the attempt and the answers given, not the skipped ones", () => {
    const { quiz, trueFalse } = insertQuiz();

    const result = submit(quiz.id, {
      [trueFalse.id]: trueFalse.optionIds[0],
    });

    expect(getBestAttempt(db, base.user.id, quiz.id)?.id).toBe(
      result?.attemptId
    );
    expect(answersFor(db)).toEqual([
      {
        id: expect.any(Number),
        attemptId: result?.attemptId,
        questionId: trueFalse.id,
        selectedOptionId: trueFalse.optionIds[0],
      },
    ]);
  });

  it("records nothing when an answer cannot be stored", () => {
    const { quiz, multipleChoice, trueFalse } = insertQuiz();

    const result = submit(quiz.id, {
      [multipleChoice.id]: multipleChoice.optionIds[1],
      [trueFalse.id]: 999,
    });

    expect(result).toBeNull();
    expect(getBestAttempt(db, base.user.id, quiz.id)).toBeUndefined();
    expect(answersFor(db)).toEqual([]);
  });

  it("marks a question with no correct option wrong, whatever is chosen", () => {
    const quiz = db
      .insert(schema.quizzes)
      .values({ lessonId, title: "Broken", passingScore: 0.7 })
      .returning()
      .get();
    const question = insertQuestion(quiz.id, {
      position: 1,
      questionType: QuestionType.TrueFalse,
      options: [
        { text: "True", correct: false },
        { text: "False", correct: false },
      ],
    });

    const result = submit(quiz.id, { [question.id]: question.optionIds[0] });

    expect(result?.questionResults[0]).toMatchObject({
      correct: false,
      correctOptionId: null,
    });
  });

  it("returns null for an unknown quiz", () => {
    expect(submit(999, {})).toBeNull();
  });
});

describe("the best attempt", () => {
  it("is the highest-scoring attempt by that Student on that quiz", () => {
    const { quiz, multipleChoice, trueFalse } = insertQuiz();
    submit(quiz.id, {});
    const best = submit(quiz.id, {
      [multipleChoice.id]: multipleChoice.optionIds[1],
      [trueFalse.id]: trueFalse.optionIds[0],
    });
    submit(quiz.id, {
      [trueFalse.id]: trueFalse.optionIds[0],
    });

    expect(getBestAttempt(db, base.user.id, quiz.id)?.id).toBe(best?.attemptId);
    expect(getBestAttempt(db, base.instructor.id, quiz.id)).toBeUndefined();
  });
});

describe("the quiz a Student sees", () => {
  it("has no answers in it, and no best attempt before the first", () => {
    const { quiz, multipleChoice } = insertQuiz();

    const seen = getStudentQuiz(db, lessonId, base.user.id);

    expect(seen.quiz?.id).toBe(quiz.id);
    expect(seen.quiz?.questions[0].options).toEqual([
      { id: multipleChoice.optionIds[0], optionText: "A" },
      { id: multipleChoice.optionIds[1], optionText: "B" },
      { id: multipleChoice.optionIds[2], optionText: "C" },
    ]);
    expect(seen.bestAttempt).toBeNull();
  });

  it("carries the Student's best score once they have one", () => {
    const { quiz, trueFalse } = insertQuiz();
    submit(quiz.id, { [trueFalse.id]: trueFalse.optionIds[0] });

    expect(getStudentQuiz(db, lessonId, base.user.id).bestAttempt).toEqual({
      score: 0.5,
      passed: false,
    });
    expect(getStudentQuiz(db, lessonId, null).bestAttempt).toBeNull();
  });

  it("is empty for a lesson without a quiz", () => {
    expect(getStudentQuiz(db, lessonId, base.user.id)).toEqual({
      quiz: null,
      bestAttempt: null,
    });
  });
});
