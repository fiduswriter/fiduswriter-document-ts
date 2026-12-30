import {escapeText} from "fwtoolkit"
import {BIBLIOGRAPHY_HEADERS} from "../../schema/i18n.js"
import {textContent} from "../tools/doc_content.js"
import {xmlDOM} from "../tools/xml.js"
import type {XMLElement} from "../tools/xml.js"
import type {XmlZip} from "../tools/xml_zip.js"
import type {Contributor, DocSettings, FidusNode} from "../../types.js"
import type {DOCXExporterCitations} from "./citations.js"
import type {DOCXExporterRichtext, RunOptions} from "./richtext.js"

interface TagData {
    title?: string
    content?: string | unknown[]
    block?: XMLElement
    dimensions?: {width: number; height: number}
}

interface ConditionContext {
    tagName?: string
    count?: number
    content?: unknown[]
    index?: number
    first?: boolean
    last?: boolean
    item?: unknown
    odd?: boolean
    even?: boolean
    [key: string]: unknown
}

interface CopyrightSettings {
    holder?: string
    year?: number
    licenses: Array<{url: string; title: string; start?: number}>
}

export class DOCXExporterRender {
    xml: XmlZip

    filePath: string | false // "word/document.xml" or "word/document2.xml" in some cases
    ctXML: XMLElement | false
    text: XMLElement | false

    constructor(xml: XmlZip) {
        this.xml = xml

        this.filePath = false // "word/document.xml" or "word/document2.xml" in some cases
        this.ctXML = false
        this.text = false
    }

    init(): Promise<void> {
        return this.xml
            .getXml("[Content_Types].xml")
            .then(ctXML => {
                this.ctXML = ctXML
                const documentOverride = this.ctXML.query("Override", {
                    ContentType:
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
                })
                this.filePath = String(
                    documentOverride!.getAttribute("PartName")
                ).slice(1)
                return this.xml.getXml(this.filePath)
            })
            .then(xml => {
                this.text = xml
                // Ensure we support the three latest docx feature sets:
                // wp14 (drawing 2010), w14 (word 2010), w15 (word 2012)
                const documentEl = this.text.query("w:document")
                if (!documentEl!.getAttribute("xmlns:wp")) {
                    documentEl!.setAttribute(
                        "xmlns:wp",
                        "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
                    )
                }
                if (!documentEl!.getAttribute("xmlns:wp14")) {
                    documentEl!.setAttribute(
                        "xmlns:wp14",
                        "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing"
                    )
                }
                if (!documentEl!.getAttribute("xmlns:w14")) {
                    documentEl!.setAttribute(
                        "xmlns:w14",
                        "http://schemas.microsoft.com/office/word/2010/wordml"
                    )
                }
                if (!documentEl!.getAttribute("xmlns:w15")) {
                    documentEl!.setAttribute(
                        "xmlns:w15",
                        "http://schemas.microsoft.com/office/word/2012/wordml"
                    )
                }
                const ignorable = [
                    ...new Set(
                        ["w14", "wp14", "w15"].concat(
                            String(documentEl!.getAttribute("mc:Ignorable") || "")
                                .split(" ")
                                .filter(item => item.length)
                        )
                    )
                ]
                documentEl!.setAttribute("mc:Ignorable", ignorable.join(" "))
                return Promise.resolve()
            })
    }

    parseStructuredTags(block: XMLElement, tag: TagData): void {
        let blockText = block.textContent
        const tagName = tag.title

        // Check for BEGIN...END loops (with optional limit)
        const beginStartRegex = new RegExp(
            `\\{BEGIN_${tagName}(?::limit=(\\d+))?\\}`
        )
        const beginStartMatch = blockText.match(beginStartRegex)

        if (
            beginStartMatch &&
            tag.content &&
            Array.isArray(tag.content) &&
            tag.content.length > 0
        ) {
            const limit = beginStartMatch[1]
                ? parseInt(beginStartMatch[1])
                : null
            const beginStart = beginStartMatch.index as number
            const beginEnd = beginStart + beginStartMatch[0].length

            // Find matching {END_tag}
            const endTag = `{END_${tagName}}`
            const endPos = blockText.indexOf(endTag, beginEnd)
            if (endPos === -1) {
                console.warn(`Missing ${endTag} for ${tagName}`)
                return
            }

            const templateXml = blockText.slice(beginEnd, endPos)
            const replacementXml = this.processLoop(
                templateXml,
                tag.content,
                tagName as string,
                limit
            )

            const beforeText = blockText.slice(0, beginStart)
            const afterText = blockText.slice(endPos + endTag.length)
            const fullReplacement = beforeText + replacementXml + afterText

            block.innerXML = fullReplacement
            return
        }

        // Check for IF...ELIF...ELSE...ENDIF conditionals
        blockText = this.processConditionals(blockText, {
            tagName: tagName as string,
            count: tag.content && Array.isArray(tag.content) ? tag.content.length : 0,
            content: (tag.content && Array.isArray(tag.content) ? tag.content : []) as unknown[]
        })

        if (blockText !== block.textContent) {
            block.innerXML = blockText
        }
    }

    processLoop(templateXml: string, items: unknown[], tagName: string, limit: number | null = null): string {
        const effectiveItems = limit !== null ? items.slice(0, limit) : items
        const results: string[] = []

        effectiveItems.forEach((item, index) => {
            const loopCtx: ConditionContext = {
                count: items.length,
                index: index,
                first: index === 0,
                last: index === effectiveItems.length - 1,
                item: item,
                content: [item],
                odd: index % 2 === 1,
                even: index % 2 === 0
            }

            let itemXml = templateXml

            // Replace field placeholders
            if (typeof item === "string") {
                itemXml = itemXml.replace(/%tag/g, escapeText(item))
            } else {
                const contributor = item as Contributor
                itemXml = itemXml
                    .replace(
                        /\{?%firstname\}?/g,
                        escapeText(contributor.firstname || "")
                    )
                    .replace(
                        /\{?%lastname\}?/g,
                        escapeText(contributor.lastname || "")
                    )
                    .replace(
                        /\{?%institution\}?/g,
                        escapeText(contributor.institution || "")
                    )
                    .replace(/\{?%email\}?/g, escapeText(contributor.email || ""))
                    .replace(/\{?%id_type\}?/g, escapeText(contributor.id_type || ""))
                    .replace(
                        /\{?%id_value\}?/g,
                        escapeText(contributor.id_value || "")
                    )
            }

            // Handle conditionals inside the loop
            itemXml = this.processConditionals(itemXml, {tagName, ...loopCtx})

            // Handle special delimiters for DOCX
            itemXml = itemXml.replace(/\\n/g, "<w:br/>")
            itemXml = itemXml.replace(/\\p/g, "</w:p><w:p>")

            results.push(itemXml)
        })

        return results.join("")
    }

    processConditionals(text: string, ctx: ConditionContext): string {
        let result = text
        let changed = true
        while (changed) {
            changed = false
            const ifStart = result.indexOf("{IF(")
            if (ifStart === -1) {
                break
            }

            let depth = 1
            let pos = ifStart + 4 // skip {IF(
            // Find the closing ) of the IF expression
            while (pos < result.length && result[pos] !== ")") {
                pos++
            }
            if (pos >= result.length) {
                break
            }
            pos++ // skip )

            // Now scan for matching {ENDIF}
            while (pos < result.length && depth > 0) {
                if (result.substr(pos, 4) === "{IF(") {
                    depth++
                    pos += 4
                } else if (result.substr(pos, 7) === "{ENDIF}") {
                    depth--
                    if (depth > 0) {
                        pos += 7
                    }
                } else {
                    pos++
                }
            }

            if (depth === 0) {
                const exprEnd = result.indexOf(")", ifStart + 4)
                const ifExpr = result.slice(ifStart + 4, exprEnd)
                // Skip the closing } of {IF(...)} if present
                let innerStart = exprEnd + 1
                if (result[innerStart] === "}") {
                    innerStart++
                }
                const innerContent = result.slice(innerStart, pos)

                const conditions: Array<{expr: string | null; content: string}> = []
                conditions.push({expr: ifExpr, content: ""})

                const remaining = innerContent
                let lastIndex = 0

                const elifRegex = /\{ELIF\(([^)]+)\)\}/g
                let elifMatch: RegExpExecArray | null
                while ((elifMatch = elifRegex.exec(remaining)) !== null) {
                    conditions[conditions.length - 1].content = remaining.slice(
                        lastIndex,
                        elifMatch.index
                    )
                    conditions.push({expr: elifMatch[1], content: ""})
                    lastIndex = elifMatch.index + elifMatch[0].length
                }

                const elseMatch = remaining.slice(lastIndex).match(/\{ELSE\}/)
                if (elseMatch) {
                    conditions[conditions.length - 1].content = remaining.slice(
                        lastIndex,
                        lastIndex + elseMatch.index!
                    )
                    conditions.push({
                        expr: null,
                        content: remaining.slice(
                            lastIndex + elseMatch.index! + elseMatch[0].length
                        )
                    })
                } else {
                    conditions[conditions.length - 1].content =
                        remaining.slice(lastIndex)
                }

                let replacement = ""
                for (const cond of conditions) {
                    if (
                        cond.expr === null ||
                        this.evaluateExpression(cond.expr, ctx)
                    ) {
                        replacement = cond.content
                        break
                    }
                }

                result =
                    result.slice(0, ifStart) +
                    replacement +
                    result.slice(pos + 7)
                changed = true
            }
        }
        return result
    }

    evaluateExpression(expr: string, ctx: ConditionContext): boolean {
        try {
            // Allow explicit tag name references (e.g., authors.count -> ctx.count)
            if (ctx.tagName) {
                const safeTagName = ctx.tagName.replace(
                    /[.*+?^${}()|[\]\\]/g,
                    "\\$&"
                )
                expr = expr.replace(
                    new RegExp(`\\b${safeTagName}\\b`, "g"),
                    "ctx"
                )
            }

            // Replace ctx.property accesses with literal values
            const evalExpr = expr.replace(
                /ctx\.(\w+)(?:\.(\w+))?(?:\[(\d+)\])?/g,
                (_match, p1, p2, p3) => {
                    let val = ctx[p1]
                    if (p2 !== undefined && val !== undefined) {
                        val = (val as Record<string, unknown>)[p2]
                    }
                    if (p3 !== undefined && val !== undefined) {
                        val = (val as unknown[])[parseInt(p3)]
                    }
                    return JSON.stringify(val)
                }
            )

            // Remove string literals before character check
            const safeExpr = evalExpr.replace(
                /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g,
                '""'
            )

            // Check for unknown identifiers
            const bareIdRegex = /\b[a-zA-Z_]\w*\b/g
            const allowed = ["true", "false", "null", "undefined"]
            let m: RegExpExecArray | null
            while ((m = bareIdRegex.exec(safeExpr)) !== null) {
                if (!allowed.includes(m[0])) {
                    console.warn(
                        "Unknown identifier in expression:",
                        m[0],
                        "expression:",
                        expr
                    )
                    return false
                }
            }

            // Check for unsafe characters
            if (/[^ \t\n\r0-9a-zA-Z_\.\+\-*\/%==<>!&|()\[\]]/.test(safeExpr)) {
                console.warn("Unsafe characters in expression:", expr)
                return false
            }

            return new Function(`return (${evalExpr})`)()
        } catch (e) {
            console.warn("Error evaluating expression:", expr, e)
            return false
        }
    }

    processMultiBlockStructuredTags(blocks: XMLElement[], tags: TagData[]): void {
        const tagMap: Record<string, TagData> = {}
        tags.forEach(tag => {
            if (tag.title) {
                tagMap[tag.title] = tag
            }
        })

        // Process from end to start to avoid index shifting issues
        for (let i = blocks.length - 1; i >= 0; i--) {
            const block = blocks[i]
            const text = block.textContent

            // Check for multi-block BEGIN...END loops
            for (const tag of tags) {
                if (!tag.title || !tag.content || !Array.isArray(tag.content)) {
                    continue
                }
                const tagName = tag.title
                const beginRegex = new RegExp(
                    `\\{BEGIN_${tagName}(?::limit=(\\d+))?\\}`
                )
                const beginMatch = text.match(beginRegex)
                if (!beginMatch) {
                    continue
                }

                // Find matching END in a later block
                let endIndex = -1
                for (let j = i + 1; j < blocks.length; j++) {
                    if (blocks[j].textContent.includes(`{END_${tagName}}`)) {
                        endIndex = j
                        break
                    }
                }

                if (endIndex === -1 || endIndex === i) {
                    continue
                }

                // Found multi-block loop - process it
                const limit = beginMatch[1] ? parseInt(beginMatch[1]) : null
                this._replaceMultiBlockLoop(blocks, i, endIndex, tag, limit)
                // Adjust i since blocks array was modified
                i = Math.min(i, blocks.length - 1)
                break // Only process one loop per block per iteration
            }
        }

        // Process multi-block conditionals from end to start
        for (let i = blocks.length - 1; i >= 0; i--) {
            const block = blocks[i]
            const text = block.textContent
            const ifMatch = text.match(/\{IF\(([^)]+)\)\}/)
            if (!ifMatch) {
                continue
            }

            // Find matching ENDIF in a later block
            let endIndex = -1
            for (let j = i + 1; j < blocks.length; j++) {
                if (/\{ENDIF\}/.test(blocks[j].textContent)) {
                    endIndex = j
                    break
                }
            }

            if (endIndex === -1 || endIndex === i) {
                continue
            }

            this._replaceMultiBlockConditional(
                blocks,
                i,
                endIndex,
                ifMatch[1],
                tagMap
            )
            i = Math.min(i, blocks.length - 1)
        }
    }

    _replaceMultiBlockLoop(
        blocks: XMLElement[],
        beginIndex: number,
        endIndex: number,
        tag: TagData,
        limit: number | null
    ): void {
        const tagName = tag.title
        const beginBlock = blocks[beginIndex]

        // Concatenate all blocks from begin to end
        let combinedXml = ""
        for (let i = beginIndex; i <= endIndex; i++) {
            combinedXml += blocks[i].toString()
        }

        // Find the BEGIN and END tags in the combined XML
        const beginRegex = new RegExp(`\\{BEGIN_${tagName}(?::limit=\\d+)?\\}`)
        const beginMatch = combinedXml.match(beginRegex)
        const endTag = `{END_${tagName}}`
        const endPos = combinedXml.indexOf(endTag)

        if (!beginMatch || endPos === -1) {
            return
        }

        const beforeXml = combinedXml.slice(0, beginMatch.index)
        const templateXml = combinedXml.slice(
            (beginMatch.index as number) + beginMatch[0].length,
            endPos
        )
        const afterXml = combinedXml.slice(endPos + endTag.length)

        // Decode &gt; so expressions like >= work in nested conditionals
        const decodedTemplateXml = templateXml.replace(/&gt;/g, ">")
        const replacementXml = this.processLoop(
            decodedTemplateXml,
            tag.content as unknown[],
            tagName as string,
            limit
        )
        const fullReplacement = beforeXml + replacementXml + afterXml

        // Parse replacement
        const parent = beginBlock.parentElement
        const dom = xmlDOM(`<root>${fullReplacement}</root>`)
        const root = dom.query("root")
        const newBlocks = root!.children.filter(
            child =>
                (child as XMLElement).tagName === "w:p" ||
                (child as XMLElement).tagName === "w:sectPr"
        ) as XMLElement[]

        // Insert new blocks before begin block
        for (let i = newBlocks.length - 1; i >= 0; i--) {
            parent!.insertBefore(newBlocks[i], beginBlock)
        }

        // Remove old blocks
        for (let i = endIndex; i >= beginIndex; i--) {
            parent!.removeChild(blocks[i])
        }

        // Update blocks array
        blocks.splice(beginIndex, endIndex - beginIndex + 1, ...newBlocks)
    }

    _replaceMultiBlockConditional(
        blocks: XMLElement[],
        ifIndex: number,
        endIndex: number,
        expr: string,
        tagMap: Record<string, TagData>
    ): void {
        const ifBlock = blocks[ifIndex]

        // Concatenate all blocks from if to endif
        let combinedXml = ""
        for (let i = ifIndex; i <= endIndex; i++) {
            combinedXml += blocks[i].toString()
        }

        // Determine which tag the expression references
        let ctx: ConditionContext = {count: 0, content: []}
        for (const tagName in tagMap) {
            const safeTagName = tagName.replace(
                /[.*+?^${}()|[\]\\]/g,
                "\\$&"
            )
            if (new RegExp(`\\b${safeTagName}\\b`).test(expr)) {
                const tag = tagMap[tagName]
                ctx = {
                    tagName: tag.title,
                    count: tag.content && Array.isArray(tag.content) ? tag.content.length : 0,
                    content: (tag.content && Array.isArray(tag.content) ? tag.content : []) as unknown[]
                }
                break
            }
        }

        // Decode &gt; so expressions like >= work in conditionals
        const decodedXml = combinedXml.replace(/&gt;/g, ">")
        // Process conditionals on the combined XML
        const processedXml = this.processConditionals(decodedXml, ctx)

        if (processedXml === combinedXml) {
            return
        }

        // Parse and replace
        const parent = ifBlock.parentElement
        const dom = xmlDOM(`<root>${processedXml}</root>`)
        const root = dom.query("root")
        const newBlocks = root!.children.filter(
            child =>
                (child as XMLElement).tagName === "w:p" ||
                (child as XMLElement).tagName === "w:sectPr"
        ) as XMLElement[]

        for (let i = newBlocks.length - 1; i >= 0; i--) {
            parent!.insertBefore(newBlocks[i], ifBlock)
        }

        for (let i = endIndex; i >= ifIndex; i--) {
            parent!.removeChild(blocks[i])
        }

        blocks.splice(ifIndex, endIndex - ifIndex + 1, ...newBlocks)
    }

    // Define the tags that are to be looked for in the document
    getTagData(docContent: FidusNode, pmBib: FidusNode | false, settings: DocSettings): TagData[] {
        const tags = (docContent.content || []).map(node => {
            const tag: TagData = {}
            switch (node.type) {
                case "title":
                    tag.title = "title"
                    tag.content = textContent(node)
                    break
                case "heading_part":
                    tag.title = node.attrs?.id as string | undefined
                    tag.content = textContent(node)
                    break
                case "table_part":
                case "richtext_part":
                    tag.title = `@${node.attrs?.id}`
                    tag.content = node.content
                    break
                case "contributors_part":
                    tag.title = node.attrs?.id as string | undefined
                    // Return array of structured objects for format with delimiter support
                    tag.content = node.content
                        ? node.content.map(node => {
                              const c = node.attrs as Contributor
                              return {
                                  firstname: c.firstname || "",
                                  lastname: c.lastname || "",
                                  institution: c.institution || "",
                                  email: c.email || "",
                                  id_type: c.id_type || "",
                                  id_value: c.id_value || ""
                              }
                          })
                        : []
                    break
                case "tags_part":
                    tag.title = node.attrs?.id as string | undefined
                    // Return array of tag strings for format with delimiter support
                    tag.content = node.content
                        ? node.content.map(node => String(node.attrs?.tag))
                        : []
                    break
            }
            return tag
        })

        let bibliographyContent: FidusNode[]
        if (pmBib && pmBib.content && pmBib.content.length > 0) {
            // Add bibliography heading and mark first/last items
            const firstPmBib = pmBib.content[0]
            const lastPmBib = pmBib.content[pmBib.content.length - 1]
            firstPmBib.attrs = firstPmBib.attrs || {}
            firstPmBib.attrs.first = true
            lastPmBib.attrs = lastPmBib.attrs || {}
            lastPmBib.attrs.last = true
            const lang = settings.language as string
            const bibliographyHeader =
                ((settings.bibliography_header as unknown as Record<string, string> | undefined)?.[lang]) ||
                (BIBLIOGRAPHY_HEADERS as Record<string, string>)[lang] ||
                ""
            bibliographyContent = [
                {
                    type: "bibliography_heading",
                    content: [{type: "text", text: bibliographyHeader}]
                },
                pmBib
            ]
        } else {
            // No bibliography content, add a placeholder paragraph
            bibliographyContent = [
                {type: "paragraph", content: [{type: "text", text: " "}]}
            ]
        }

        // Add bibliography content
        tags.push({
            title: "@bibliography", // The '@' triggers handling as block
            content: bibliographyContent
        })

        const copyright = settings.copyright as CopyrightSettings | undefined

        tags.push({
            title: "@copyright", // The '@' triggers handling as block
            content:
                copyright && copyright.holder
                    ? [
                          {
                              type: "paragraph",
                              content: [
                                  {
                                      type: "text",
                                      text: `© ${copyright.year ? copyright.year : new Date().getFullYear()} ${copyright.holder}`
                                  }
                              ]
                          }
                      ]
                    : [
                          {
                              type: "paragraph",
                              content: [{type: "text", text: " "}]
                          }
                      ]
        })
        tags.push({
            title: "@licenses", // The '@' triggers handling as block
            content:
                copyright && copyright.licenses.length
                    ? copyright.licenses.map(license => ({
                          type: "paragraph",
                          content: [
                              {
                                  type: "text",
                                  marks: [
                                      {
                                          type: "link",
                                          attrs: {
                                              href: license.url,
                                              title: license.title
                                          }
                                      }
                                  ],
                                  text: license.title
                              },
                              {
                                  type: "text",
                                  text: license.start
                                      ? ` (${license.start})`
                                      : ""
                              }
                          ]
                      }))
                    : [
                          {
                              type: "paragraph",
                              content: [{type: "text", text: " "}]
                          }
                      ]
        })

        return tags
    }

    // go through document.xml looking for tags and replace them with the given
    // replacements.
    render(
        docContent: FidusNode,
        pmBib: FidusNode | false,
        settings: DocSettings,
        richtext: DOCXExporterRichtext,
        citations: DOCXExporterCitations
    ): void {
        const tags = this.getTagData(docContent, pmBib, settings)

        // Including global page definition at end
        const textEl = this.text as XMLElement
        const blocks = textEl.queryAll(["w:p", "w:sectPr"])

        // Process multi-block structured tags first (BEGIN...END across paragraphs)
        this.processMultiBlockStructuredTags(blocks, tags)

        // Pair each placeholder block with the next unused tag of that title.
        // Documents can contain several parts with the same id (legacy
        // imports), yielding duplicate tag titles; without separate tags
        // both would point at the same block and the other block would never
        // be replaced.
        const tagTitles: string[] = []
        const tagQueues = new Map<string, TagData[]>()
        tags.forEach(tag => {
            if (!tag.title) {
                return
            }
            if (!tagQueues.has(tag.title)) {
                tagQueues.set(tag.title, [])
                tagTitles.push(tag.title)
            }
            tagQueues.get(tag.title)!.push(tag)
        })

        const currentTags: TagData[] = []
        blocks.forEach(block => {
            // Assuming there is nothing outside of <w:t>...</w:t>
            const text = block.textContent
            const newTags: TagData[] = []
            for (const tagTitle of tagTitles) {
                const tagString = tagTitle
                const hasInlineTag =
                    text.includes(`{${tagString}}`) ||
                    text.includes(`{${tagString}:format=`)
                const hasBeginTag = text.includes(`{BEGIN_${tagString}}`)
                const hasIfTag =
                    text.includes(`{IF(${tagString}.`) ||
                    text.includes(`{IF(ctx.`)
                if (!(hasInlineTag || hasBeginTag || hasIfTag)) {
                    continue
                }
                const tag = tagQueues.get(tagTitle)!.shift()
                if (!tag) {
                    continue
                }
                newTags.push(tag)
                currentTags.push(tag)
                tag.block = block
            }

            // Parse structured tags (BEGIN...END and IF...ENDIF)
            newTags.forEach(tag => {
                if (tag.block) {
                    this.parseStructuredTags(tag.block, tag)
                }
            })

            const pageSize = block.query("w:pgSz")
            const pageMargins = block.query("w:pgMar")
            const cols = block.query("w:cols")
            if (pageSize && pageMargins) {
                // Not sure if these all need to come together
                let width =
                    Number.parseInt(String(pageSize.getAttribute("w:w"))) -
                    Number.parseInt(String(pageMargins.getAttribute("w:right"))) -
                    Number.parseInt(String(pageMargins.getAttribute("w:left")))
                const height =
                    Number.parseInt(String(pageSize.getAttribute("w:h"))) -
                    Number.parseInt(String(pageMargins.getAttribute("w:bottom"))) -
                    Number.parseInt(String(pageMargins.getAttribute("w:top"))) -
                    Number.parseInt(String(pageMargins.getAttribute("w:header"))) -
                    Number.parseInt(String(pageMargins.getAttribute("w:footer")))

                const colCount = cols
                    ? Number.parseInt(String(cols.getAttribute("w:num")))
                    : 1
                if (cols && colCount > 1) {
                    const colSpace = Number.parseInt(
                        String(cols.getAttribute("w:space"))
                    )
                    width = width - colSpace * (colCount - 1)
                    width = width / colCount
                }
                while (currentTags.length) {
                    const tag = currentTags.pop()!
                    tag.dimensions = {
                        width: width * 635, // convert to EMU
                        height: height * 635 // convert to EMU
                    }
                }
            }
        })
        tags.forEach(tag => {
            if (!tag.title) {
                return
            } else if (tag.title[0] === "@") {
                this.blockRender(tag, citations, richtext)
            } else {
                this.inlineRender(tag)
            }
        })
    }

    // Render Tags that only exchange inline content
    inlineRender(tag: TagData): void {
        if (!tag.block) {
            return
        }
        const blockText = tag.block.textContent
        const tagString = `{${tag.title}}`

        if (!blockText.includes(`{${tag.title}`)) {
            // No inline tag present - structured tags only
            return
        }

        // Check for format string with delimiter: {tag:format=%firstname|; }
        const formatRegex = new RegExp(
            `\\{${tag.title}:format=([^|]+)\\|?([^}]*)?\\}`
        )
        const formatMatch = blockText.match(formatRegex)

        let fullText = ""
        const content = tag.content

        if (formatMatch && content && Array.isArray(content)) {
            // Find format string and delimiter
            const [, format, delimiter = "; "] = formatMatch

            // Process each item with the format string
            const formattedItems = content
                .map(item => {
                    if (typeof item === "string") {
                        // For tags (simple strings)
                        return format.replace(/%tag/g, item)
                    } else {
                        // For contributors (objects)
                        const contributor = item as Contributor
                        return format
                            .replace(/%firstname/g, contributor.firstname || "")
                            .replace(/%lastname/g, contributor.lastname || "")
                            .replace(/%institution/g, contributor.institution || "")
                            .replace(/%email/g, contributor.email || "")
                            .replace(/%id_type/g, contributor.id_type || "")
                            .replace(/%id_value/g, contributor.id_value || "")
                    }
                })
                .filter(s => s.trim() !== "")

            // Handle special delimiters
            let delimiterText: string = delimiter
            delimiterText = delimiterText.replace(/\\n/g, "\n")
            delimiterText = delimiterText.replace(/\\p/g, "\n\n")

            const replacement = formattedItems.join(delimiterText)
            fullText = blockText.replace(formatRegex, replacement)
        } else {
            // Fall back to simple string replacement (backward compatible)
            let contentStr = ""
            if (Array.isArray(content)) {
                if (content.length === 0) {
                    contentStr = ""
                } else if (typeof content[0] === "string") {
                    contentStr = content.join(", ")
                } else {
                    // Contributors - backward compatible formatting
                    contentStr = (content as Contributor[])
                        .map(item => {
                            const nameParts: string[] = []
                            let affiliation: string | false = false
                            if (item.firstname) {
                                nameParts.push(item.firstname)
                            }
                            if (item.lastname) {
                                nameParts.push(item.lastname)
                            }
                            if (item.institution) {
                                if (nameParts.length) {
                                    affiliation = item.institution
                                } else {
                                    nameParts.push(item.institution)
                                }
                            }
                            const parts = [nameParts.join(" ")]
                            if (affiliation) {
                                parts.push(affiliation)
                            }

                            if (item.email) {
                                parts.push(item.email)
                            }
                            if (item.id_type && item.id_value) {
                                parts.push(`${item.id_type}: ${item.id_value}`)
                            }
                            return parts.join(", ")
                        })
                        .join("; ")
                }
            } else if (typeof content === "string") {
                contentStr = content
            }
            const texts = blockText.split(tagString)
            fullText = texts[0] + contentStr + texts[1]
        }

        // Apply the replacement
        const rs = tag.block.queryAll("w:r").reverse()
        let lastR: XMLElement | undefined
        // Remove all <w:r> with text in them (<w:t>).
        // Exclude <w:r> used for other things, like page breaks.
        rs.forEach(r => {
            if (r.query("w:t")) {
                if (lastR) {
                    r.parentElement!.removeChild(r)
                } else {
                    lastR = r
                }
            }
        })
        if (!lastR) {
            // This should not be possible. Error.
            return
        }
        if (fullText.length) {
            if (fullText.includes("\n")) {
                // Split on newlines and create <w:t> elements separated by <w:br/>
                const parts = fullText.split("\n").map(part => escapeText(part))
                lastR.innerXML = parts
                    .map((part, index) => {
                        const br = index > 0 ? "<w:br/>" : ""
                        return `${br}<w:t xml:space="preserve">${part}</w:t>`
                    })
                    .join("")
            } else {
                let textAttr = ""
                if (
                    fullText[0] === " " ||
                    fullText[fullText.length - 1] === " "
                ) {
                    textAttr += 'xml:space="preserve"'
                }
                lastR.innerXML = `<w:t ${textAttr}>${escapeText(fullText)}</w:t>`
            }
        } else {
            lastR.parentElement!.removeChild(lastR)
        }
    }

    // Render tags that exchange paragraphs
    blockRender(tag: TagData, citations: DOCXExporterCitations, richtext: DOCXExporterRichtext): void {
        if (!tag.block) {
            return
        }
        const pStyle = tag.block.query("w:pStyle")
        const options: RunOptions = {
            dimensions: tag.dimensions,
            citationType: citations.citFm ? citations.citFm.citationType : "",
            section: pStyle ? String(pStyle.getAttribute("w:val")) : "Normal",
            tag: tag.title ? tag.title.slice(1) : ""
        }
        const content = tag.content as FidusNode[] | undefined
        const outXML = content
            ? content
                  .map((contentNode, i) =>
                      richtext.run(contentNode, options, content[i + 1])
                  )
                  .join("")
            : ""
        if (!outXML.length) {
            // If there is no content, we need to put in a space to prevent the
            // tag from being removed.
            tag.block.innerXML =
                '<w:r><w:t xml:space="preserve"> </w:t></w:r>'
            return
        }
        const parentElement = tag.block.parentElement
        const dom = xmlDOM(outXML)
        const domPars =
            (dom.node["#document"] as XMLElement[] | undefined)?.slice() || [dom]
        domPars.forEach(node => parentElement!.insertBefore(node, tag.block as XMLElement))
        // sectPr contains information about columns, etc. We need to move this
        // to the last paragraph we will be adding.
        const sectPr = tag.block.query("w:sectPr")
        if (sectPr) {
            const pPr = tag.block.previousSibling!.query("w:pPr")
            pPr!.appendChild(sectPr as unknown as never)
        }
        parentElement!.removeChild(tag.block)
    }
}
