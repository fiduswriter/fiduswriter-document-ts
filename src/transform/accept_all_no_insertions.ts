import type {Node} from "prosemirror-model"
import {Mapping, RemoveMarkStep, Transform} from "prosemirror-transform"

import {fnSchema} from "../schema/footnotes.js"
import type {Track} from "../types.js"

type TrackEntry = Track & {name?: string}

import {deleteNode} from "./delete_node.js"

export function acceptAllNoInsertions(doc: Node): Node {
    // Same as accept all and additionally remove insertion marks/tracks
    // and no dependence on view.
    const tr = new Transform(doc),
        map = new Mapping()

    const mappedMarkRange = (node: Node, pos: number) => {
        const from = map.map(pos),
            to = map.map(pos + node.nodeSize)
        if (from < 0 || from >= to || to > tr.doc.content.size) {
            return null
        }
        return {from, to}
    }

    const setMarkupIfPresent = (
        node: Node,
        pos: number,
        attrs: Record<string, unknown>
    ) => {
        const mappedPos = map.map(pos)
        const current = tr.doc.nodeAt(mappedPos)
        if (!current || current.type !== node.type) {
            return
        }
        tr.setNodeMarkup(
            mappedPos,
            null,
            Object.assign({}, current.attrs, attrs),
            current.marks
        )
    }

    doc.descendants((node, pos) => {
        const deletionTrack = node.attrs.track
                ? node.attrs.track.find(
                      (track: Track) => track.type === "deletion"
                  )
                : node.marks.find(mark => mark.type.name === "deletion"),
            insertionTrack = node.attrs.track
                ? node.attrs.track.find(
                      (track: Track) => track.type === "insertion"
                  )
                : node.marks.find(mark => mark.type.name === "insertion"),
            formatChangeMark = node.marks.find(
                mark => mark.type.name === "format_change"
            ),
            blockChangeTrack = node.attrs.track
                ? node.attrs.track.find(
                      (track: TrackEntry) => track.name === "block_change"
                  )
                : false

        if (node.type.name === "footnote" && node.attrs.footnote) {
            const fnDoc = fnSchema.nodeFromJSON({
                    type: "doc",
                    content: [
                        {
                            type: "footnotecontainer",
                            content: node.attrs.footnote
                        }
                    ]
                }),
                cleanFnDoc = acceptAllNoInsertions(fnDoc),
                fnChange = !fnDoc.eq(cleanFnDoc)
            if (fnChange) {
                setMarkupIfPresent(node, pos, {
                    footnote: cleanFnDoc.firstChild!.toJSON().content
                })
            }
        }
        if (deletionTrack) {
            deleteNode(tr, node, pos, map, true)
            if (node.isInline) {
                return false
            } else {
                // Deleting a block level node will in many cases not delete the contents of the node but rather
                // merge it with the previous node.
                return true
            }
        } else if (insertionTrack) {
            if (node.isInline) {
                const range = mappedMarkRange(node, pos)
                if (range) {
                    tr.maybeStep(
                        new RemoveMarkStep(
                            range.from,
                            range.to,
                            insertionTrack
                        )
                    )
                }
            } else {
                const track = node.attrs.track.filter(
                    (track: Track) => track !== insertionTrack
                )
                setMarkupIfPresent(node, pos, {track})
            }
        }
        if (node.isInline && formatChangeMark) {
            const range = mappedMarkRange(node, pos)
            if (range) {
                tr.maybeStep(
                    new RemoveMarkStep(
                        range.from,
                        range.to,
                        formatChangeMark
                    )
                )
            }
        }
        if (blockChangeTrack) {
            const track = node.attrs.track.filter(
                (track: Track) => track.type !== blockChangeTrack.type
            )
            setMarkupIfPresent(node, pos, {track})
        }
        return true
    })
    return tr.doc
}
