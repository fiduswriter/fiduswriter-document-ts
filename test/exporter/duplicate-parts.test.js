import {describe, expect, it} from "@jest/globals"
import {Window} from "happy-dom"
import JSZip from "jszip"

import {
    generateDocxTemplate,
    generateOdtTemplate
} from "../../src/exporter/template/index.js"
const {DOCXExporter} = await import("../../src/exporter/docx/index.js")
const {ODTExporter} = await import("../../src/exporter/odt/index.js")

const fakeCSL = {
    getEngine: () =>
        Promise.resolve({
            updateItems: () => {},
            appendCitationCluster: () => [],
            cslXml: {dataObj: {attrs: {class: "in-text"}}},
            makeBibliography: () => [{entry_ids: []}, []],
            citation: {opt: {}},
            sys: {}
        })
}

const makeDoc = withDuplicateBody => {
    const bodyParts = [
        {
            type: "richtext_part",
            attrs: {id: "body", title: "Body"},
            content: [
                {
                    type: "paragraph",
                    content: [{type: "text", text: "First part text"}]
                }
            ]
        }
    ]
    if (withDuplicateBody) {
        bodyParts.push({
            type: "richtext_part",
            attrs: {id: "body", title: "Body"},
            content: [
                {
                    type: "paragraph",
                    content: [{type: "text", text: "Second part text"}]
                }
            ]
        })
    }
    const content = {
        type: "doc",
        attrs: {papersize: "A4", language: "en-US"},
        content: [
            {
                type: "title",
                attrs: {id: "title"},
                content: [{type: "text", text: "Duplicate Part Test"}]
            },
            ...bodyParts
        ]
    }
    return {
        title: "Duplicate Part Test",
        path: "",
        content,
        settings: {
            language: "en-US",
            citationstyle: "apa",
            copyright: {
                holder: false,
                year: false,
                freeToRead: true,
                licenses: []
            },
            bibliography_header: {}
        },
        comments: {}
    }
}

describe("exporters handle duplicate richtext_part ids", () => {
    it("exports both ODT parts without crashing", async () => {
        const doc = makeDoc(true)
        const templateBlob = await generateOdtTemplate(doc.content)
        const exporter = new ODTExporter(
            doc,
            "template.odt",
            {},
            {},
            fakeCSL,
            templateBlob
        )
        const result = await exporter.init()
        const zip = await JSZip.loadAsync(await result.data.arrayBuffer())
        const contentXml = await zip.file("content.xml").async("string")
        expect(contentXml).toContain("First part text")
        expect(contentXml).toContain("Second part text")
    })

    it("exports both DOCX parts without crashing", async () => {
        const window = new Window({url: "http://localhost"})
        const prevWindow = global.window
        const prevDocument = global.document
        const prevDOMParser = global.DOMParser
        global.window = window
        global.document = window.document
        global.DOMParser = window.DOMParser
        try {
            const doc = makeDoc(true)
            const templateBlob = await generateDocxTemplate(doc.content)
            const exporter = new DOCXExporter(
                doc,
                "template.docx",
                {},
                {},
                fakeCSL,
                templateBlob
            )
            const result = await exporter.init()
            const zip = await JSZip.loadAsync(await result.data.arrayBuffer())
            const documentXml = await zip
                .file("word/document.xml")
                .async("string")
            expect(documentXml).toContain("First part text")
            expect(documentXml).toContain("Second part text")
        } finally {
            global.window = prevWindow
            global.document = prevDocument
            global.DOMParser = prevDOMParser
        }
    })
})
