import { createRoot } from "react-dom/client"

import { App } from "./app"

const dark = window.matchMedia("(prefers-color-scheme: dark)")
const applyTheme = () => document.documentElement.classList.toggle("dark", dark.matches)
applyTheme()
dark.addEventListener("change", applyTheme)

const root = document.getElementById("root")
if (root) createRoot(root).render(<App />)
