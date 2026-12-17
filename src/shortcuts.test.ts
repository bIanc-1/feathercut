import { describe, expect, it } from "vitest";
import { isTypingTarget, shortcutAction } from "./shortcuts";

describe("shortcutAction", () => {
  it("toggles playback with Space", () => {
    expect(shortcutAction({ code: "Space", key: " " })).toBe("toggle");
    expect(shortcutAction({ code: "", key: " " })).toBe("toggle");
  });

  it("sets the trim start with the I key on a US layout", () => {
    expect(shortcutAction({ code: "KeyI", key: "i" })).toBe("start");
    expect(shortcutAction({ code: "KeyI", key: "I" })).toBe("start");
  });

  it("sets the trim start on a Turkish layout", () => {
    // Physical I key types dotless ı, physical İ key types i.
    expect(shortcutAction({ code: "KeyI", key: "ı" })).toBe("start");
    expect(shortcutAction({ code: "Semicolon", key: "i" })).toBe("start");
  });

  it("sets the trim start for synthetic keys without a code", () => {
    expect(shortcutAction({ code: "", key: "i" })).toBe("start");
    expect(shortcutAction({ code: "", key: "I" })).toBe("start");
    expect(shortcutAction({ code: "", key: "ı" })).toBe("start");
  });

  it("sets the trim end with the O key", () => {
    expect(shortcutAction({ code: "KeyO", key: "o" })).toBe("end");
    expect(shortcutAction({ code: "KeyO", key: "O" })).toBe("end");
    expect(shortcutAction({ code: "", key: "o" })).toBe("end");
  });

  it("ignores unrelated keys", () => {
    expect(shortcutAction({ code: "KeyP", key: "p" })).toBeNull();
    expect(shortcutAction({ code: "Enter", key: "Enter" })).toBeNull();
    expect(shortcutAction({ code: "Escape", key: "Escape" })).toBeNull();
    expect(shortcutAction({ code: "", key: "I" + " " })).toBeNull();
  });
});

describe("isTypingTarget", () => {
  it("detects form fields and editable regions", () => {
    expect(isTypingTarget({ tagName: "INPUT" })).toBe(true);
    expect(isTypingTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTypingTarget({ tagName: "SELECT" })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  it("returns false for normal controls and missing targets", () => {
    expect(isTypingTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isTypingTarget({ tagName: "BODY" })).toBe(false);
    expect(isTypingTarget({ tagName: "VIDEO" })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
