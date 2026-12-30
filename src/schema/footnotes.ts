import OrderedMap from "orderedmap"
import type {Node, NodeSpec} from "prosemirror-model"
import {Schema} from "prosemirror-model"
import {marks, nodes} from "prosemirror-schema-basic"
import {
    anchor,
    annotation_tag,
    blockquote,
    bullet_list,
    citation,
    code,
    comment,
    cross_reference,
    deletion,
    equation,
    figure,
    figure_caption,
    figure_equation,
    format_change,
    heading1,
    heading2,
    heading3,
    heading4,
    heading5,
    heading6,
    horizontal_rule,
    image,
    insertion,
    link,
    list_item,
    ordered_list,
    paragraph,
    sub,
    sup,
    table,
    table_body,
    table_caption,
    table_cell,
    table_header,
    table_row,
    underline
} from "./common/index.js"

const footnotecontainer: NodeSpec = {
    group: "part",
    selectable: false,
    content: "block+",
    marks: "annotation",
    parseDOM: [{tag: "div.footnote-container"}],
    toDOM(_node: Node) {
        return ["div", {class: "footnote-container"}, 0]
    }
}

const doc: NodeSpec = {
    content: "part*",
    selectable: false
}

const spec = {
    nodes: OrderedMap.from({
        doc,
        footnotecontainer,
        paragraph,
        heading1,
        heading2,
        heading3,
        heading4,
        heading5,
        heading6,
        blockquote,
        horizontal_rule,
        figure,
        image,
        figure_equation,
        figure_caption,
        text: nodes.text,
        hard_break: nodes.hard_break,
        citation,
        equation,
        cross_reference,
        ordered_list,
        bullet_list,
        list_item,
        table,
        table_caption,
        table_body,
        table_row,
        table_cell,
        table_header
    }),
    marks: OrderedMap.from({
        em: marks.em,
        strong: marks.strong,
        link,
        underline,
        sup,
        sub,
        code,
        anchor,
        comment,
        annotation_tag,
        deletion,
        insertion,
        format_change
    })
}

export const fnSchema = new Schema(spec)
