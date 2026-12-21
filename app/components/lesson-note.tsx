import { useState } from "react";
import { useFetcher } from "react-router";
import { Lock, NotebookPen } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { Textarea } from "~/components/ui/textarea";
import { cn, formatRelativeTime } from "~/lib/utils";
import { EMPTY_NOTE_MESSAGE } from "~/lib/notes";
import {
  describeNoteDraft,
  type NoteDraftStatus,
} from "~/modules/lesson-notes";
import type { LessonLoaderData } from "~/routes/courses.$slug.lessons.$lessonId";

type SavedNote = Extract<LessonLoaderData, { view: "full" }>["note"];

export function LessonNote({ note }: { note: SavedNote }) {
  const fetcher = useFetcher<{ ok: boolean; error?: string }>();
  const [draft, setDraft] = useState(note?.body ?? "");
  const status = describeNoteDraft(draft, note?.body ?? null);
  const isSaving = fetcher.state !== "idle";

  return (
    <Card className="mb-8">
      <CardContent className="p-6">
        <LessonNoteHeading />

        <fetcher.Form method="post" className="space-y-2">
          <input type="hidden" name="intent" value="save-note" />
          <Textarea
            name="body"
            rows={4}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Jot down what you want to remember from this lesson."
            aria-label="Your notes"
            className="resize-y"
          />

          <div className="flex items-center gap-3">
            <Button
              type="submit"
              size="sm"
              disabled={isSaving || !status.canSave}
            >
              {isSaving ? "Saving..." : "Save note"}
            </Button>
            <NoteSaveState
              status={status}
              isSaving={isSaving}
              error={fetcher.data?.error}
              updatedAt={note?.updatedAt}
            />
            <NoteLength status={status} />
          </div>

          <p className="text-xs text-muted-foreground">
            Only you can see your notes. Find them all on your Saved page.
          </p>
        </fetcher.Form>
      </CardContent>
    </Card>
  );
}

function NoteSaveState({
  status,
  isSaving,
  error,
  updatedAt,
}: {
  status: NoteDraftStatus;
  isSaving: boolean;
  error: string | undefined;
  updatedAt: string | undefined;
}) {
  if (isSaving) return null;
  if (error && status.unsaved) {
    return <span className="text-sm text-destructive">{error}</span>;
  }
  if (status.unsaved && status.empty) {
    return (
      <span className="text-xs text-muted-foreground">
        {EMPTY_NOTE_MESSAGE}
      </span>
    );
  }
  if (status.unsaved) {
    return (
      <span className="text-xs text-muted-foreground">Unsaved changes</span>
    );
  }
  if (!updatedAt) return null;
  return (
    <span suppressHydrationWarning className="text-xs text-muted-foreground">
      Saved · edited {formatRelativeTime(updatedAt)}
    </span>
  );
}

function NoteLength({ status }: { status: NoteDraftStatus }) {
  return (
    <span
      className={cn(
        "ml-auto text-xs",
        status.tooLong ? "text-destructive" : "text-muted-foreground"
      )}
    >
      {status.length} / {status.maxLength}
    </span>
  );
}

function LessonNoteHeading() {
  return (
    <div className="mb-4 flex items-center gap-2">
      <NotebookPen className="size-5 text-primary" />
      <h2 className="text-xl font-semibold">Your notes</h2>
      <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
        <Lock className="size-3" />
        Private
      </span>
    </div>
  );
}
