/** florin's mark and name, as the sidebar shows them, for sign-in and setup. */
export function Brand() {
  return (
    <div className="flex items-center gap-2">
      <span
        aria-hidden
        className="flex size-6 items-center justify-center rounded-[4px] bg-primary font-display text-[15px] leading-none text-primary-foreground italic"
      >
        ƒ
      </span>
      <span className="font-display text-[19px] font-semibold tracking-tight">
        florin
      </span>
    </div>
  )
}
