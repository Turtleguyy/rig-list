import type { ReactNode } from "react";

// Phone-first column: full width at 375px, centered with a max width on
// desktop, padded clear of the notch and home indicator. The bottom padding
// leaves room for the sticky "+".
export function PageColumn({ children }: { children: ReactNode }) {
  return (
    <main
      className={[
        "mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-4",
        // Side padding lives in classes (not inline styles) so sm: can widen it.
        "pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))]",
        "sm:pr-[max(1.25rem,env(safe-area-inset-right))] sm:pl-[max(1.25rem,env(safe-area-inset-left))]",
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
