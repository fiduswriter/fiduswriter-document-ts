import {readFileSync} from "node:fs"
import {dirname, join} from "node:path"
import {fileURLToPath} from "node:url"
import {beforeAll, describe, expect, it, jest} from "@jest/globals"
import {Window} from "happy-dom"
import JSZip from "jszip"

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const TEMPLATE_FIXTURE_PATH = join(
    __dirname,
    "..",
    "fixtures",
    "input",
    "minimal.docx"
)

jest.unstable_mockModule("fwtoolkit", () => ({
    escapeText: str =>
        str
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;"),
    shortFileTitle: (title, path) => title || path || "untitled",
    isSafeLinkHref: href => {
        if (typeof href !== "string") {
            return false
        }
        const trimmed = href.trim()
        if (!trimmed) {
            return false
        }
        if (trimmed.startsWith("#")) {
            return true
        }
        try {
            const url = new URL(trimmed, "http://localhost")
            return ["http:", "https:"].includes(url.protocol)
        } catch {
            return false
        }
    },
    addAlert: (_type, _message) => {},
    get: async _url => {
        const buffer = readFileSync(TEMPLATE_FIXTURE_PATH)
        return {
            blob: () => Promise.resolve(buffer),
            json: () => Promise.resolve({})
        }
    },
    post: async (_url, _params) => ({ok: true}),
    postJson: async (_url, _data) => ({json: {}}),
    getJson: async _url => ({}),
    convertDataURIToBlob: _dataURI => new Blob(),
    gettext: str => str,
    interpolate: (str, args) => str.replace(/%s/g, () => String(args.shift())),
    noSpaceTmp: (strings, ...values) => {
        const tmpStrings = Array.from(strings)
        let combined = ""
        while (tmpStrings.length > 0 || values.length > 0) {
            if (tmpStrings.length > 0) {
                combined += tmpStrings.shift()
            }
            if (values.length > 0) {
                const value = values.shift()
                combined +=
                    value !== undefined && value !== null ? String(value) : ""
            }
        }
        return combined
            .split("\n")
            .map(line => line.replace(/^\s*/g, ""))
            .join("")
    },
    longFilePath: (path, filename) => `${path}${filename}`
}))

// Exercise the real BiblioJSON citation parser rather than the exporter test mock.
jest.unstable_mockModule("bibliojson", async () => {
    return await import("../../node_modules/bibliojson/lib/index.js")
})

const {DocxConvert} = await import("../../src/importer/docx/convert.js")
const {DOCXExporter} = await import("../../src/exporter/docx/index.js")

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

const TEMPLATE_DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14 w15 w16se w16cid w16 w16cex w16sdtdh wp14">
<w:body>
<w:p><w:r><w:t>{title}</w:t></w:r></w:p>
<w:p><w:r><w:t>{@body}</w:t></w:r></w:p>
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
</w:body>
</w:document>`

const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Title"/></w:pPr>
      <w:r><w:t>My </w:t></w:r>
      <w:fldSimple w:instr="PAGE"><w:r><w:t>Doc</w:t></w:r></w:fldSimple>
    </w:p>
    <w:p><w:r><w:t>Body text.</w:t></w:r></w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="5000" w:type="pct"/>
        <w:jc w:val="left"/>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="3000"/>
        <w:gridCol w:w="3000"/>
        <w:gridCol w:w="3000"/>
      </w:tblGrid>
      <w:tr>
        <w:trPr><w:tblHeader/></w:trPr>
        <w:tc>
          <w:tcPr><w:gridSpan w:val="2"/></w:tcPr>
          <w:p><w:r><w:t>A1</w:t></w:r></w:p>
        </w:tc>
        <w:tc>
          <w:tcPr><w:vMerge w:val="restart"/></w:tcPr>
          <w:p><w:r><w:t>B1</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>A2</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>B2</w:t></w:r></w:p></w:tc>
        <w:tc>
          <w:tcPr><w:vMerge/></w:tcPr>
          <w:p><w:r><w:t>ignored</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
    </w:tbl>
    <w:p>
      <w:moveFrom w:author="Alice" w:date="2024-01-01T00:00:00Z">
        <w:r><w:delText>moved away</w:delText></w:r>
      </w:moveFrom>
      <w:moveTo w:author="Alice" w:date="2024-01-01T00:00:00Z">
        <w:r><w:t>moved here</w:t></w:r>
      </w:moveTo>
      <w:proofErr w:id="1"/>
      <w:bookmarkStart w:id="2" w:name="bm1"/>
      <w:bookmarkEnd w:id="2"/>
    </w:p>
    <w:p>
      <w:fldSimple w:instr="PAGE"><w:r><w:t>3</w:t></w:r></w:fldSimple>
    </w:p>
    <w:sdt>
      <w:sdtPr/>
      <w:sdtContent>
        <w:p><w:r><w:t>inside sdt</w:t></w:r></w:p>
      </w:sdtContent>
    </w:sdt>
    <w:sectPr/>
  </w:body>
</w:document>`

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
</w:styles>`

const flatten = (node, result = []) => {
    result.push(node)
    if (node.content) {
        node.content.forEach(child => flatten(child, result))
    }
    return result
}

describe("DOCX importer integration", () => {
    let imported

    beforeAll(async () => {
        const zip = new JSZip()
        zip.file("word/document.xml", DOCUMENT_XML)
        zip.file("word/styles.xml", STYLES_XML)
        const docx = new DocxConvert(
            zip,
            "docx-integration-test",
            MINIMAL_TEMPLATE,
            {}
        )
        imported = await docx.init()
    })

    it("returns a doc node with a title", () => {
        expect(imported.content.type).toBe("doc")
        const title = imported.content.content.find(
            node => node.type === "title"
        )
        expect(title).toBeDefined()
    })

    it("flattens non-text content in the title to plain text", () => {
        const title = imported.content.content.find(
            node => node.type === "title"
        )
        expect(title.content).toEqual([{type: "text", text: "My Doc"}])
    })

    it("imports tables with colspan and rowspan", () => {
        const descendants = flatten(imported.content)
        const table = descendants.find(node => node.type === "table")
        expect(table).toBeDefined()
        expect(table.attrs.width).toBe("100")
        expect(table.attrs.aligned).toBe("left")
        const body = table.content.find(node => node.type === "table_body")
        expect(body.content.length).toBe(2)

        const [row1, row2] = body.content
        expect(row1.content.length).toBe(2)
        expect(row1.content[0].type).toBe("table_header")
        expect(row1.content[0].attrs.colspan).toBe(2)
        expect(row1.content[0].attrs.rowspan).toBe(1)
        expect(row1.content[1].attrs.rowspan).toBe(2)

        // The vMerge-continuation cell is folded into the rowspan above.
        expect(row2.content.length).toBe(2)
        expect(
            row2.content.every(cell => cell.type === "table_cell")
        ).toBe(true)
    })

    it("keeps the table cell text", () => {
        const descendants = flatten(imported.content)
        const texts = descendants
            .filter(node => node.type === "text")
            .map(node => node.text)
        expect(texts).toContain("A1")
        expect(texts).toContain("B1")
        expect(texts).toContain("A2")
        expect(texts).toContain("B2")
        expect(texts).not.toContain("ignored")
    })

    it("imports tracked moves as insertion/deletion marks", () => {
        const descendants = flatten(imported.content)
        const texts = descendants.filter(node => node.type === "text")
        const movedAway = texts.find(node => node.text === "moved away")
        const movedHere = texts.find(node => node.text === "moved here")
        expect(movedAway).toBeDefined()
        expect(movedHere).toBeDefined()
        expect(
            movedAway.marks?.some(mark => mark.type === "deletion")
        ).toBe(true)
        expect(
            movedHere.marks?.some(mark => mark.type === "insertion")
        ).toBe(true)
    })

    it("keeps the display text of simple fields", () => {
        const descendants = flatten(imported.content)
        const texts = descendants
            .filter(node => node.type === "text")
            .map(node => node.text)
        expect(texts).toContain("3")
    })

    it("unwraps block-level content controls", () => {
        const descendants = flatten(imported.content)
        const texts = descendants
            .filter(node => node.type === "text")
            .map(node => node.text)
        expect(texts).toContain("inside sdt")
    })
})

describe("DOCX importer regression fixes", () => {
    const flatten = (node, result = []) => {
        result.push(node)
        if (node.content) {
            node.content.forEach(child => flatten(child, result))
        }
        return result
    }
    const XXML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Rubrik1"/></w:pPr><w:r><w:t>Localized heading</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading8"/></w:pPr><w:r><w:t>Deep heading</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="ReportStyle"/></w:pPr><w:r><w:t>Based heading</w:t></w:r></w:p>
    <w:p><w:r><w:t>Before </w:t><w:tab/><w:t>after</w:t><w:br/><w:t>end 0.0 18.20</w:t></w:r>
      <w:smartTag w:uri="x" w:element="place"><w:r><w:t>smart text</w:t></w:r></w:smartTag>
    </w:p>
    <w:p>
      <w:r><w:t>Figure intro </w:t></w:r>
      <w:r><w:drawing><wp:inline><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr/><pic:blipFill><a:blip r:embed="rIdImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>
    </w:p>
  </w:body>
</w:document>`
    const XSTYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Rubrik1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading8"><w:name w:val="heading 8"/></w:style>
  <w:style w:type="paragraph" w:styleId="ReportStyle"><w:name w:val="Report Style"/><w:basedOn w:val="Rubrik1"/></w:style>
</w:styles>`
    const XRELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`

    it("recognizes localized/based-on heading styles and clamps levels", async () => {
        const zip = new JSZip()
        zip.file("word/document.xml", XXML)
        zip.file("word/styles.xml", XSTYLES)
        zip.file("word/_rels/document.xml.rels", XRELS)
        zip.file("word/media/image1.png", new Uint8Array([137, 80, 78, 71]))
        const importer = new DocxConvert(zip, "heading-test", MINIMAL_TEMPLATE, {})
        const imported = await importer.init()
        const nodes = flatten(imported.content)
        const title = nodes.find(node => node.type === "title")
        expect(title.content?.[0]?.text).toBe("Localized heading")
        const headings = nodes.filter(node => node.type?.startsWith("heading"))
        const types = headings.map(node => node.type)
        expect(types.filter(type => type === "heading1").length).toBe(1)
        expect(types).toContain("heading6")
        expect(types).not.toContain("heading0")
        expect(types).not.toContain("heading8")
    })

    it("keeps all text in a run and unwraps smartTag", async () => {
        const zip = new JSZip()
        zip.file("word/document.xml", XXML)
        zip.file("word/styles.xml", XSTYLES)
        zip.file("word/_rels/document.xml.rels", XRELS)
        zip.file("word/media/image1.png", new Uint8Array([137, 80, 78, 71]))
        const importer = new DocxConvert(zip, "run-test", MINIMAL_TEMPLATE, {})
        const imported = await importer.init()
        const nodes = flatten(imported.content)
        const texts = nodes.filter(node => node.type === "text").map(node => node.text)
        expect(texts.join("")).toContain("Before ")
        expect(texts.join("")).toContain("\tafter")
        expect(texts.join("")).toContain("end 0.0 18.20")
        expect(texts.join("")).toContain("smart text")
        expect(nodes.some(node => node.type === "hard_break")).toBe(true)
    })

    it("keeps paragraph text alongside an anchored image", async () => {
        const zip = new JSZip()
        zip.file("word/document.xml", XXML)
        zip.file("word/styles.xml", XSTYLES)
        zip.file("word/_rels/document.xml.rels", XRELS)
        zip.file("word/media/image1.png", new Uint8Array([137, 80, 78, 71]))
        const importer = new DocxConvert(zip, "drawing-test", MINIMAL_TEMPLATE, {})
        const imported = await importer.init()
        const nodes = flatten(imported.content)
        const texts = nodes.filter(node => node.type === "text").map(node => node.text)
        expect(texts.join("")).toContain("Figure intro")
        expect(nodes.filter(node => node.type === "figure").length).toBe(1)
        expect(nodes.filter(node => node.type === "image").length).toBe(1)
    })

    it("imports a document whose title paragraph is empty without crashing", async () => {
        const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
  <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr></w:p>
  <w:p><w:r><w:t>Body text</w:t></w:r></w:p>
</w:body></w:document>`
        const zip = new JSZip()
        zip.file("word/document.xml", xml)
        zip.file("word/styles.xml", STYLES_XML)
        const bytes = await zip.generateAsync({type: "uint8array"})
        const {DocxImporter} = await import("../../src/importer/docx/index.js")
        const backend = {
            createDoc: async () => ({id: 1, path: ""}),
            saveImages: async () => ({}),
            saveDocument: async () => ({added: 1, updated: 1})
        }
        const importer = new DocxImporter(
            new Blob([bytes]),
            {id: 1, name: "Test", username: "test"},
            "",
            "title-regression",
            {getTemplate: async () => MINIMAL_TEMPLATE, nativeBackend: backend}
        )
        const output = await importer.init()
        expect(output.ok).toBe(true)
        expect(output.doc?.title).toBe("Untitled")
    })

    it("ignores XML comments inside paragraphs while scanning for visual content", async () => {
        const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
  <!-- document-level comment -->
  <w:p><!-- paragraph comment --><w:r><w:t>Text with comment</w:t></w:r></w:p>
</w:body></w:document>`
        const zip = new JSZip()
        zip.file("word/document.xml", xml)
        zip.file("word/styles.xml", STYLES_XML)
        const imported = await new DocxConvert(
            zip,
            "xml-comment-test",
            MINIMAL_TEMPLATE,
            {}
        ).init()
        const texts = flatten(imported.content)
            .filter(node => node.type === "text")
            .map(node => node.text)
            .join("")
        expect(texts).toContain("Text with comment")
    })

    it("merges sections that resolve to the same template part id", async () => {
        const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
  <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Doc Title</w:t></w:r></w:p>
  <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Funding body agreements</w:t></w:r></w:p>
  <w:p><w:r><w:t>First part.</w:t></w:r></w:p>
  <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>TITLE: Study</w:t></w:r></w:p>
  <w:p><w:r><w:t>Second part.</w:t></w:r></w:p>
</w:body></w:document>`
        const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
</w:styles>`
        const zip = new JSZip()
        zip.file("word/document.xml", xml)
        zip.file("word/styles.xml", styles)
        const imported = await new DocxConvert(
            zip,
            "duplicate-parts-test",
            MINIMAL_TEMPLATE,
            {}
        ).init()
        const parts = imported.content.content.filter(
            node => node.type === "richtext_part"
        )
        expect(parts.length).toBe(1)
        expect(parts[0].attrs.id || "body").toBe("body")
        const texts = flatten(imported.content)
            .filter(node => node.type === "text")
            .map(node => node.text)
            .join("")
        expect(texts).toContain("First part.")
        expect(texts).toContain("Second part.")
    })

    it("preserves the visible text of an EndNote bibliography field", async () => {
        const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
  <w:p><w:r><w:t>Body</w:t></w:r></w:p>
  <w:p>
    <w:r><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:instrText> ADDIN EN.REFLIST </w:instrText></w:r>
    <w:r><w:fldChar w:fldCharType="separate"/></w:r>
    <w:r><w:t>1.</w:t><w:tab/><w:t>Reference text here.</w:t></w:r>
  </w:p>
  <w:p><w:r><w:t>2.</w:t><w:tab/><w:t>Second reference.</w:t></w:r>
    <w:r><w:fldChar w:fldCharType="end"/></w:r>
  </w:p>
</w:body></w:document>`
        const zip = new JSZip()
        zip.file("word/document.xml", xml)
        zip.file("word/styles.xml", STYLES_XML)
        const importer = new DocxConvert(zip, "bib-field-test", MINIMAL_TEMPLATE, {})
        const imported = await importer.init()
        const texts = flatten(imported.content)
            .filter(node => node.type === "text")
            .map(node => node.text)
            .join("")
        expect(texts).toContain("Reference text here.")
        expect(texts).toContain("Second reference.")
    })
})

describe("DOCX import/export round trip with tables", () => {
    it("exports imported tables and re-imports them intact", async () => {
        const window = new Window({url: "http://localhost"})
        const prevWindow = global.window
        const prevDocument = global.document
        const prevDOMParser = global.DOMParser
        global.window = window
        global.document = window.document
        global.DOMParser = window.DOMParser
        try {
            const zip = new JSZip()
            zip.file("word/document.xml", DOCUMENT_XML)
            zip.file("word/styles.xml", STYLES_XML)
            const docx = new DocxConvert(
                zip,
                "docx-roundtrip-test",
                MINIMAL_TEMPLATE,
                {}
            )
            const imported = await docx.init()

            const doc = {
                title:
                    imported.content.content[0].content?.[0]?.text ||
                    "Untitled",
                content: imported.content,
                settings: imported.settings,
                comments: imported.comments
            }
            const fakeCiteproc = {
                updateItems: () => {},
                appendCitationCluster: () => [],
                cslXml: {dataObj: {attrs: {class: "in-text"}}},
                makeBibliography: () => [{entry_ids: []}, []],
                citation: {opt: {}},
                sys: {}
            }
            const fakeCSL = {
                getEngine: () => Promise.resolve(fakeCiteproc)
            }
            // Build an export template with real placeholders from the
            // minimal.docx fixture.
            const templateZip = await JSZip.loadAsync(
                readFileSync(TEMPLATE_FIXTURE_PATH)
            )
            templateZip.file("word/document.xml", TEMPLATE_DOCUMENT_XML)
            const templateBlob = await templateZip.generateAsync({
                type: "blob"
            })
            const exporter = new DOCXExporter(
                doc,
                "template.docx",
                {},
                {},
                fakeCSL,
                templateBlob
            )
            const result = await exporter.init()
            const outputZip = await JSZip.loadAsync(
                await result.data.arrayBuffer()
            )
            const documentXml = await outputZip
                .file("word/document.xml")
                ?.async("string")
            expect(documentXml).toContain("<w:tbl>")
            // Horizontal merges use the modern w:gridSpan form.
            expect(documentXml).toContain('<w:gridSpan w:val="2"/>')
            // Header rows are marked to repeat on each page.
            expect(documentXml).toContain("<w:tblHeader/>")
            expect(documentXml).toContain('<w:vMerge w:val="restart"/>')

            // Re-import the exported file: the tables must come back.
            const reimported = new DocxConvert(
                outputZip,
                "docx-roundtrip-test-2",
                MINIMAL_TEMPLATE,
                {}
            )
            const second = await reimported.init()
            const descendants = flatten(second.content)
            const tables = descendants.filter(node => node.type === "table")
            expect(tables.length).toBe(1)
            const body = descendants.find(
                node => node.type === "table_body"
            )
            expect(body.content.length).toBe(2)
            const texts = descendants
                .filter(node => node.type === "text")
                .map(node => node.text)
            expect(texts).toContain("A1")
            expect(texts).toContain("B1")
            expect(texts).toContain("A2")
            expect(texts).toContain("B2")
        } finally {
            global.window = prevWindow
            global.document = prevDocument
            global.DOMParser = prevDOMParser
        }
    })
})

describe("DOCX citation fields across tracked-change wrappers and managers", () => {
    const escapeXml = value =>
        value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

    const endNoteInstr = (recNum, name) =>
        escapeXml(
            ` ADDIN EN.CITE <EndNote><Cite><Author>${name}</Author><Year>2020</Year><RecNum>${recNum}</RecNum>` +
                `<record><rec-number>${recNum}</rec-number><ref-type name="Journal Article">17</ref-type>` +
                `<titles><title>Paper ${recNum}</title></titles>` +
                `<contributors><authors><author>${name}, A.</author></authors></contributors>` +
                `<dates><year>2020</year></dates></record></Cite></EndNote>`
        )

    const importXml = async xml => {
        const zip = new JSZip()
        zip.file(
            "word/document.xml",
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${xml}<w:sectPr/></w:body></w:document>`
        )
        zip.file("word/styles.xml", STYLES_XML)
        const bibliography = {}
        const importer = new DocxConvert(
            zip,
            "citation-wrapper-test",
            MINIMAL_TEMPLATE,
            bibliography
        )
        const imported = await importer.init()
        return {imported, bibliography}
    }

    it("keeps both citations when one w:ins closes a field and opens the next", async () => {
        const xml = `<w:p>
          <w:ins><w:r><w:fldChar w:fldCharType="begin"/></w:r></w:ins>
          <w:r><w:instrText xml:space="preserve">${endNoteInstr(1, "Smith")}</w:instrText></w:r>
          <w:ins><w:r><w:fldChar w:fldCharType="separate"/></w:r></w:ins>
          <w:r><w:t>(1)</w:t></w:r>
          <w:ins>
            <w:r><w:fldChar w:fldCharType="end"/></w:r>
            <w:r><w:t>Between citations</w:t></w:r>
            <w:r><w:fldChar w:fldCharType="begin"/></w:r>
          </w:ins>
          <w:r><w:instrText xml:space="preserve">${endNoteInstr(2, "Jones")}</w:instrText></w:r>
          <w:ins><w:r><w:fldChar w:fldCharType="separate"/></w:r></w:ins>
          <w:r><w:t>(2)</w:t></w:r>
          <w:ins><w:r><w:fldChar w:fldCharType="end"/></w:r></w:ins>
        </w:p>`
        const {imported, bibliography} = await importXml(xml)
        const nodes = flatten(imported.content)
        expect(nodes.filter(node => node.type === "citation")).toHaveLength(2)
        expect(Object.keys(bibliography)).toHaveLength(2)
        const texts = nodes
            .filter(node => node.type === "text")
            .map(node => node.text)
            .join(" ")
        expect(texts).toContain("Between citations")
    })

    it("imports Bibus, Reference Manager, RefWorks and BEC field citations", async () => {
        const refmanXml =
            '<Refman><Cite><Author>Malmberg</Author><Year>1995</Year><RecNum>10</RecNum>' +
            '<MDL Ref_Type="Journal"><Title_Primary>Refman paper</Title_Primary>' +
            '<Authors_Primary>Malmberg,K.</Authors_Primary><Periodical>Cardiol</Periodical>' +
            '<Date_Primary>1995</Date_Primary></MDL></Cite></Refman>'
        const xml = `<w:p>
          <w:r><w:fldChar w:fldCharType="begin"/></w:r>
          <w:r><w:instrText xml:space="preserve">${escapeXml(
              "ADDIN BibusRef<Id>5</Id><Author>Oubre, A Y</Author><Title>Bibus paper</Title><Journal>Diabetologia</Journal><Year>1997</Year><BibliographicType>ARTICLE</BibliographicType>"
          )}</w:instrText></w:r>
          <w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>(A)</w:t></w:r>
          <w:r><w:fldChar w:fldCharType="end"/></w:r>
        </w:p>
        <w:p>
          <w:r><w:fldChar w:fldCharType="begin"/></w:r>
          <w:r><w:instrText xml:space="preserve">${escapeXml(`ADDIN REFMGR.CITE ${refmanXml}`)}</w:instrText></w:r>
          <w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>(B)</w:t></w:r>
          <w:r><w:fldChar w:fldCharType="end"/></w:r>
        </w:p>
        <w:p>
          <w:r><w:fldChar w:fldCharType="begin"/></w:r>
          <w:r><w:instrText>ADDIN RW.CITE{{20 Lee,Jan 2010; 21 Park,Kim 2012}}</w:instrText></w:r>
          <w:r><w:fldChar w:fldCharType="end"/></w:r>
        </w:p>
        <w:p>
          <w:r><w:fldChar w:fldCharType="begin"/></w:r>
          <w:r><w:instrText>ADDIN BEC{Lear, 2007, Health Aff, 26, 409-19}</w:instrText></w:r>
          <w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>(C)</w:t></w:r>
          <w:r><w:fldChar w:fldCharType="end"/></w:r>
        </w:p>`
        const {imported, bibliography} = await importXml(xml)
        const citations = flatten(imported.content).filter(
            node => node.type === "citation"
        )
        expect(citations).toHaveLength(4)
        expect(Object.keys(bibliography).length).toBeGreaterThanOrEqual(5)
        // The instruction-only RW.CITE field must render a citation node.
        expect(citations[2].attrs.references.length).toBe(2)
    })
})
