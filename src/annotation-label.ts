import type { Annotation } from "./models";
import type { Translations } from "./i18n";
import {
  ICON_TOOL_TEXT,
  ICON_TOOL_PENCIL,
  ICON_SHAPE_FRAME,
  ICON_TOOL_NOTE,
  ICON_TOOL_HIGHLIGHT,
  ICON_TOOL_SIGN,
  ICON_SHAPE_RING,
  ICON_SHAPE_ARROW,
  ICON_STYLE_STRAIGHT,
  ICON_REDACT_AREA,
  ICON_STAMP_CHECK,
  ICON_STAMP_CROSS,
  ICON_EDIT_TEXT,
  ICON_IMAGE_SMALL,
} from "./icons";

export function describeAnnotation(ann: Annotation): { icon: string; key: keyof Translations; fb: string; quote?: string } {
  switch (ann.kind) {
    case "text":
      return ann.cover
        ? { icon: ICON_EDIT_TEXT, key: "annEditedText", fb: "Edited text", quote: ann.content }
        : { icon: ICON_TOOL_TEXT, key: "annText", fb: "Text", quote: ann.content };
    case "note": return { icon: ICON_TOOL_NOTE, key: "annNote", fb: "Sticky note", quote: [ann.title, ann.content].filter(Boolean).join(" · ") };
    case "ink":
      if (ann.arrow) return { icon: ICON_SHAPE_ARROW, key: "annArrow", fb: "Arrow" };
      if (ann.points.length === 2) return { icon: ICON_STYLE_STRAIGHT, key: "annLine", fb: "Line" };
      return { icon: ICON_TOOL_PENCIL, key: "annInk", fb: "Freehand" };
    case "rect": return { icon: ICON_SHAPE_FRAME, key: "annRect", fb: "Rectangle" };
    case "circle": return { icon: ICON_SHAPE_RING, key: "annCircle", fb: "Ellipse" };
    case "highlight": return { icon: ICON_TOOL_HIGHLIGHT, key: "annHighlight", fb: "Highlight" };
    case "signature": return { icon: ICON_TOOL_SIGN, key: "annSignature", fb: "Signature" };
    case "image": return { icon: ICON_IMAGE_SMALL, key: "annImage", fb: "Picture" };
    case "stamp":
      return ann.mark === "cross"
        ? { icon: ICON_STAMP_CROSS, key: "annCross", fb: "Cross" }
        : { icon: ICON_STAMP_CHECK, key: "annCheck", fb: "Check mark" };
    case "redact": return { icon: ICON_REDACT_AREA, key: "annRedact", fb: "Redaction" };
  }
}
