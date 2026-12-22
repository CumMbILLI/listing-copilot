// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { toReact } from "./SafeHtmlPreview";

function render(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const nodes = Array.from(doc.body.childNodes).map((n, i) => toReact(n, i));
  return renderToStaticMarkup(<>{nodes}</>);
}

describe("SafeHtmlPreview", () => {
  it("keeps allowed formatting", () => {
    expect(render("<p>Hi <strong>there</strong></p><ul><li>a</li></ul>")).toBe(
      "<p>Hi <strong>there</strong></p><ul><li>a</li></ul>",
    );
  });

  it("drops attributes, event handlers and dangerous elements", () => {
    const out = render(
      '<p onclick="x()" style="color:red">ok</p><img src=x onerror="alert(1)"><script>alert(1)</script><iframe src="https://x"></iframe>',
    );
    expect(out).toBe("<p>ok</p>");
  });

  it("unwraps links and unknown tags to plain text", () => {
    expect(render('<div><a href="javascript:alert(1)">click</a></div>')).toBe("click");
  });
});
