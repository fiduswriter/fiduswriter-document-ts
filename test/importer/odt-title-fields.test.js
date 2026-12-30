import {dirname} from "node:path"
import {fileURLToPath} from "node:url"
import {beforeAll, describe, expect, it} from "@jest/globals"

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const {OdtConvert} = await import("../../src/importer/odt/convert.js")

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
            {type: "richtext_part", attrs: {title: "Body"}}
        ]
    }
}

const CONTENT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
    xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
    xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
    xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
    office:version="1.2">
  <office:body>
    <office:text>
      <text:p text:style-name="Title">My <text:page-number>3</text:page-number> title</text:p>
      <text:p>Page <text:page-number>3</text:page-number> of <text:page-count>12</text:page-count></text:p>
    </office:text>
  </office:body>
</office:document-content>`

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles
    xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
    xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
    xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
    office:version="1.2">
</office:document-styles>`

const flatten = (node, result = []) => {
    result.push(node)
    if (node.content) {
        node.content.forEach(child => flatten(child, result))
    }
    return result
}

describe("ODT importer regression fixes", () => {
    const ODT_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
    xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
    xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
    xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
    xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
    xmlns:xlink="http://www.w3.org/1999/xlink">
  <office:body><office:text>`
    const ODT_TAIL = `</office:text></office:body></office:document-content>`
    const fixFlatten = (node, result = []) => {
        result.push(node)
        if (node.content) node.content.forEach(child => fixFlatten(child, result))
        if (node.type === "footnote" && node.attrs?.footnote) {
            node.attrs.footnote.forEach(child => fixFlatten(child, result))
        }
        return result
    }
    const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0">
  <office:styles>
    <style:style style:name="Body" style:family="paragraph">
      <style:paragraph-properties fo:text-align="center" fo:margin-top="0.5in"/>
      <style:text-properties fo:font-family="Arial" fo:font-size="14pt" fo:font-weight="bold"/>
    </style:style>
  </office:styles>
</office:document-styles>`

    it("does not turn typography-only styles into headings and clamps heading levels", () => {
        const contentXml =
            ODT_HEAD +
            `<text:p text:style-name="Body">Ordinary body paragraph</text:p>
             <text:h text:outline-level="8">Deep heading</text:h>` +
            ODT_TAIL
        const importer = new OdtConvert(
            contentXml,
            stylesXml,
            "",
            "",
            "odt-heading-regression",
            MINIMAL_TEMPLATE,
            {},
            {}
        )
        const imported = importer.init()
        const nodes = fixFlatten(imported.content)
        const bodyPara = nodes.find(
            node =>
                node.type === "paragraph" &&
                node.content?.some(child => child.text === "Ordinary body paragraph")
        )
        expect(bodyPara).toBeDefined()
        expect(nodes.some(node => node.type === "heading6")).toBe(true)
        expect(nodes.some(node => node.type === "heading8")).toBe(false)
    })

    it("does not treat custom styles whose names merely contain heading or title as headings", () => {
        const customStylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0">
  <office:styles>
    <style:style style:name="M_5f_Heading1" style:display-name="M_Heading1" style:family="paragraph"/>
    <style:style style:name="APA_20_Heading_20_Center" style:display-name="APA Heading Center" style:family="paragraph"/>
    <style:style style:name="EndNote_20_Bibliography_20_Title" style:display-name="EndNote Bibliography Title" style:family="paragraph"/>
    <style:style style:name="title1" style:family="paragraph"/>
    <style:style style:name="Heading_20_1" style:display-name="Heading 1" style:family="paragraph"/>
  </office:styles>
</office:document-styles>`
        const contentXml =
            ODT_HEAD +
            `<text:p text:style-name="M_5f_Heading1">Custom heading-like body</text:p>
             <text:p text:style-name="APA_20_Heading_20_Center">APA centered body</text:p>
             <text:p text:style-name="EndNote_20_Bibliography_20_Title">References</text:p>
             <text:p text:style-name="title1">Body from title1</text:p>
             <text:p text:style-name="Heading_20_1">Real styled heading</text:p>` +
            ODT_TAIL
        const importer = new OdtConvert(
            contentXml,
            customStylesXml,
            "",
            "",
            "odt-custom-style-regression",
            MINIMAL_TEMPLATE,
            {},
            {}
        )
        const imported = importer.init()
        const nodes = fixFlatten(imported.content)
        const paragraphs = nodes
            .filter(node => node.type === "paragraph")
            .map(node => node.content?.map(child => child.text || "").join("") || "")
        expect(paragraphs).toEqual(
            expect.arrayContaining([
                "Custom heading-like body",
                "APA centered body",
                "References",
                "Body from title1"
            ])
        )
        const heading = nodes.find(node => node.type === "heading1")
        expect(heading).toBeDefined()
        expect(heading.content?.map(child => child.text || "").join("")).toBe(
            "Real styled heading"
        )
    })

    it("keeps text, tabs, line breaks and inline frames in a paragraph", () => {
        const contentXml =
            ODT_HEAD +
            `<text:p text:style-name="Body">Before<text:tab/>after<text:line-break/>end
               <draw:frame svg:width="6cm" svg:height="3cm">
                 <draw:text-box><table:table table:name="T1"><table:table-row><table:table-cell><text:p>Cell text</text:p></table:table-cell></table:table-row></table:table></draw:text-box>
               </draw:frame>
             </text:p>` +
            ODT_TAIL
        const importer = new OdtConvert(
            contentXml,
            stylesXml,
            "",
            "",
            "odt-inline-regression",
            MINIMAL_TEMPLATE,
            {},
            {}
        )
        const imported = importer.init()
        const nodes = fixFlatten(imported.content)
        const texts = nodes
            .filter(node => node.type === "text")
            .map(node => node.text)
            .join("")
        expect(texts).toContain("Before\tafter")
        expect(texts).toContain("end")
        expect(texts).toContain("Cell text")
        expect(nodes.some(node => node.type === "hard_break")).toBe(true)
        expect(nodes.some(node => node.type === "table")).toBe(true)
    })
})

describe("ODT importer title and field handling", () => {
    let imported

    beforeAll(async () => {
        const importer = new OdtConvert(
            CONTENT_XML,
            STYLES_XML,
            "",
            "",
            "odt-title-fields-test",
            MINIMAL_TEMPLATE,
            {},
            {}
        )
        imported = importer.init()
    })

    it("flattens fields in the title to plain text", () => {
        const title = imported.content.content.find(
            node => node.type === "title"
        )
        expect(title).toBeDefined()
        expect(title.content).toEqual([{type: "text", text: "My 3 title"}])
    })

    it("keeps the displayed text of page fields", () => {
        const descendants = flatten(imported.content)
        const texts = descendants
            .filter(node => node.type === "text")
            .map(node => node.text)
        // "Page 3 of 12" — the page-number/page-count field text is kept.
        expect(texts).toContain("Page ")
        expect(texts).toContain("3")
        expect(texts).toContain(" of ")
        expect(texts).toContain("12")
    })
})
