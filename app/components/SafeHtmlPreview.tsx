// Renders product-description HTML without innerHTML.
// DOMParser builds an inert document (no scripts run, no images load); we then
// rebuild it as React elements from an allowlist of tags, with no attributes.

import { createElement, useEffect, useState, type ReactNode } from "react";

const ALLOWED = new Set([
  "p", "ul", "ol", "li", "strong", "b", "em", "i", "u", "br",
  "h1", "h2", "h3", "h4", "h5", "h6", "blockquote",
]);
// Elements dropped together with their content.
const DROPPED = new Set(["script", "style", "iframe", "object", "embed", "noscript", "template", "svg", "math"]);

export function toReact(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;

  const tag = (node as Element).tagName.toLowerCase();
  if (DROPPED.has(tag)) return null;

  const children = Array.from(node.childNodes).map((child, i) => toReact(child, i));
  if (tag === "br") return createElement("br", { key });
  // Unknown elements (div, span, a, img...) are unwrapped: keep their text only.
  return ALLOWED.has(tag) ? createElement(tag, { key }, children) : children;
}

export function SafeHtmlPreview({ html }: { html: string }) {
  // DOMParser exists only in the browser, so render after mount.
  const [content, setContent] = useState<ReactNode>(null);

  useEffect(() => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    setContent(Array.from(doc.body.childNodes).map((node, i) => toReact(node, i)));
  }, [html]);

  if (!html.trim()) return <s-text color="subdued">Empty</s-text>;
  return <div>{content}</div>;
}
