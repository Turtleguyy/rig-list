import type { ReactNode } from "react";

/**
 * One Settings section: a small all-caps label (the same treatment as the
 * band's figure labels) over a card, with an optional line saying what the
 * section is for.
 */
export function Section({
  title,
  hint,
  id,
  children,
}: {
  title: string;
  hint?: ReactNode;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="flex scroll-mt-4 flex-col gap-2">
      <div className="flex flex-col gap-0.5 px-1">
        <h2 className="text-[0.75rem] font-semibold tracking-[0.14em] text-muted uppercase">{title}</h2>
        {hint ? <p className="text-sm text-muted">{hint}</p> : null}
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-sm">{children}</div>
    </section>
  );
}
