import {describe, expect, it} from "@jest/globals"
import {Node as PMNode} from "prosemirror-model"

const {acceptAllNoInsertions} = await import(
    "../../src/transform/accept_all_no_insertions.js"
)
const {docSchema} = await import("../../src/schema/document/index.js")
const {fnSchema} = await import("../../src/schema/footnotes.js")

const deletion = {
    type: "deletion",
    user: 1,
    username: "Reviewer",
    date: 12345
}

const deletedText = {
    type: "text",
    text: "removed",
    marks: [{type: "deletion", attrs: deletion}]
}

const deletedList = {
    type: "ordered_list",
    attrs: {id: "L1", order: 1, track: [deletion]},
    content: [
        {
            type: "list_item",
            attrs: {track: []},
            content: [
                {
                    type: "paragraph",
                    attrs: {track: [deletion]},
                    content: [deletedText]
                }
            ]
        }
    ]
}

const collectText = node => {
    if (Array.isArray(node)) {
        return node.map(collectText).join("")
    }
    if (!node || typeof node !== "object") {
        return ""
    }
    if (node.type === "text") {
        return node.text || ""
    }
    if (node.type === "footnote") {
        return collectText(node.attrs?.footnote || [])
    }
    return (node.content || []).map(collectText).join("")
}

describe("acceptAllNoInsertions robustness", () => {
    it("deletes a tracked ordered list without leaving invalid part content", () => {
        const doc = PMNode.fromJSON(docSchema, {
            type: "doc",
            content: [
                {type: "title", content: [{type: "text", text: "Title"}]},
                {
                    type: "richtext_part",
                    attrs: {id: "body", title: "Body"},
                    content: [
                        {
                            type: "paragraph",
                            content: [{type: "text", text: "kept"}]
                        },
                        deletedList
                    ]
                }
            ]
        })
        const result = acceptAllNoInsertions(doc)
        expect(result.child(0).type.name).toBe("title")
        expect(result.child(1).type.name).toBe("richtext_part")
        expect(result.check()).toBeUndefined()
        expect(collectText(result.toJSON())).toBe("Titlekept")
    })

    it("keeps a footnote valid when its only tracked block is deleted", () => {
        const doc = PMNode.fromJSON(docSchema, {
            type: "doc",
            content: [
                {type: "title", content: [{type: "text", text: "Title"}]},
                {
                    type: "richtext_part",
                    attrs: {id: "body", title: "Body"},
                    content: [
                        {
                            type: "paragraph",
                            content: [
                                {type: "text", text: "Body"},
                                {
                                    type: "footnote",
                                    attrs: {footnote: [deletedList]}
                                }
                            ]
                        }
                    ]
                }
            ]
        })
        const result = acceptAllNoInsertions(doc)
        expect(result.check()).toBeUndefined()
        const json = result.toJSON()
        const footnote = json.content[1].content[0].content[1]
        expect(Array.isArray(footnote.attrs.footnote)).toBe(true)
        expect(footnote.attrs.footnote.length).toBe(1)
        expect(footnote.attrs.footnote[0].type).toBe("paragraph")
        expect(collectText(json)).toBe("TitleBody")
    })

    it("accepts changes in a footnote containing a Fidus table and superscripts", () => {
        const footnoteContent = [
            {
                type: "paragraph",
                content: [
                    {
                        type: "text",
                        text: "1",
                        marks: [{type: "sup"}]
                    }
                ]
            },
            {
                type: "table",
                attrs: {
                    id: "T1",
                    track: [],
                    width: "100",
                    aligned: "center",
                    layout: "fixed",
                    category: "none",
                    caption: false
                },
                content: [
                    {
                        type: "table_caption",
                        content: [{type: "text", text: "Caption"}]
                    },
                    {
                        type: "table_body",
                        content: [
                            {
                                type: "table_row",
                                content: [
                                    {
                                        type: "table_cell",
                                        attrs: {
                                            colspan: 1,
                                            rowspan: 1,
                                            track: []
                                        },
                                        content: [
                                            {
                                                type: "paragraph",
                                                content: [
                                                    {
                                                        type: "text",
                                                        text: "cell"
                                                    }
                                                ]
                                            }
                                        ]
                                    }
                                ]
                            }
                        ]
                    }
                ]
            }
        ]
        const doc = PMNode.fromJSON(docSchema, {
            type: "doc",
            content: [
                {type: "title", content: [{type: "text", text: "Title"}]},
                {
                    type: "richtext_part",
                    attrs: {id: "body", title: "Body"},
                    content: [
                        {
                            type: "paragraph",
                            content: [
                                {
                                    type: "footnote",
                                    attrs: {footnote: footnoteContent}
                                }
                            ]
                        }
                    ]
                }
            ]
        })
        const result = acceptAllNoInsertions(doc)
        expect(result.check()).toBeUndefined()
        const json = result.toJSON()
        expect(collectText(json)).toBe("Title1Captioncell")
    })

    it("fnSchema defines the document table structure and inline marks", () => {
        expect(fnSchema.nodes.table).toBeDefined()
        expect(fnSchema.nodes.table_caption).toBeDefined()
        expect(fnSchema.nodes.table_body).toBeDefined()
        expect(fnSchema.marks.sup).toBeDefined()
        expect(fnSchema.marks.sub).toBeDefined()
        expect(fnSchema.marks.code).toBeDefined()
    })
})
