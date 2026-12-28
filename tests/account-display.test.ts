import { describe, expect, it } from "vitest";
import { accountDisplayName, maskEmailAddress } from "../electron/core/account-display";

describe("account-display", () => {
  it("prefers email over label even when label is set", () => {
    expect(accountDisplayName({ email: "first@example.com", label: "Same Name" })).toBe("first@example.com");
    expect(accountDisplayName({ email: "second@example.com", label: "Same Name" })).toBe("second@example.com");
  });

  it("masks email addresses when maskEmails is enabled", () => {
    expect(maskEmailAddress("adrian@example.com")).toBe("ad•••@example.com");
    expect(accountDisplayName({ email: "adrian@example.com", label: "Adrian" }, true)).toBe("ad•••@example.com");
    expect(maskEmailAddress("no-at-sign")).toBe("••••");
  });

  it("falls back to label when email is empty", () => {
    expect(accountDisplayName({ email: "", label: "Work Slot" })).toBe("Work Slot");
    expect(accountDisplayName({ email: "   ", label: "Personal" }, true)).toBe("Personal");
    expect(accountDisplayName({ email: "", label: "" })).toBe("Account");
  });
});
