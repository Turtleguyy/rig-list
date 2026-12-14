import type { ReactNode } from "react";

// Phone-first column: full width at 375px, centered with a max width on
// desktop, padded clear of the notch and home indicator. The bottom padding
// leaves room for the sticky "+".
// `width`: "list" goes wide on desktop (two card columns), "form" a little
// wider than a phone, "phone" stays phone-width.
export function PageColumn({
  children,
  width = "phone",
}: {
  children: ReactNode;
  width?: "phone" | "form" | "list";
}) {
  const max = { phone: "max-w-xl", form: "max-w-xl md:max-w-2xl", list: "max-w-xl lg:max-w-6xl" }[width];
  return (
    <main
      className={[
        `mx-auto flex min-h-dvh w-full ${max} flex-col gap-4`,
        // Side padding lives in classes (not inline styles) so sm: can widen it.
        "pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))]",
        "sm:pr-[max(1.25rem,env(safe-area-inset-right))] sm:pl-[max(1.25rem,env(safe-area-inset-left))]",
        "lg:pr-8 lg:pl-8",
      ].join(" ")}
      style={{
        paddingTop: "max(1rem, env(safe-area-inset-top))",
        paddingBottom: "calc(max(1rem, env(safe-area-inset-bottom)) + 5.5rem)",
      }}
    >
      {children}
    </main>
  );
}
