// Tern's way of switching what a view shows: a few quiet words, the chosen
// one on an accent wash, like Mail's "Unread · All" in the list header. Not a
// tab strip and not a second sidebar. These classes dress Radix Tabs (when
// each word shows its own panel) or a ToggleGroup (when the words re-sort the
// same list), so arrow keys, roles and focus come from the primitive.
import { cn } from "@/lib/utils"

/** The row of words: on a TabsList or a ToggleGroup. */
export const switchList =
  "flex h-auto w-fit shrink-0 items-center justify-start gap-0.5 rounded-none bg-transparent p-0 text-[12px]"

/** One word: on a TabsTrigger or a ToggleGroupItem. */
export const switchItem = cn(
  "h-auto min-w-0 flex-none rounded border-0 px-1.5 py-0.5 text-[12px] font-normal text-muted-foreground shadow-none transition-colors outline-none",
  "hover:bg-transparent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
  "after:hidden data-active:bg-accent data-active:font-medium data-active:text-foreground data-active:shadow-none dark:data-active:border-transparent dark:data-active:bg-accent",
  "data-[state=active]:bg-accent data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=on]:bg-accent data-[state=on]:font-medium data-[state=on]:text-foreground"
)
