import { expect, it } from "vitest";
import { inspectAsset } from "../src/server/images.ts";

const inspect = (text: string) => inspectAsset(new TextEncoder().encode(text));
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="10" height="10"/></svg>';

it("takes SVG files as design tools save them", () => {
  const preambles = [
    '<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd" [\n<!ENTITY a "b">\n]>\n',
    `<!--${"x".repeat(3000)}-->\n`,
  ];
  for (const preamble of preambles) {
    const asset = inspect(preamble + svg);
    expect(asset).toMatchObject({ type: "svg", width: 24, height: 24 });
    expect(new TextDecoder().decode(asset.bytes)).toMatch(/^<svg/);
  }
  expect(() => inspect("<html><svg></svg></html>")).toThrow("SVG");
});
