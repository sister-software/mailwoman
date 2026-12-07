// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

export const NodeRequirement: React.FC = () => <>Node.js</>

export const ECMAScriptModuleProject: React.FC = () => <>ES module project</>

export const CommonPrerequisites: React.FC = () => (
	<>
		<li>
			<NodeRequirement />
		</li>
		<li>
			<ECMAScriptModuleProject />
		</li>
	</>
)
