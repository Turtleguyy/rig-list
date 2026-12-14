"use client";

import { useEffect, useState } from "react";
import { parseNumberInput } from "@/lib/format";
import { cleanUrl } from "@/lib/rig-name";
import { Sheet, buttonClass, inputClass } from "@/app/_ui/sheet";

export type QuickAddInput = { name: string; tourUrl: string | null; price: number | null };

/**
 * The sticky "+" and its sheet: full name, optional tour link and price.
 * It slides away while you scroll down through cards (so it doesn't sit on
 * top of them) and comes back when you scroll up or stop for a moment.
 */
export function QuickAdd({ onAdd }: { onAdd: (input: QuickAddInput) => void }) {
  const [open, setOpen] = useState(false);
  const [tucked, setTucked] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      const y = window.scrollY;
      if (y > last + 4 && y > 200) setTucked(true);
      else if (y < last - 4) setTucked(false);
      last = y;
      clearTimeout(idle);
      idle = setTimeout(() => setTucked(false), 900);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      clearTimeout(idle);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Add a rig"
        className={`fixed z-10 flex h-16 w-16 items-center justify-center rounded-full bg-accent text-4xl leading-none text-accent-ink shadow-lg transition-transform duration-200 ${
          tucked ? "translate-y-[calc(100%+2rem)]" : ""
        }`}
        style={{
          right: "max(1rem, env(safe-area-inset-right))",
          bottom: "max(1rem, env(safe-area-inset-bottom))",
        }}
      >
        +
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Add a rig">
        <QuickAddForm
          onAdd={(input) => {
            setOpen(false);
            onAdd(input);
          }}
        />
      </Sheet>
    </>
  );
}

function QuickAddForm({ onAdd }: { onAdd: (input: QuickAddInput) => void }) {
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      noValidate
      className="flex flex-col gap-3 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const name = String(data.get("name") ?? "").trim().replace(/\s+/g, " ");
        const price = parseNumberInput(String(data.get("price") ?? ""));
        if (!name) return setError("Type the rig's full name.");
        if (price !== null && Number.isNaN(price)) return setError("Price: just the number, please.");
        onAdd({ name, price, tourUrl: cleanUrl(String(data.get("tour") ?? "")) });
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Full name</span>
        <input
          name="name"
          autoFocus
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="next"
          placeholder="2026 Grand Design Solitude 414LJMJ"
          className={inputClass}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">
          Tour link <span className="font-normal text-muted">· optional</span>
        </span>
        <input
          name="tour"
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="TikTok or YouTube link"
          className={inputClass}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">
          Price <span className="font-normal text-muted">· optional</span>
        </span>
        <input name="price" inputMode="decimal" autoComplete="off" placeholder="$" className={inputClass} />
      </label>
      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}
      <button type="submit" className={`${buttonClass("primary")} mt-1`}>
        Add rig
      </button>
    </form>
  );
}
