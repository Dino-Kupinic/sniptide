"use client"

import * as React from "react"

import type { Collection } from "@/lib/collections/types"
import type { SidebarData } from "@/lib/pastes/types"

import { createStore, type Store, useStore } from "./store"

export interface ShellData {
  sidebar: SidebarData
  collections: Collection[]
  trashCount: number
}

const PromiseContext = React.createContext<Promise<ShellData> | null>(null)
const SettledContext = React.createContext<Store<ShellData | null> | null>(null)

export function ShellDataProvider({
  data,
  children,
}: {
  data: Promise<ShellData>
  children: React.ReactNode
}) {
  const [settled] = React.useState(() => createStore<ShellData | null>(null))
  React.useEffect(() => {
    let current = true
    data.then(
      (value) => {
        if (current) settled.set(value)
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [data, settled])

  return (
    <PromiseContext.Provider value={data}>
      <SettledContext.Provider value={settled}>{children}</SettledContext.Provider>
    </PromiseContext.Provider>
  )
}

export function useShellData() {
  const data = React.useContext(PromiseContext)
  if (!data) throw new Error("useShellData must be used inside ShellDataProvider")
  return React.use(data)
}

export function useSettledShellData() {
  const settled = React.useContext(SettledContext)
  if (!settled) throw new Error("useSettledShellData must be used inside ShellDataProvider")
  return useStore(settled)
}
