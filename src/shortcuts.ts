type ShortcutAction = "toggle" | "start" | "end";

/**
 * Maps a keydown to an editor shortcut.
 *
 * Both `KeyboardEvent.code` (physical key) and `KeyboardEvent.key` are checked
 * so the shortcuts work on Turkish layouts (the physical I key types "ı" and
 * the İ key types "i") as well as with synthetic input that has no `code`.
 */
export function shortcutAction(event: { code: string; key: string }): ShortcutAction | null {
  if (event.code === "Space" || event.key === " ") return "toggle";
  if (
    event.code === "KeyI" ||
    event.key === "i" ||
    event.key === "I" ||
    event.key === "ı" ||
    event.key === "İ"
  ) {
    return "start";
  }
  if (event.code === "KeyO" || event.key === "o" || event.key === "O") return "end";
  return null;
}

/** True when a key press belongs to a form field or another editable region. */
export function isTypingTarget(
  target: { tagName?: string; isContentEditable?: boolean } | null,
): boolean {
  if (!target) return false;
  const tag = target.tagName ?? "";
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable === true;
}
