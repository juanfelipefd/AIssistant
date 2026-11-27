import Link from "next/link";

// Shell for signed-in pages: a small header, then a single readable column.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-col bg-white text-black dark:bg-black dark:text-white">
      <header className="sticky top-0 z-10 border-b border-zinc-200 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-black/90">
        <nav className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
          <Link href="/tracks" className="font-semibold">
            Bitácora
          </Link>
          <Link
            href="/tracks/new"
            className="rounded-md bg-black px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-black"
          >
            New track
          </Link>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
