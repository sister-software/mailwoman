// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import "@mailwoman/react/fonts.css"
import "@mailwoman/react/styles.css"
import "./demo.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import { App } from "./App.tsx"

const root = document.getElementById("root")

if (!root) throw new Error("index.html has no #root")

createRoot(root).render(
	<StrictMode>
		<App />
	</StrictMode>
)
