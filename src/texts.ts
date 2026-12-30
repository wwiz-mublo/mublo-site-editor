/** 블록 HTML 에서 글만 골라 고친다. 태그와 스타일은 그대로 둔다. */
import type {Column, Operation, Row, Snapshot} from "./snapshot";

export interface TextField {
  /** `칸번호:칸 안의 차례` */
  key: string;
  label: string;
  text: string;
}

const labels: Array<[selector: string, label: string]> = [["h1,h2,h3,h4,h5,h6", "제목"], ["a", "링크"], ["li", "목록"], ["th,td", "표"]];

/** 사이트가 만든 블록을 감싼 틀. 저장할 때 다시 씌우므로 벗겨서 보낸다(mublo 의 HtmlBlockDraftGateway::unwrap 과 같다). */
const WRAPPER = /^\s*<div class="(mublo-(?:block|ai)-[0-9a-f]{12})">([\s\S]*)<\/div>\s*$/;
const MANAGED = ["/* mublo-generated */", "/* mublo-ai-managed */"];

/** 맨 앞의 script 나 style 이 head 로 빠지지 않게 body 부터 시작한다. */
const parse = (html: string) => new DOMParser().parseFromString(`<body>${html}`, "text/html");

/** 방문자가 읽는 글. 기호뿐인 것과 모양을 그린 문자(pre)는 뺀다. */
function nodesOf(document: Document): Text[] {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (/[\p{L}\p{N}]/u.test(node.data) && !node.parentElement!.closest("pre,script,style,svg,template,noscript,textarea")) nodes.push(node);
  }
  return nodes;
}

export function textsOf(row: Row): TextField[] {
  return row.columns.filter((c) => c.editable && c.html).flatMap(({index, html}) => nodesOf(parse(html!)).map((node, at) => ({
    key: `${index}:${at}`,
    label: labels.find(([selector]) => node.parentElement!.closest(selector))?.[1] ?? "글",
    text: node.data.replace(/\s+/g, " ").trim(),
  })));
}

/** 사이트가 남기는 외부 링크(mublo 의 AiHtmlSanitizer 와 같다). */
const EXTERNAL_LINK = /^https:\/\/[a-z0-9][a-z0-9.-]*(:\d{1,5})?([/?#][^\s\\]*)?$/i;

/** 다시 저장하면 사이트가 알리지 않고 지우는 것이 있으면 false. 스크립트, 허용하지 않는 링크와 이미지, id 등. */
export function canRewrite(row: Row, types: Snapshot["content_types"]): boolean {
  const rules = types.find((t) => t.content_type === "html")?.rules;
  const allowed = rules?.elements;
  const external = rules?.links?.includes("https://");
  return Boolean(allowed) && row.columns.every(({html}) => !html || [...parse(html).body.querySelectorAll("*")].every((element) => {
    const link = element.getAttribute("href");
    const image = element.getAttribute("src");
    const target = element.getAttribute("target");
    return allowed!.includes(element.localName)
      && !element.getAttributeNames().some((name) => /^(id|hidden|srcset|on.*|data-.*)$/.test(name))
      && (link === null || /^\/(?!\/)/.test(link) || (external && EXTERNAL_LINK.test(link)))
      && (target === null || Boolean(rules!.link_targets?.includes(target)))
      && (image === null || image.startsWith("/storage/"));
  }));
}

/** 고친 글만 넣은 operation. 바뀐 것이 없으면 null. */
export function textOperation(row: Row, edits: Record<string, string>): Operation | null {
  const before = new Map(textsOf(row).map(({key, text}) => [key, text]));
  const columns = row.columns.flatMap((column) => {
    if (!column.editable || !column.html) return [];
    const document = parse(column.html);
    let changed = false;
    nodesOf(document).forEach((node, at) => {
      const key = `${column.index}:${at}`;
      const next = edits[key]?.replace(/\s+/g, " ").trim();
      if (next === undefined || next === before.get(key)) return;
      node.data = /^\s*/.exec(node.data)![0] + next + /\s*$/.exec(node.data)![0];
      changed = true;
    });
    return changed ? [{index: column.index, html_draft: {request: "글 고치기", ...unwrap(document.body.innerHTML, column.css)}}] : [];
  });
  return columns.length > 0 ? {op_id: "op_01", tool: "block.update", target: {row: row.row_id}, input: {columns}} : null;
}

function unwrap(html: string, css: Column["css"]): {html: string; css: string} {
  const [, scope, inner] = WRAPPER.exec(html) ?? [];
  // 손으로 쓴 CSS 는 사이트가 그대로 두고 새 CSS 를 뒤에 붙인다. 다시 보내면 겹친다.
  if (!css || !MANAGED.some((mark) => css.includes(mark))) return {html: inner ?? html, css: ""};
  if (!scope) return {html, css};
  const own = css.replace(new RegExp(`/\\*\\s*mublo-layout-container\\s*\\*/\\s*\\.${scope}\\s*\\{[^}]*\\}\\s*`, "gi"), "");
  return {html: inner!, css: [...MANAGED, `.${scope} `].reduce((text, part) => text.replaceAll(part, ""), own).trim()};
}
