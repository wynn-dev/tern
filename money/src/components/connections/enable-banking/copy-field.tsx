import { useCopy } from "@/components/settings/mcp"
import { CheckIcon, CopyIcon } from "lucide-react"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"

/** A read-only value with a copy button. */
export function CopyField({
  value,
  id,
  className,
}: {
  value: string
  id?: string
  className?: string
}) {
  const [copied, copy] = useCopy()
  return (
    <InputGroup className={className}>
      <InputGroupInput
        id={id}
        readOnly
        value={value}
        className="text-sm"
        onFocus={(e) => e.target.select()}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-xs"
          aria-label="Copy"
          onClick={() => copy(value)}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}
