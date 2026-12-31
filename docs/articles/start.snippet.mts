import { createParser, flattenTreeNodes } from "mailwoman"

await using parser = await createParser()

const result = await parser.parse("apt 4b 350 5th ave new york ny 10118")

console.table(
	flattenTreeNodes(result.tree).map((node) => ({
		tag: node.tag,
		value: node.value,
		span: `[${node.start}, ${node.end})`,
	}))
)
