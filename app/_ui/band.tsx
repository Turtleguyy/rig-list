import type { CSSProperties, ReactNode } from "react";
import type { Viewport } from "next";

/**
 * The teal band across the top of the list and Settings: edge to edge on any
 * screen, up under the notch. It pulls itself up over PageColumn's top
 * padding so it starts at the very top, and paints a full-viewport-width
 * background behind the column's content.
 *
 * `data-band` lets globals.css paint the page canvas the band's color, so
 * pulling down past the top (and Safari's sampled toolbar) shows teal too.
 */
export function Band({
  as: Tag = "header",
  className = "",
  style,
  children,
  ...rest
}: {
  as?: "header" | "div";
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
} & React.AriaAttributes) {
  return (
    <Tag
      data-band=""
      className={`relative isolate text-band-ink ${className}`}
      style={{
        marginTop: "calc(-1 * max(1rem, env(safe-area-inset-top)))",
        paddingTop: "calc(max(1rem, env(safe-area-inset-top)) + 0.5rem)",
        ...style,
      }}
      {...rest}
    >
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-[calc(50%-50vw)] -z-10 w-screen bg-linear-to-b from-band to-band-deep"
      />
      {children}
    </Tag>
  );
}

/**
 * Status bar / browser toolbar color for pages that open with the band.
 * Keep in step with --band in globals.css.
 */
export const bandViewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#1a5d75" },
    { media: "(prefers-color-scheme: dark)", color: "#15475a" },
  ],
};
