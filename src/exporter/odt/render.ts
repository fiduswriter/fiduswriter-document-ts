import {escapeText} from "fwtoolkit"
import {BIBLIOGRAPHY_HEADERS} from "../../schema/i18n.js"
import type {Contributor, DocSettings, FidusNode} from "../../types.js"
import {textContent} from "../tools/doc_content.js"
import {xmlDOM} from "../tools/xml.js"
import type {XMLElement} from "../tools/xml.js"
import type {XmlZip} from "../tools/xml_zip.js"
import type {ODTExporterCitations} from "./citations.js"
import type {ODTExporterRichtext} from "./richtext.js"

interface Tag {
    title?: string
    content?: unknown[]
    block?: XMLElement
}

interface TagContext {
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

interface CopyrightLicense {
    title: string
    url: string
    start?: number
}

interface CopyrightSettings {
    holder?: string
    year?: number
    licenses: CopyrightLicense[]
}

/**
 * Create Zotero bibliography reference mark name for ODT.
 * @returns Reference mark name
 */
export function createOdtBibliographyMark(): string {
    return "ZOTERO_BIBL CSL_BIBLIOGRAPHY"
}

export class ODTExporterRender {
    xml: XmlZip

    filePath: string
    text: XMLElement | false

    constructor(xml: XmlZip) {
        this.xml = xml

        this.filePath = "content.xml"
        this.text = false
    }

    init(): Promise<void> {
        return this.xml.getXml(this.filePath).then(xml => {
            this.text = xml.query("office:text") || false
            return Promise.resolve()
        })
    }

    parseStructuredTags(block: XMLElement, tag: Tag): void {
        let blockText = block.textContent
        const tagName = tag.title || ""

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
                tag.content || [],
                tagName,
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
            tagName,
            count: tag.content ? tag.content.length : 0,
            content: tag.content || []
        })

        if (blockText !== block.textContent) {
            block.innerXML = blockText
        }
    }

    processLoop(templateXml: string, items: unknown[], tagName: string, limit: number | null = null): string {
        const effectiveItems = limit !== null ? items.slice(0, limit) : items
        const results: string[] = []

        effectiveItems.forEach((item, index) => {
            const loopCtx = {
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

            // Handle special delimiters for ODT
            itemXml = itemXml.replace(/\\n/g, "<text:line-break/>")
            itemXml = itemXml.replace(/\\p/g, "</text:p><text:p>")

            results.push(itemXml)
        })

        return results.join("")
    }

    processConditionals(text: string, ctx: TagContext): string {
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

    evaluateExpression(expr: string, ctx: TagContext): boolean {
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

            return Boolean(new Function(`return (${evalExpr})`)())
        } catch (e) {
            console.warn("Error evaluating expression:", expr, e)
            return false
        }
    }

    // Define the tags that are to be looked for in the document
    getTagData(docContent: FidusNode, pmBib: FidusNode | false, settings: DocSettings): Tag[] {
        const tags = docContent.content!.map((node: FidusNode) => {
            const tag: Tag = {}
            switch (node.type) {
                case "title":
                    tag.title = "title"
                    tag.content = [textContent(node)]
                    break
                case "heading_part":
                    tag.title = node.attrs!.id
                    tag.content = [textContent(node)]
                    break
                case "table_part":
                case "richtext_part":
                    tag.title = `@${node.attrs!.id}`
                    tag.content = node.content
                    break
                case "contributors_part":
                    tag.title = node.attrs!.id
                    // Return array of structured objects for format with delimiter support
                    tag.content = node.content
                        ? node.content.map((node: FidusNode) => {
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
                    tag.title = node.attrs!.id
                    // Return array of tag strings for format with delimiter support
                    tag.content = node.content
                        ? node.content.map((node: FidusNode) => (node.attrs!.tag as string))
                        : []
                    break
            }
            return tag
        })
        const lang = settings.language as string
        const bibliographyHeader =
            (settings.bibliography_header as Record<string, string> | undefined)?.[lang] ||
            (BIBLIOGRAPHY_HEADERS as Record<string, string>)[lang]
        tags.push({
            title: "@bibliography", // The '@' triggers handling as block
            content: pmBib
                ? [
                      {
                          type: "bibliography_heading",
                          content: [{type: "text", text: bibliographyHeader}]
                      },
                      pmBib
                  ]
                : [{type: "paragraph", content: [{type: "text", text: " "}]}]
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
                    ? copyright.licenses.map((license: CopyrightLicense) => ({
                          type: "paragraph",
                          content: [
                              {
                                  type: "text",
                                  marks: [
                                      {
                                          type: "link",
                                          attrs: {
                                              href: license.url,
                                              title: license.url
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

    processMultiBlockStructuredTags(blocks: XMLElement[], tags: Tag[]): void {
        const tagMap: Record<string, Tag> = {}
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
        const tagName = tag.title || ""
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
        tag: Tag,
        limit: number | null
    ): void {
        const tagName = tag.title || ""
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
            tag.content || [],
            tagName,
            limit
        )
        const fullReplacement = beforeXml + replacementXml + afterXml

        // Parse replacement
        const parent = beginBlock.parentElement
        const dom = xmlDOM(`<root>${fullReplacement}</root>`)
        const root = dom.query("root")
        const newBlocks = root!.children.filter(
            child =>
                (child as XMLElement).tagName === "text:p" ||
                (child as XMLElement).tagName === "text:h"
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
        tagMap: Record<string, Tag>
    ): void {
        const ifBlock = blocks[ifIndex]

        // Concatenate all blocks from if to endif
        let combinedXml = ""
        for (let i = ifIndex; i <= endIndex; i++) {
            combinedXml += blocks[i].toString()
        }

        // Determine which tag the expression references
        let ctx: TagContext = {count: 0, content: []}
        for (const tagName in tagMap) {
            const safeTagName = tagName.replace(
                /[.*+?^${}()|[\]\\]/g,
                "\\$&"
            )
            if (new RegExp(`\\b${safeTagName}\\b`).test(expr)) {
                const tag = tagMap[tagName]
                ctx = {
                    tagName: tag.title,
                    count: tag.content ? tag.content.length : 0,
                    content: tag.content || []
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
                (child as XMLElement).tagName === "text:p" ||
                (child as XMLElement).tagName === "text:h"
        ) as XMLElement[]

        for (let i = newBlocks.length - 1; i >= 0; i--) {
            parent!.insertBefore(newBlocks[i], ifBlock)
        }

        for (let i = endIndex; i >= ifIndex; i--) {
            parent!.removeChild(blocks[i])
        }

        blocks.splice(ifIndex, endIndex - ifIndex + 1, ...newBlocks)
    }

    // go through content.xml looking for tags and replace them with the given
    // replacements.
    render(docContent: FidusNode, pmBib: FidusNode | false, settings: DocSettings, richtext: ODTExporterRichtext, citations: ODTExporterCitations): void {
        const tags = this.getTagData(docContent, pmBib, settings)
        const textEl = this.text as XMLElement
        const textBlocks = textEl.queryAll(["text:p", "text:h"])

        // Process multi-block structured tags first (BEGIN...END across paragraphs)
        this.processMultiBlockStructuredTags(textBlocks, tags)

        // Pair each placeholder block with the next unused tag of that title.
        // Documents can contain several parts with the same id (legacy
        // imports), yielding duplicate tag titles; sharing one mutable
        // tag.block across blocks would try to render a detached block twice.
        const tagTitles: string[] = []
        const tagQueues = new Map<string, Tag[]>()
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

        textBlocks.forEach(block => {
            if (block.parentElement?.tagName === "text:deletion") {
                // Inside of tracked changes deletion, don't do anything
                return
            }
            const text = block.textContent
            const matchedTags: Tag[] = []
            for (const tagTitle of tagTitles) {
                if (!block.parentElement) {
                    break
                }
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
                tag.block = block
                matchedTags.push(tag)
                if (hasInlineTag && tagTitle[0] === "@") {
                    this.blockRender(tag, richtext, citations)
                } else if (hasInlineTag) {
                    this.inlineRender(tag)
                }
            }

            // Parse structured tags (BEGIN...END and IF...ENDIF)
            matchedTags.forEach(tag => {
                if (tag.block?.parentElement) {
                    this.parseStructuredTags(tag.block, tag)
                }
            })
        })
    }

    // Render Tags that only exchange inline content
    inlineRender(tag: Tag): void {
        const blockText = tag.block!.textContent
        const tagString = tag.title

        if (!blockText.includes(`{${tag.title}`)) {
            // No inline tag present - structured tags only
            return
        }

        // Check for format string with delimiter: {tag:format=%firstname|; }
        const formatRegex = new RegExp(
            `\\{${tagString}:format=([^|]+)\\|?([^}]*)?\\}`
        )
        const formatMatch = blockText.match(formatRegex)

        let fullText = ""

        if (formatMatch && tag.content && Array.isArray(tag.content)) {
            // Find format string and delimiter
            const [, format, delimiter = "; "] = formatMatch

            // Process each item with the format string
            const formattedItems = tag.content
                .map((item: unknown) => {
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

            // Handle special delimiters for ODT
            let delimiterXml: string = delimiter
            delimiterXml = delimiterXml.replace(/\\n/g, "<text:line-break/>")
            delimiterXml = delimiterXml.replace(
                /\\p/g,
                "<text:line-break/><text:line-break/>"
            )

            const replacement = formattedItems.join(delimiterXml)
            fullText = blockText.replace(formatRegex, replacement)
        } else {
            // Fall back to simple string replacement (backward compatible)
            let contentStr: string | unknown[] = tag.content || ""
            if (Array.isArray(contentStr)) {
                if (contentStr.length === 0) {
                    contentStr = ""
                } else if (typeof contentStr[0] === "string") {
                    contentStr = (contentStr as string[]).join(", ")
                } else {
                    // Contributors - backward compatible formatting
                    contentStr = (contentStr as Contributor[])
                        .map((item: Contributor) => {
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
            }
            const texts = blockText.split(`{${tagString}}`)
            fullText = texts[0] + (contentStr as string) + texts[1]
        }

        // Escape text but restore ODT XML line break tags
        fullText = escapeText(fullText).replace(
            /&lt;text:line-break\/&gt;/g,
            "<text:line-break/>"
        )

        tag.block!.innerXML = fullText.replace(/^\s+|\s+$/g, match =>
            "<text:s/>".repeat(match.length)
        )
    }

    // Render tags that exchange text blocks
    blockRender(tag: Tag, richtext: ODTExporterRichtext, citations: ODTExporterCitations): void {
        const section = tag.block!.hasAttribute("text:style-name")
            ? (tag.block!.getAttribute("text:style-name") as string)
            : "Text_20_body"
        const outXML = tag.content
            ? tag.content
                  .map((content: unknown, contentIndex: number) =>
                      richtext.run(
                          content as FidusNode,
                          {
                              citationType: citations.citFm
                                  ? citations.citFm.citationType
                                  : "",
                              section,
                              tag: (tag.title || "").slice(1)
                          },
                          tag as unknown as FidusNode,
                          contentIndex
                      )
                  )
                  .join("")
            : ""

        if (!outXML.length) {
            // If there is no content, we need to put in a space to prevent the
            // tag from being removed by LibreOffice.
            tag.block!.innerXML = "<text:s/>"
            return
        }
        const parentElement = tag.block!.parentElement
        const dom = xmlDOM(outXML)
        const domPars =
            (dom.node["#document"] as XMLElement[] | undefined)?.slice() || [dom]
        domPars.forEach(node => parentElement!.insertBefore(node, tag.block!))

        parentElement!.removeChild(tag.block!)
    }
}
