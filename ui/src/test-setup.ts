import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";
import { afterEach } from "vitest";

// Slow runners (Windows CI, a loaded machine) can take more than Testing
// Library's default 1000 ms to re-render the full workspace after a click,
// which made findBy*/waitFor assertions flaky. Passing assertions still
// resolve as soon as they match; only a real failure waits the full 5 s.
configure({ asyncUtilTimeout: 5000 });

// @ui-sdk/core attaches singleton document.body live-region divs when ToastRegion
// mounts and leaves them attached across unmounts. Clean them up between tests
// so screen.findByRole("status"|"alert") only sees elements rendered by the
// current test.
afterEach(() => {
  if (typeof document === "undefined") return;
  for (const el of document.querySelectorAll("[data-ui-sdk-announcer]")) {
    el.remove();
  }
});
