import { Link } from "react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";

type PagerLesson = { id: number; title: string } | null;

export function LessonPager({
  courseSlug,
  courseTitle,
  prevLesson,
  nextLesson,
}: {
  courseSlug: string;
  courseTitle: string;
  prevLesson: PagerLesson;
  nextLesson: PagerLesson;
}) {
  return (
    <div className="flex items-center justify-between border-t pt-6">
      {prevLesson ? (
        <Link
          to={`/courses/${courseSlug}/lessons/${prevLesson.id}`}
          className="flex items-center gap-2 text-sm hover:text-foreground text-muted-foreground"
        >
          <ChevronLeft className="size-4" />
          <PagerLabel label="Previous" title={prevLesson.title} />
        </Link>
      ) : (
        <div />
      )}

      <Link
        to={
          nextLesson
            ? `/courses/${courseSlug}/lessons/${nextLesson.id}`
            : `/courses/${courseSlug}`
        }
        className={
          nextLesson
            ? "flex items-center gap-2 text-right text-sm hover:text-foreground text-muted-foreground"
            : "flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        }
      >
        {nextLesson ? (
          <PagerLabel label="Next" title={nextLesson.title} />
        ) : (
          <PagerLabel label="Back to" title={courseTitle} />
        )}
        <ChevronRight className="size-4" />
      </Link>
    </div>
  );
}

function PagerLabel({ label, title }: { label: string; title: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium text-foreground">{title}</div>
    </div>
  );
}
