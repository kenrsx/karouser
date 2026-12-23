/**
 * Whether anything on the slide is pushed outside its area. Boxes are compared, not
 * scrollHeight, which also counts glyphs that overhang a tight line height.
 * Self-contained, so it can be run inside the render browser.
 */
export function overflows(body: Element): boolean {
  const content = body.querySelector(".content");
  // Custom HTML has no content area: check against the canvas itself.
  const area = (content ?? body).getBoundingClientRect();
  // In freeform art, pictures and decoration may bleed off the canvas; words may not.
  const children = content
    ? [...content.children]
    : [...body.querySelectorAll("[data-edit]:not([data-bleed])")].filter(
        (e) => !e.closest("svg, [data-bleed]") && !e.querySelector("img, svg") && e.textContent?.trim(),
      );
  return children.some((child) => {
    const box = child.getBoundingClientRect();
    return box.top < area.top - 1 || box.bottom > area.bottom + 1 || box.left < area.left - 1 || box.right > area.right + 1;
  });
}
