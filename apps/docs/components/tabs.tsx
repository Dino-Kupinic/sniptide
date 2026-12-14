import { cn } from "@sniptide/ui/lib/utils"
import { CodeBlockTabs as BaseCodeBlockTabs } from "fumadocs-ui/components/codeblock"
import { Tab as BaseTab, Tabs as BaseTabs } from "fumadocs-ui/components/tabs"
import type { ComponentProps } from "react"

type TabsProps = Omit<ComponentProps<typeof BaseTabs>, "className"> & { className?: string }
type TabProps = Omit<ComponentProps<typeof BaseTab>, "className"> & { className?: string }

export function Tabs({ className, ...props }: TabsProps) {
  return (
    <BaseTabs {...props} className={cn("docs-tabs my-6 rounded-lg border bg-card", className)} />
  )
}

export function Tab({ className, ...props }: TabProps) {
  return (
    <BaseTab {...props} className={cn("rounded-none bg-transparent p-4 text-base", className)} />
  )
}

type CodeBlockTabsProps = Omit<ComponentProps<typeof BaseCodeBlockTabs>, "className"> & {
  className?: string
}

export function CodeBlockTabs({ className, ...props }: CodeBlockTabsProps) {
  return (
    <BaseCodeBlockTabs
      {...props}
      className={cn("docs-tabs code-tabs my-6 rounded-lg", className)}
    />
  )
}
