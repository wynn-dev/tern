import type { ReactNode } from "react"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"

/** Full actions share the same reading order. Small, direct edits stay in
 * the row so the next allocation is one arrow key away. */
export function BudgetEditor({
  open,
  onOpenChange,
  restoreFocus,
  title,
  description,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  restoreFocus?: () => void
  title: string
  description: string
  children: ReactNode
}) {
  const mobile = useIsMobile()
  const Root = mobile ? Drawer : Sheet
  const Content = mobile ? DrawerContent : SheetContent
  const Header = mobile ? DrawerHeader : SheetHeader
  const Title = mobile ? DrawerTitle : SheetTitle
  const Description = mobile ? DrawerDescription : SheetDescription
  return (
    <Root open={open} onOpenChange={onOpenChange}>
      <Content
        onCloseAutoFocus={(e) => {
          if (restoreFocus) {
            e.preventDefault()
            restoreFocus()
          }
        }}
        className="gap-0 data-[vaul-drawer-direction=bottom]:max-h-[92dvh] data-[vaul-drawer-direction=bottom]:rounded-t-md data-[side=right]:sm:max-w-[27rem]"
      >
        <div className="min-h-0 overflow-y-auto px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:px-6">
          <Header className="gap-2 px-0 pt-4 pb-6 text-left! md:pt-8">
            <Title className="text-title">{title}</Title>
            <Description className="text-[13px]">{description}</Description>
          </Header>
          {children}
        </div>
      </Content>
    </Root>
  )
}
