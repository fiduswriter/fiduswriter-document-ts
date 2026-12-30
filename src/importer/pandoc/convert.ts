import {parseCSL} from "bibliojson"

import {applyAnnotation, applyMarkToNodes, mergeTextNodes} from "./helpers.js"
import {gettext} from "fwtoolkit"
import type {BibDBEntry, FidusDoc, FidusNode, ImageDBEntry} from "../../types.js"

type PandocAttr = [string, string[], [string, string][]]

type PandocQuoteType = {t: "SingleQuote"} | {t: "DoubleQuote"}

type PandocMathType = {t: string}

interface PandocCitation {
    citationId: string
    citationPrefix: PandocInline[]
    citationSuffix: PandocInline[]
    citationMode: {t: string}
    citationNoteNum: number
    citationHash: number
}

type PandocMetaValue =
    | {t: "MetaInlines"; c: PandocInline[]}
    | {t: "MetaBlocks"; c: PandocBlock[]}
    | {t: "MetaList"; c: PandocMetaValue[]}
    | {t: "MetaString"; c: string}
    | {t: "MetaMap"; c: Record<string, PandocMetaValue>}
    | {t: "MetaBool"; c: boolean}

type PandocInline =
    | {t: "Str"; c: string}
    | {t: "Space"}
    | {t: "SoftBreak"}
    | {t: "LineBreak"}
    | {
          t:
              | "Emph"
              | "Strong"
              | "Underline"
              | "Strikeout"
              | "SmallCaps"
              | "Superscript"
              | "Subscript"
          c: PandocInline[]
      }
    | {t: "Code"; c: [PandocAttr, string]}
    | {t: "Link"; c: [PandocAttr, PandocInline[], [string, string]]}
    | {t: "Image"; c: [PandocAttr, PandocInline[], [string, string]]}
    | {t: "Note"; c: PandocBlock[]}
    | {t: "Math"; c: [PandocMathType, string]}
    | {t: "Quoted"; c: [PandocQuoteType, PandocInline[]]}
    | {t: "RawInline"; c: [string, string]}
    | {t: "Cite"; c: [PandocCitation[], PandocInline[]]}
    | {t: "Span"; c: [PandocAttr, PandocInline[]]}

type PandocListAttributes = [number, {t: string}, {t: string}]

type PandocDefinitionItem = [PandocInline[], PandocBlock[][]]

type PandocCaption = [PandocInline[], PandocBlock[]]

type PandocRow = [PandocAttr, PandocCell[]]
type PandocCell = [PandocAttr, unknown, number, number, PandocBlock[]]
type PandocTableHead = [PandocAttr, PandocRow[]]
type PandocTableBody = [PandocAttr, number, PandocRow[], PandocRow[]]
type PandocTableFoot = [PandocAttr, PandocRow[]]
type PandocTableContent = [
    PandocAttr,
    PandocCaption,
    unknown[],
    PandocTableHead,
    PandocTableBody[],
    PandocTableFoot
]
type PandocFigureContent = [PandocAttr, PandocCaption, PandocBlock[]]

type PandocBlock =
    | {t: "CodeBlock"; c: [PandocAttr, string]}
    | {t: "Div"; c: [PandocAttr, PandocBlock[]]}
    | {t: "Para" | "Plain"; c: PandocInline[]}
    | {t: "Header"; c: [number, PandocAttr, PandocInline[]]}
    | {t: "BlockQuote"; c: PandocBlock[]}
    | {t: "BulletList"; c: PandocBlock[][]}
    | {t: "DefinitionList"; c: PandocDefinitionItem[]}
    | {t: "OrderedList"; c: [PandocListAttributes, PandocBlock[][]]}
    | {t: "Table"; c: PandocTableContent}
    | {t: "Figure"; c: PandocFigureContent}
    | {t: "RawBlock"; c: [string, string]}
    | {t: "Null"}

interface PandocDoc {
    "pandoc-api-version": number[]
    meta?: Record<string, PandocMetaValue>
    blocks: PandocBlock[]
}

function isStr(inline: PandocInline): inline is PandocInline & {t: "Str"; c: string} {
    return inline.t === "Str"
}

function isNote(inline: PandocInline): inline is PandocInline & {t: "Note"; c: PandocBlock[]} {
    return inline.t === "Note"
}

function inlineText(inlines: PandocInline[]): string {
    return inlines
        .map(inline => {
            if (inline.t === "Str") {
                return inline.c
            }
            if (inline.t === "Space") {
                return " "
            }
            return ""
        })
        .join("")
}

export class PandocConvert {
    doc: PandocDoc
    importId: string
    template: {content: FidusDoc}
    bibliography: Record<string, BibDBEntry>
    images: Record<number, ImageDBEntry>
    language: string

    constructor(
        doc: PandocDoc,
        importId: string,
        template: {content: FidusDoc},
        bibliography: Record<string, BibDBEntry>
    ) {
        this.doc = doc
        this.importId = importId
        this.template = template
        this.bibliography = bibliography

        this.images = {}

        this.language = this.getLanguage()

    }

    private getLanguage(): string {
        const lang = this.doc.meta?.lang
        if (lang?.t === "MetaInlines" && lang.c[0]?.t === "Str") {
            return lang.c[0].c
        }
        return "en-US"
    }

    private metaInlines(key: string): PandocInline[] {
        const value = this.doc.meta?.[key]
        return value && value.t === "MetaInlines" ? value.c : []
    }

    private metaBlocks(key: string): PandocBlock[] {
        const value = this.doc.meta?.[key]
        return value && value.t === "MetaBlocks" ? value.c : []
    }

    private metaList(key: string): PandocMetaValue[] {
        const value = this.doc.meta?.[key]
        return value && value.t === "MetaList" ? value.c : []
    }

    init(): {content: FidusDoc; settings: Record<string, unknown>} {
        try {
            this.validatePandocFormat()
        } catch (error: unknown) {
            console.error("Pandoc format validation failed:", error)
            throw new Error(
                "Invalid Pandoc document format: " +
                    (error instanceof Error ? error.message : String(error))
            )
        }

        return {
            content: this.convert(),
            settings: {
                import_id: this.importId,
                tracked: false,
                language: this.language
            }
        }
    }

    validatePandocFormat(): boolean {
        // Check API version (Pandoc uses [major, minor, patch] or [major, minor, patch, tweak])
        if (
            !Array.isArray(this.doc["pandoc-api-version"]) ||
            this.doc["pandoc-api-version"].length < 3 ||
            !this.doc["pandoc-api-version"].every(
                (num: unknown) => typeof num === "number"
            )
        ) {
            throw new Error("Invalid or missing Pandoc API version")
        }

        // Check for required top-level properties
        if (!this.doc.blocks || !Array.isArray(this.doc.blocks)) {
            throw new Error("Missing or invalid blocks property")
        }

        // Check meta property structure if it exists
        if (this.doc.meta && typeof this.doc.meta !== "object") {
            throw new Error("Invalid meta property")
        }

        // Basic validation of block structure
        if (
            !this.doc.blocks.every(
                block =>
                    block &&
                    typeof block === "object" &&
                    typeof block.t === "string" &&
                    ("c" in block || block.t === "Null")
            )
        ) {
            throw new Error("Invalid block structure")
        }

        return true
    }

    convert(): FidusDoc {
        const templateParts = this.template.content.content.slice()
        templateParts.shift()
        // Create the outer document structure
        const document: FidusDoc = {
            type: "doc",
            attrs: {
                import_id: this.importId
            },
            content: []
        }

        // Add title (required first element)
        document.content.push({
            type: "title",
            content: this.convertInlines(
                this.metaInlines("title") || [{t: "Str", c: "Untitled"}]
            )
        })
        // Add subtitle if present
        const subtitleInlines = this.metaInlines("subtitle")
        if (subtitleInlines.length) {
            const templatePart = templateParts.find(
                part => part.attrs?.metadata === "subtitle"
            )
            document.content.push({
                type: "heading_part",
                attrs: {
                    title: (templatePart?.attrs?.title as string) || "Subtitle",
                    id: (templatePart?.attrs?.id as string) || "subtitle",
                    metadata: "subtitle"
                },
                content: [
                    {
                        type: "heading1",
                        attrs: {
                            id: "H" + Math.random().toString(36).substr(2, 7)
                        },
                        content: this.convertInlines(subtitleInlines)
                    }
                ]
            })
        }

        // Add authors if present
        const authorMeta = this.metaList("author")
        if (authorMeta.length) {
            const templatePart = templateParts.find(
                part => part.attrs?.metadata === "authors"
            )
            document.content.push({
                type: "contributors_part",
                attrs: {
                    title: (templatePart?.attrs?.title as string) || "Authors",
                    id: (templatePart?.attrs?.id as string) || "authors",
                    metadata: "authors"
                },
                content: authorMeta.map(author => ({
                    type: "contributor",
                    attrs: this.convertContributor(author)
                }))
            })
        }

        // Add abstract if present
        const abstractBlocks = this.metaBlocks("abstract")
        if (abstractBlocks.length) {
            const templatePart = templateParts.find(
                part => part.attrs?.metadata === "abstract"
            )
            document.content.push({
                type: "richtext_part",
                attrs: {
                    title:
                        (templatePart?.attrs?.title as string) ||
                        gettext("Abstract"),
                    id: (templatePart?.attrs?.id as string) || "abstract",
                    metadata: "abstract"
                },
                content: this.convertBlocks(abstractBlocks)
            })
        }

        const templatePart = templateParts.find(
            part => !part.attrs?.metadata && part.type === "richtext_part"
        )
        // Add main body content
        document.content.push({
            type: "richtext_part",
            attrs: {
                title: (templatePart?.attrs?.title as string) || "Body",
                id: (templatePart?.attrs?.id as string) || "body",
                marks: ["strong", "em", "link"]
            },
            content: this.convertBlocks(this.doc.blocks)
        })

        return document
    }

    convertContributor(author: PandocMetaValue): Record<string, string> {
        const attrs: Record<string, string> = {
            firstname: "",
            lastname: "",
            email: "",
            institution: ""
        }

        // Extract name components
        if (author.t === "MetaInlines" && author.c) {
            const textParts = author.c.filter(isStr).map(part => part.c)

            if (textParts.length > 1) {
                const lastName = textParts.pop()
                if (lastName !== undefined) {
                    attrs.lastname = lastName
                }
                attrs.firstname = textParts.join(" ")
            } else if (textParts.length === 1) {
                attrs.lastname = textParts[0]
            }

            // Extract email from notes if present
            const note = author.c.find(isNote)
            if (note && note.c.length) {
                const firstBlock = note.c[0]
                if (firstBlock.t === "Para") {
                    attrs.email = this.convertInlines(firstBlock.c)
                        .map(node => node.text)
                        .join("")
                }
            }
        }

        return attrs
    }

    convertBlocks(blocks: PandocBlock[] | undefined): FidusNode[] {
        if (!blocks) {
            return []
        }
        return blocks
            .map(block => this.convertBlock(block))
            .flat()
            .filter((block): block is FidusNode => Boolean(block))
    }

    convertBlock(block: PandocBlock): FidusNode[] {
        switch (block.t) {
            case "CodeBlock": {
                const [attrs, code] = block.c
                // attrs structure: [id, classes, keyValuePairs]
                // Example: ["ref-label", ["python3"], [["caption", "The Caption"], ["linenos", ""]]]
                const id = attrs?.[0] || ""
                const language = attrs?.[1]?.[0] || "" // First class is language
                const keyValuePairs = attrs?.[2] || []

                // Extract caption and category from key-value pairs
                let title = ""
                let category = ""

                const captionPair = keyValuePairs.find(pair => pair[0] === "caption")
                if (captionPair) {
                    title = captionPair[1]
                }

                const categoryPair = keyValuePairs.find(pair => pair[0] === "category")
                if (categoryPair) {
                    category = categoryPair[1]
                } else if (title) {
                    // If there's a caption but no explicit category, default to 'listing'
                    // This makes the code block referenceable and properly numbered
                    category = "listing"
                }

                return [
                    {
                        type: "code_block",
                        attrs: {
                            track: [],
                            language: language,
                            category: category,
                            title: title,
                            id: id
                        },
                        content: [{type: "text", text: code}]
                    }
                ]
            }
            case "Div":
                // Handle special figure containers
                if (block.c[0][1].includes("figure")) {
                    const figureBlock = (block.c[1] || []).find(
                        (b): b is PandocBlock & {t: "Figure"; c: PandocFigureContent} =>
                            b.t === "Figure"
                    )
                    if (figureBlock) {
                        return [this.convertFigure(figureBlock)]
                    }
                }
                // Ignore otherwise. Could be bibliography
                // or other non-content block
                return []
            case "Para":
            case "Plain": {
                // Process each inline, splitting into paragraphs and figures
                const blocks: FidusNode[] = []
                let currentInlines: PandocInline[] = []
                for (const inline of block.c) {
                    if (inline.t === "Image") {
                        // Convert accumulated inlines to a paragraph
                        if (currentInlines.length > 0) {
                            blocks.push({
                                type: "paragraph",
                                content: this.convertInlines(currentInlines)
                            })
                            currentInlines = []
                        }
                        // Convert image to figure and add as block
                        const figure = this.convertInline(inline)
                        if (figure) {
                            if (Array.isArray(figure)) {
                                blocks.push(...figure)
                            } else {
                                blocks.push(figure)
                            }
                        }
                    } else {
                        currentInlines.push(inline)
                    }
                }
                // Add remaining inlines as a paragraph
                if (currentInlines.length > 0) {
                    blocks.push({
                        type: "paragraph",
                        content: this.convertInlines(currentInlines)
                    })
                }
                return blocks
            }
            case "Header": {
                // Fidus headings are heading1..heading6; Pandoc can emit deeper
                // levels (e.g. RTF style mapping emits level 8 author lists).
                const rawLevel = Number(block.c[0])
                const level = Number.isFinite(rawLevel)
                    ? Math.min(6, Math.max(1, Math.round(rawLevel)))
                    : 1
                return [
                    {
                        type: `heading${level}`,
                        attrs: {
                            id: block.c[1][0] || `h${Math.random().toString(36).slice(2)}`
                        },
                        content: this.convertInlines(block.c[2])
                    }
                ]
            }
            case "BlockQuote":
                return [
                    {
                        type: "blockquote",
                        content: this.convertBlocks(block.c)
                    }
                ]
            case "BulletList":
                return [
                    {
                        type: "bullet_list",
                        content: block.c.map(item => ({
                            type: "list_item",
                            content: this.convertBlocks(item)
                        }))
                    }
                ]
            case "DefinitionList": {
                return block.c.flatMap(item => [
                    {
                        type: "paragraph",
                        content: applyMarkToNodes(
                            this.convertInlines(item[0]),
                            "strong"
                        )
                    },
                    {
                        type: "bullet_list",
                        content: item[1].map(def => ({
                            type: "list_item",
                            content: this.convertBlocks(def)
                        }))
                    }
                ])
            }
            case "OrderedList":
                return [
                    {
                        type: "ordered_list",
                        attrs: {
                            order: block.c[0][0]
                        },
                        content: block.c[1].map(item => ({
                            type: "list_item",
                            content: this.convertBlocks(item)
                        }))
                    }
                ]
            case "Table":
                return [this.convertTable(block)]
            case "Figure":
                return [this.convertFigure(block)]
            default:
                console.warn(`Unhandled block type: ${block.t}`)
                return []
        }
    }

    convertInlines(inlines: PandocInline[] | undefined): FidusNode[] {
        if (!inlines) {
            return []
        }
        // Convert each inline element, flatten, and merge adjacent text nodes with same marks
        const convertedNodes = inlines
            .map(inline => this.convertInline(inline))
            .filter((node): node is FidusNode | FidusNode[] => Boolean(node))
            .flat()

        // Remove hard breaks at start and end
        const filteredNodes = convertedNodes.filter((node, index, array) => {
            if (node.type === "hard_break") {
                // Remove if first or last node
                if (index === 0 || index === array.length - 1) {
                    return false
                }
            }
            return true
        })

        return mergeTextNodes(filteredNodes)
    }

    convertInline(inline: PandocInline): FidusNode | FidusNode[] | null {
        if (!inline) {
            return null
        }

        switch (inline.t) {
            case "Cite":
                return this.convertCitation(inline)
            case "Image": {
                const imagePath = inline.c[2][0]

                // Import all images, including narrow inline images and
                // icons. Discarding by display width (<1 inch) dropped real
                // equation previews, symbols and figures placed in columns.
                const imageId = Math.floor(Math.random() * 1000000)
                const imageTitle = imagePath.split("/").pop()

                // Store image reference
                this.images[imageId] = {
                    id: imageId,
                    title: imageTitle,
                    copyright: {
                        holder: false,
                        year: false,
                        freeToRead: true,
                        licenses: []
                    },
                    image: imagePath,
                    file_type: this.getImageFileType(imageTitle),
                    file: null,
                    checksum: 0
                }

                // Create a figure with optional caption
                const caption = inline.c[1] || []
                let category = "none"
                if (
                    caption.length &&
                    caption[0].t === "Str" &&
                    ["Figure", "Table", "Photo"].includes(caption[0].c)
                ) {
                    category = caption[0].c.toLowerCase()
                    caption.shift() // Category name, for example "Figure"
                    caption.shift() // Space
                    caption.shift() // Category number, for example "1:"
                    caption.shift() // Space
                }

                const percentageWidth = this.extractImageWidth(inline.c[0][2])
                return {
                    type: "figure",
                    attrs: {
                        aligned: "center",
                        width: percentageWidth,
                        category,
                        caption: Boolean(caption.length)
                    },
                    content: [
                        {
                            type: "image",
                            attrs: {
                                image: imageId
                            }
                        },
                        {
                            type: "figure_caption",
                            content: this.convertInlines(caption)
                        }
                    ]
                }
            }
            case "Str":
                return {
                    type: "text",
                    text: inline.c
                }
            case "Space":
                return {
                    type: "text",
                    text: " "
                }
            case "Strong": {
                const innerNodes = this.convertInlines(inline.c)
                return mergeTextNodes(applyMarkToNodes(innerNodes, "strong"))
            }
            case "Emph": {
                const innerNodes = this.convertInlines(inline.c)
                return mergeTextNodes(applyMarkToNodes(innerNodes, "em"))
            }
            case "Underline": {
                const innerNodes = this.convertInlines(inline.c)
                return mergeTextNodes(applyMarkToNodes(innerNodes, "underline"))
            }
            case "Strikeout": {
                const inner = this.convertInlines(inline.c)
                return applyAnnotation(inner, "strikeout")
            }
            case "SmallCaps": {
                const inner = this.convertInlines(inline.c)
                return applyAnnotation(inner, "smallcaps")
            }
            case "Superscript": {
                const innerNodes = this.convertInlines(inline.c)
                return mergeTextNodes(applyMarkToNodes(innerNodes, "sup"))
            }
            case "Subscript": {
                const innerNodes = this.convertInlines(inline.c)
                return mergeTextNodes(applyMarkToNodes(innerNodes, "sub"))
            }
            case "Code": {
                const text = inline.c[1]
                return {
                    type: "text",
                    text: text,
                    marks: [{type: "code"}]
                }
            }
            case "Link": {
                const innerNodes = this.convertInlines(inline.c[1])
                return mergeTextNodes(
                    applyMarkToNodes(innerNodes, "link", {href: inline.c[2][0]})
                )
            }
            case "Note": {
                const firstBlock = inline.c[0]
                if (
                    inline.c.length === 1 &&
                    firstBlock.t === "Para" &&
                    firstBlock.c.length === 2 &&
                    firstBlock.c[0].t === "Cite" &&
                    firstBlock.c[1].t === "Str" &&
                    firstBlock.c[1].c === "."
                ) {
                    // This is a citation note rendered as a footnote.
                    return this.convertInline(firstBlock.c[0])
                }

                return {
                    type: "footnote",
                    attrs: {
                        footnote: this.convertBlocks(inline.c)
                    }
                }
            }
            case "Math":
                return {
                    type: "equation",
                    attrs: {
                        equation: inline.c[1]
                    }
                }
            case "Quoted": {
                const type =
                    inline.c[0].t === "SingleQuote" ? "single" : "double"
                const quoteStart = type === "single" ? "‘" : "“" // U+2018, U+201C
                const quoteEnd = type === "single" ? "’" : "”" // U+2019, U+201D
                const innerNodes = this.convertInlines(inline.c[1])
                const quotedNodes = [
                    {type: "text", text: quoteStart},
                    ...innerNodes,
                    {type: "text", text: quoteEnd}
                ]
                return mergeTextNodes(quotedNodes)
            }
            case "RawInline": {
                const [format, text] = inline.c
                return [
                    {
                        type: "text",
                        text: `[RAW CONTENT: ${text}]`,
                        marks: [
                            {
                                type: "annotation_tag",
                                attrs: {
                                    type: "raw",
                                    key: format,
                                    value: ""
                                }
                            }
                        ]
                    }
                ]
            }
            case "SoftBreak":
                return {type: "text", text: " "}
            case "LineBreak":
                return {type: "hard_break"}
            case "Span": {
                // Check if this is a Zotero CSL citation
                const attrs = inline.c[0][0]
                if (attrs && attrs.startsWith("ZOTERO_ITEM CSL_CITATION")) {
                    try {
                        // Extract just the JSON portion
                        const jsonStr = attrs.replace(
                            "ZOTERO_ITEM CSL_CITATION ",
                            ""
                        )
                        const lastBrace = jsonStr.lastIndexOf("}") + 1
                        const cslData = JSON.parse(
                            jsonStr.substring(0, lastBrace)
                        ) as {
                            citationItems: Array<{
                                itemData: Record<string, unknown> & {id?: string}
                                prefix?: string
                                locator?: string
                            }>
                        }

                        // Create citation references
                        const citations = cslData.citationItems.map(item => {
                            const id = String(item.itemData.id)

                            // find in bibliography
                            let [bibKey] =
                                Object.entries(this.bibliography).find(
                                    ([, entry]) => entry.entry_key === id
                                ) || []
                            if (!bibKey) {
                                // Not yet present in bibliography. We'll parse the CSL data and add it.
                                const parseData = parseCSL({
                                    [id]: item.itemData
                                } as Parameters<typeof parseCSL>[0])
                                const bibEntry = parseData["1"]
                                bibKey = `${Object.keys(this.bibliography).length + 1}`
                                this.bibliography[bibKey] =
                                    bibEntry as unknown as BibDBEntry
                            }
                            return {
                                id: bibKey,
                                prefix: item.prefix || "",
                                locator: item.locator || ""
                            }
                        })

                        return {
                            type: "citation",
                            attrs: {
                                format: "cite",
                                references: citations
                            }
                        }
                    } catch (error) {
                        console.warn("Failed to parse CSL citation:", error)
                    }
                }
                // If not a citation or parsing failed, fall through to regular text
                return this.convertInlines(inline.c[1])
            }
            default: {
                const t = (inline as {t?: string}).t
                console.warn(`Unhandled inline type: ${t}`)
                return null
            }
        }
    }

    extractImageWidth(attrs: PandocAttr[2]): number {
        const widthAttr = attrs.find(attr => attr[0] === "width")
        if (widthAttr) {
            // Convert inch measurement to percentage (assuming max width is 8.5 inches)
            const widthInInches = parseFloat(widthAttr[1])
            return Math.min(Math.round((widthInInches / 8.5) * 100), 100)
        }
        return 100 // default width
    }

    convertTable(table: PandocBlock & {t: "Table"; c: PandocTableContent}): FidusNode {
        const attrs: Record<string, unknown> = {
            width: 100,
            aligned: "center",
            layout: "fixed"
        }

        //c[0]: Attr
        //c[0][0]: identifier
        //c[0][1]: classes
        //c[0][2]: key-value pairs
        //c[1]: Caption
        //c[1][0]: Caption
        //c[1][1]: (Maybe ShortCaption)
        //c[2]: [ColSpec] // per table column
        //c[3]: TableHead
        //c[3][0]: Attrs
        //c[3][1]: Row
        //c[4]: [TableBody]
        //c[4][X][0]: Attr
        //c[4][X][1]: RowHeadColumns
        //c[4][X][2]: [Row]
        //c[4][X][3]: [Row]
        //c[5]: TableFoot
        //c[5][0]: Attrs
        //c[5][1]: Row

        //Row
        //c[0]: Attrs
        //c[1]: [Cell]

        //Cell
        //c[0]: Attr
        //c[1]: Alignment
        //c[2]: RowSpan
        //c[3]: ColSpan
        //c[4]: [Block]

        // Extract table attributes
        const tableAttrs = table.c[0][2]
        tableAttrs.forEach(attr => {
            if (attr[0] === "width") {
                attrs.width = parseInt(attr[1])
            } else if (attr[0] === "aligned") {
                attrs.aligned = attr[1]
            } else if (attr[0] === "layout") {
                attrs.layout = attr[1]
            }
        })

        const rows = table.c[3][1]
            .concat(
                table.c[4]
                    .map(tableBody => tableBody[2].concat(tableBody[3]))
                    .flat()
            )
            .concat(table.c[5][1])

        const caption = table.c[1][0] || []
        return {
            type: "table",
            attrs,
            content: [
                {
                    type: "table_caption",
                    content: this.convertInlines(caption)
                },
                {
                    type: "table_body",
                    content: rows.map(row => ({
                        type: "table_row",
                        content: row[1].map(cell => {
                            const cellContent = this.convertBlocks(cell[4])
                            if (cellContent.length === 0) {
                                cellContent.push({type: "paragraph"})
                            }
                            return {
                                type: "table_cell",
                                attrs: {
                                    colspan: cell[3],
                                    rowspan: cell[2]
                                },
                                content: cellContent
                            }
                        })
                    }))
                }
            ]
        }
    }

    getImageFileType(filename: string | undefined): string {
        const ext = (filename ? filename.split(".").pop() : "") || ""
        switch (ext) {
            case "avif":
            case "avifs":
                return "image/avif"
            case "png":
                return "image/png"
            case "jpg":
            case "jpeg":
                return "image/jpeg"
            case "gif":
                return "image/gif"
            case "svg":
                return "image/svg+xml"
            case "webp":
                return "image/webp"
            default:
                return "image/png" // Default fallback
        }
    }

    convertFigure(figure: PandocBlock & {t: "Figure"; c: PandocFigureContent}): FidusNode {
        const caption = figure.c[1][1] || []
        const attrs: Record<string, unknown> = {
            aligned: "center",
            width: 100,
            figureCategory: "none",
            caption: Boolean(caption.length)
        }

        // Extract figure attributes
        const figureAttrs = figure.c[0][2]
        figureAttrs.forEach(attr => {
            if (attr[0] === "width") {
                attrs.width = parseInt(attr[1])
            } else if (attr[0] === "aligned") {
                attrs.aligned = attr[1]
            } else if (attr[0] === "category") {
                attrs.figureCategory = attr[1]
            }
        })

        let imagePath = ""
        const firstContentBlock = figure.c[2][0]
        if (firstContentBlock.t === "Para" && firstContentBlock.c[0]?.t === "Image") {
            imagePath = firstContentBlock.c[0].c[2][0]
        }
        const imageId = Math.floor(Math.random() * 1000000)
        const imageTitle = imagePath.split("/").pop()

        // Store image reference
        this.images[imageId] = {
            id: imageId,
            title: imageTitle,
            copyright: {
                holder: false,
                year: false,
                freeToRead: true,
                licenses: []
            },
            image: imagePath,
            file_type: this.getImageFileType(imageTitle),
            file: null,
            checksum: 0
        }

        return {
            type: "figure",
            attrs,
            content: [
                {
                    type: "image",
                    attrs: {
                        image: imageId
                    }
                },
                {
                    type: "figure_caption",
                    content: this.convertBlocks(caption)
                        .map(block => block.content || [])
                        .flat()
                }
            ]
        }
    }

    convertCitation(cite: PandocInline & {t: "Cite"; c: [PandocCitation[], PandocInline[]]}): FidusNode | null {
        const references = cite.c[0]
            .map(ref => {
                // Handle empty bibliography case
                if (
                    !this.bibliography ||
                    Object.keys(this.bibliography).length === 0
                ) {
                    return
                }

                const foundEntry = Object.entries(this.bibliography).find(
                    ([, definition]) => definition.entry_key === ref.citationId
                )

                if (!foundEntry) {
                    return
                }

                const [bibId] = foundEntry
                if (!bibId) {
                    return
                }
                return {
                    id: bibId,
                    prefix: inlineText(ref.citationPrefix),
                    locator: inlineText(ref.citationSuffix)
                }
            })
            .filter((ref): ref is {id: string; prefix: string; locator: string} => Boolean(ref))

        if (!references.length) {
            return null
        }
        return {
            type: "citation",
            attrs: {
                format:
                    cite.c[0][0].citationMode.t === "AuthorInText"
                        ? "textcite"
                        : "cite",
                references
            }
        }
    }
}
