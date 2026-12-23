"use client";

import { useState, useRef, useEffect } from "react";
import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function SearchBox() {
  const t = useTranslations("search");
  const router = useRouter();
  const [q, setQ] = useState("");
  const ref = useRef<HTMLInputElement>(null);

  // ⌘K / Strg+K fokussiert die Suche.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        ref.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
    {/* Handy: Lupe führt auf die Suchseite mit großem Suchfeld */}
    <Button variant="ghost" size="icon" className="sm:hidden" aria-label={t("title")} title={t("title")} render={<Link href="/search" />}>
      <Search className="size-4" />
    </Button>
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const query = q.trim();
        if (query) router.push(`/search?q=${encodeURIComponent(query)}`);
      }}
      className="relative hidden sm:block"
    >
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        ref={ref}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t("placeholder")}
        aria-label={t("placeholder")}
        className={cn(
          "h-8 w-48 rounded-lg border border-input bg-transparent pl-8 pr-10 text-sm shadow-xs md:w-64",
          "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 outline-none",
          "dark:bg-input/30",
        )}
      />
      <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground md:block">
        ⌘K
      </kbd>
    </form>
    </>
  );
}

/** Suchfeld auf der Suchseite; am Handy der einzige Weg zur Suche, daher gleich fokussiert. */
export function SearchForm({ defaultValue = "" }: { defaultValue?: string }) {
  const t = useTranslations("search");
  const router = useRouter();
  return (
    <form
      role="search"
      className="mt-3 flex max-w-xl gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const q = String(new FormData(e.currentTarget).get("q") ?? "").trim();
        if (q) router.push(`/search?q=${encodeURIComponent(q)}`);
      }}
    >
      <Input name="q" type="search" enterKeyHint="search" autoComplete="off" autoFocus={!defaultValue} defaultValue={defaultValue} placeholder={t("hint")} aria-label={t("placeholder")} />
      <Button type="submit">
        <Search className="size-4" />
        <span className="max-sm:sr-only">{t("title")}</span>
      </Button>
    </form>
  );
}
