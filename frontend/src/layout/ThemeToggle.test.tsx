import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { ThemeToggle } from "./ThemeToggle";

describe("ThemeToggle", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("labels the action for the opposite theme", async () => {
    const user = userEvent.setup();
    localStorage.setItem("cadence-theme", "light");
    render(<ThemeToggle />);

    const button = await screen.findByRole("button", { name: "Use dark mode" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    await user.click(button);
    expect(screen.getByRole("button", { name: "Use light mode" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});
