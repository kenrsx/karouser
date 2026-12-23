import { expect, it } from "vitest";
import { slideCsp } from "../src/server/slide-page.tsx";

it("names the app's address for previews, which Firefox needs", () => {
  expect(slideCsp("http://127.0.0.1:4747")).toContain("img-src 'self' http://127.0.0.1:4747 data:");
  expect(slideCsp("http://127.0.0.1:4747")).toContain("font-src 'self' http://127.0.0.1:4747;");
  expect(slideCsp()).not.toContain("http");
});
