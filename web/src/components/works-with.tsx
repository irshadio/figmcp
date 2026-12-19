import Link from "next/link";
import { brandPaths } from "./brand-paths";
import { Reveal } from "./reveal";

type Item = { label: string; icon: keyof typeof brandPaths | "mcp"; color: string; href: string };

const clients: Item[] = [
  { label: "Claude Code", href: "/docs/configuration#claude-code", icon: "claude", color: "#D97757" },
  { label: "Cursor", href: "/docs/configuration#cursor", icon: "cursor", color: "#FFFFFF" },
  { label: "Claude Desktop", href: "/docs/configuration#claude-desktop", icon: "claude", color: "#D97757" },
  { label: "Any MCP client", href: "/docs/configuration#other-clients", icon: "mcp", color: "#FFC93C" },
];

const outputs: Item[] = [
  { label: "Flutter", href: "/docs/design-to-code#flutter", icon: "flutter", color: "#54C5F8" },
  { label: "React + Tailwind", href: "/docs/design-to-code#react", icon: "react", color: "#61DAFB" },
  { label: "SwiftUI", href: "/docs/design-to-code#swiftui", icon: "swift", color: "#F05138" },
  { label: "Jetpack Compose", href: "/docs/design-to-code#compose", icon: "compose", color: "#4285F4" },
];

function Glyph({ item }: { item: Item }) {
  if (item.icon === "mcp")
    return (
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={item.color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m5 8 4 4-4 4M12 16h7" />
      </svg>
    );
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill={item.color} aria-hidden>
      <path d={brandPaths[item.icon]} />
    </svg>
  );
}

function Tile({ item, delay }: { item: Item; delay: number }) {
  const body = (
    <>
      <div className="relative grid size-16 place-items-center rounded-2xl border border-line-2 bg-white/[0.03] transition duration-300 group-hover:-translate-y-0.5 group-hover:border-sky/40 group-hover:shadow-[0_10px_40px_-10px_#3b82f655]">
        <Glyph item={item} />
      </div>
      <div className="text-[13px] leading-tight text-fg transition-colors group-hover:text-ice">{item.label}</div>
    </>
  );
  return (
    <Reveal delay={delay} className="w-[104px] sm:w-[120px]">
      <Link
        href={item.href}
        className="group flex flex-col items-center gap-3 rounded-2xl text-center outline-none focus-visible:ring-2 focus-visible:ring-sky/60"
        aria-label={`${item.label} setup`}
        data-track="works_with_click"
        data-track-label={item.label}
      >
        {body}
      </Link>
    </Reveal>
  );
}

function Group({ title, items }: { title: string; items: Item[] }) {
  return (
    <div className="flex flex-col items-center">
      <Reveal as="h3" className="font-mono text-xs tracking-wider text-dim uppercase">
        {title}
      </Reveal>
      <div className="mt-8 flex flex-wrap items-start justify-center gap-x-4 gap-y-8 sm:gap-x-6">
        {items.map((item, i) => (
          <Tile key={item.label} item={item} delay={i * 60} />
        ))}
      </div>
    </div>
  );
}

export function WorksWith() {
  return (
    <section className="border-y border-line bg-bg-2/50">
      <div className="mx-auto flex max-w-5xl flex-col gap-14 px-4 py-16 sm:px-6 sm:py-20">
        <Group title="Works with any MCP client" items={clients} />
        <div className="mx-auto h-px w-full max-w-md bg-gradient-to-r from-transparent via-line-2 to-transparent" />
        <Group title="Generates code for" items={outputs} />
      </div>
    </section>
  );
}
