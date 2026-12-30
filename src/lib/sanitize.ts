import sanitize from "sanitize-html";

type SanitizeOptions = NonNullable<Parameters<typeof sanitize>[1]>;

const ALLOWED_TAGS = [
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "span",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "code",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "a",
  "img",
  "figure",
  "figcaption",
];

const ALLOWED_ATTRIBUTES = ["href", "src", "alt", "title", "class", "style"];

const COLOR_VALUE = [
  /^#[0-9a-fA-F]{3,8}$/,
  /^rgba?\(\s*[\d.%\s,/]+\)$/,
  /^hsla?\(\s*[\d.%\s,/]+\)$/,
  /^(?!(inherit|initial|unset|revert)$)[a-zA-Z]{3,24}$/i,
];
const LENGTH_VALUE = /^-?\d+(\.\d+)?(px|em|rem|ch|pt|%)?$/;

const ALLOWED_STYLES: NonNullable<SanitizeOptions["allowedStyles"]> = {
  "*": {
    "text-align": [/^(left|right|center|justify|start|end)$/],
    "text-indent": [LENGTH_VALUE],
    "text-transform": [/^(none|uppercase|lowercase|capitalize)$/],
    "text-decoration": [
      /^(none|underline|overline|line-through|blink)(\s+(underline|overline|line-through|blink))*$/,
    ],
    "white-space": [/^(normal|pre|pre-wrap|pre-line|break-spaces)$/],
    "color": COLOR_VALUE,
    "background-color": COLOR_VALUE,
    "font-family": [/^[a-zA-Z0-9\s,'"\-]+$/],
    "font-size": [LENGTH_VALUE],
    "font-weight": [/^(normal|bold|bolder|lighter|[1-9]00)$/],
    "font-style": [/^(normal|italic|oblique)$/],
    "line-height": [/^normal$/, LENGTH_VALUE],
    "letter-spacing": [/^normal$/, LENGTH_VALUE],
    "word-spacing": [/^normal$/, LENGTH_VALUE],
  },
};

const BASE_OPTIONS: SanitizeOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    "*": ALLOWED_ATTRIBUTES,
    a: ["href", "title", "class", "style", "target", "rel"],
  },
  allowedStyles: ALLOWED_STYLES,
  allowedSchemes: ["http", "https", "ftp", "mailto", "tel"],
  allowedSchemesByTag: { img: ["http", "https", "ftp", "mailto", "tel", "data"] },
  allowedSchemesAppliedToAttributes: ["href", "src"],
  allowProtocolRelative: true,
  disallowedTagsMode: "discard",
  transformTags: {
    a: (tagName, attribs) => {
      if (attribs.target === "_blank") {
        attribs.rel = "noopener noreferrer";
      } else {
        delete attribs.target;
        delete attribs.rel;
      }
      return { tagName, attribs };
    },
    img: (tagName, attribs) => {
      const src = attribs.src?.replace(/\s+/g, "");
      if (
        src &&
        /^data:/i.test(src) &&
        !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)
      ) {
        delete attribs.src;
      }
      return { tagName, attribs };
    },
  },
};

export function sanitizeHtml(html: string): string {
  return sanitize(html, BASE_OPTIONS);
}

export function stripHtml(html: string): string {
  return sanitize(html, {
    ...BASE_OPTIONS,
    allowedTags: [],
    allowedAttributes: {},
    allowedStyles: undefined,
  });
}
