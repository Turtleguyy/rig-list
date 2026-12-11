import type { ReactNode } from "react";

// Phone-first centered column with safe-area padding, shared by auth screens.
export function AuthScreen({ children }: { children: ReactNode }) {
  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-5"
      style={{
        paddingTop: "max(1.5rem, env(safe-area-inset-top))",
        paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
      }}
    >
      {children}
    </main>
  );
}
