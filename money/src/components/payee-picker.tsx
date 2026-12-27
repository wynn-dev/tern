import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ChevronsUpDownIcon, PlusIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { queries } from "@/lib/api"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

/** A picked payee: an existing one by id, or a new name (id null) to create on save. */
export type PayeeChoice = { id: number | null; name: string }

/**
 * Picks a payee: a combobox that searches payees on the server and offers
 * "Create 'Bakery Rossi'" when the name is new. A new payee is only a name
 * until the transaction is saved: NewTransaction's payeeName creates it.
 */
export function PayeePicker({
  value,
  onChange,
  placeholder = "Payee",
  id,
  disabled,
  className,
}: {
  value: PayeeChoice | null
  onChange: (choice: PayeeChoice) => void
  placeholder?: string
  id?: string
  disabled?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const term = search.trim()
  const query = useQuery({
    ...queries.payees({ search: term, limit: 50 }),
    enabled: open,
  })
  const payees = query.data?.items
  const exact = payees?.some((p) => p.name.toLowerCase() === term.toLowerCase())

  const pick = (choice: PayeeChoice) => {
    onChange(choice)
    setOpen(false)
    setSearch("")
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setSearch("")
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-label={`Payee: ${value?.name ?? placeholder}`}
          aria-expanded={open}
          disabled={disabled}
          className={cn("h-9 w-full justify-between font-normal", className)}
        >
          <span className={cn("truncate", !value && "text-muted-foreground")}>
            {value?.name ?? placeholder}
          </span>
          <ChevronsUpDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) min-w-64 p-0"
      >
        <Command shouldFilter={false}>
          <CommandInput
            aria-label="Search or add a payee"
            placeholder="Search or add a payee"
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            {query.isPending && <CommandEmpty>Searching…</CommandEmpty>}
            {query.isError && (
              <CommandEmpty>
                Couldn’t load payees.{" "}
                <Button
                  type="button"
                  variant="link"
                  onClick={() => void query.refetch()}
                >
                  Retry
                </Button>
              </CommandEmpty>
            )}
            {payees && term === "" && (
              <CommandEmpty>No payees yet.</CommandEmpty>
            )}
            {payees && payees.length > 0 && (
              <CommandGroup>
                {payees.map((p) => (
                  <CommandItem
                    className="max-md:min-h-10"
                    key={p.id}
                    value={`payee-${p.id}`}
                    data-checked={value?.id === p.id}
                    onSelect={() => pick({ id: p.id, name: p.name })}
                  >
                    <span className="truncate">{p.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {payees && term !== "" && !exact && (
              <CommandGroup>
                <CommandItem
                  value="create"
                  onSelect={() => pick({ id: null, name: term })}
                >
                  <PlusIcon />
                  <span className="truncate">Create &lsquo;{term}&rsquo;</span>
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
