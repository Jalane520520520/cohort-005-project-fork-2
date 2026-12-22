import { describe, expect, it } from "vitest";
import { describeNoteDraft, MAX_NOTE_LENGTH } from "~/modules/lesson-notes";

describe("describeNoteDraft", () => {
  it("opens Save for a new note with text in it", () => {
    expect(describeNoteDraft("Remember generics", null)).toEqual({
      length: 17,
      maxLength: MAX_NOTE_LENGTH,
      tooLong: false,
      empty: false,
      unsaved: true,
      canSave: true,
      blocker: null,
    });
  });

  it("keeps Save closed while there is no note and no draft", () => {
    const status = describeNoteDraft("", null);
    expect(status.empty).toBe(true);
    expect(status.unsaved).toBe(false);
    expect(status.blocker).toBeNull();
    expect(status.canSave).toBe(false);
  });

  it("treats a whitespace-only draft as empty, as the server does", () => {
    const status = describeNoteDraft("   \n\t ", null);
    expect(status.length).toBe(0);
    expect(status.empty).toBe(true);
    expect(status.canSave).toBe(false);
  });

  it("keeps Save closed when the draft clears a saved note", () => {
    const status = describeNoteDraft("", "Saved before");
    expect(status.empty).toBe(true);
    expect(status.unsaved).toBe(true);
    expect(status.canSave).toBe(false);
    expect(status.blocker).toBe("Write something before saving your note.");
  });

  it("has nothing unsaved when the draft matches the saved note", () => {
    const status = describeNoteDraft("Saved before", "Saved before");
    expect(status.unsaved).toBe(false);
    expect(status.canSave).toBe(false);
  });

  it("compares against the trimmed body the server kept", () => {
    const status = describeNoteDraft("  Saved before \n", "Saved before");
    expect(status.unsaved).toBe(false);
    expect(status.length).toBe(12);
  });

  it("opens Save once the draft differs from the saved note", () => {
    const status = describeNoteDraft("Saved before, and more", "Saved before");
    expect(status.unsaved).toBe(true);
    expect(status.canSave).toBe(true);
  });

  it("allows a note of exactly the maximum length", () => {
    const status = describeNoteDraft("a".repeat(MAX_NOTE_LENGTH), null);
    expect(status.length).toBe(MAX_NOTE_LENGTH);
    expect(status.tooLong).toBe(false);
    expect(status.canSave).toBe(true);
  });

  it("closes Save for a note one character over the maximum", () => {
    const status = describeNoteDraft("a".repeat(MAX_NOTE_LENGTH + 1), null);
    expect(status.tooLong).toBe(true);
    expect(status.canSave).toBe(false);
  });

  it("does not count surrounding whitespace towards the limit", () => {
    const status = describeNoteDraft(` ${"a".repeat(MAX_NOTE_LENGTH)} `, null);
    expect(status.tooLong).toBe(false);
  });
});
