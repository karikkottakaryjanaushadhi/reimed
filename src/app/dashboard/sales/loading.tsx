export default function SalesLoading() {
  return (
    <div role="status" className="flex items-center gap-2 py-6 text-sm text-zinc-400">
      <span aria-hidden className="size-4 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
      Loading sales…
    </div>
  );
}
