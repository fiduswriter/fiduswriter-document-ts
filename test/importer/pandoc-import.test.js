import {describe, expect, it} from "@jest/globals"

const {PandocConvert} = await import("../../src/importer/pandoc/convert.js")

const MINIMAL_TEMPLATE = {
    content: {
        type: "doc",
        content: [
            {type: "title", content: [{type: "text", text: "Title"}]},
            {
                type: "richtext_part",
                attrs: {metadata: "abstract", title: "Abstract"}
            },
            {
                type: "contributors_part",
                attrs: {metadata: "authors", title: "Authors"}
            },
            {
                type: "tags_part",
                attrs: {metadata: "keywords", title: "Keywords"}
            },
            {type: "richtext_part", attrs: {title: "Body", id: "body"}}
        ]
    }
}

const flatten = (node, out = []) => {
    if (!node || typeof node !== "object") return out
    out.push(node)
    if (Array.isArray(node.content)) {
        node.content.forEach(child => flatten(child, out))
    }
    return out
}

describe("Pandoc importer heading levels and small images", () => {
    it("clamps Pandoc Header levels to 1-6 instead of producing heading8", () => {
        const json = {
            "pandoc-api-version": [1, 23, 1, 2],
            meta: {},
            blocks: [
                {
                    t: "Header",
                    c: [8, ["h8", [], []], [{t: "Str", c: "Level eight"}]]
                },
                {
                    t: "Header",
                    c: [0, ["h0", [], []], [{t: "Str", c: "Level zero"}]]
                },
                {
                    t: "Header",
                    c: [2, ["h2", [], []], [{t: "Str", c: "Level two"}]]
                }
            ]
        }
        const converter = new PandocConvert(json, "pandoc-heading-test", MINIMAL_TEMPLATE, {})
        const result = converter.init()
        const headings = flatten(result.content).filter(node =>
            node.type?.startsWith("heading")
        )
        expect(headings.map(h => h.type)).toEqual([
            "heading6",
            "heading1",
            "heading2"
        ])
    })

    it("keeps narrow inline images instead of discarding images under 1 inch wide", () => {
        const json = {
            "pandoc-api-version": [1, 23, 1, 2],
            meta: {},
            blocks: [
                {
                    t: "Para",
                    c: [
                        {
                            t: "Image",
                            c: [
                                ["", [], [["width", "0.2in"], ["height", "0.25in"]]],
                                [],
                                ["./small.png", ""]
                            ]
                        }
                    ]
                }
            ]
        }
        const converter = new PandocConvert(json, "pandoc-image-test", MINIMAL_TEMPLATE, {})
        const result = converter.init()
        const nodes = flatten(result.content)
        expect(nodes.some(node => node.type === "image")).toBe(true)
        expect(Object.keys(converter.images)).toHaveLength(1)
    })
})
