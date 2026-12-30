import {expect, test} from "vitest";
import type {Row} from "./snapshot";
import {canRewrite, textOperation, textsOf} from "./texts";

const row = (html: string, css = ""): Row => ({row_id: 5, admin_title: "", is_active: true, has_include: false, columns: [{index: 0, content_type: "html", editable: true, html, css}]});
const types = [{content_type: "html", editable: true, rules: {elements: ["div", "section", "h1", "p", "a", "br", "span", "pre", "img"]}}];
const draft = (r: Row, edits: Record<string, string>) => (textOperation(r, edits)?.input.columns as any)?.[0].html_draft;

test("글만 골라 고치고 태그와 공백은 그대로 둔다", () => {
  const html = '<section class="a"><pre>.:a:.</pre><h1>\n  만드는<br><span>더 자유로운\n 방법</span></h1><p>1 &lt; 2</p><a href="/x">보기 <span>→</span></a></section>';
  expect(textsOf(row(html))).toEqual([
    {key: "0:0", label: "제목", text: "만드는"}, {key: "0:1", label: "제목", text: "더 자유로운 방법"},
    {key: "0:2", label: "글", text: "1 < 2"}, {key: "0:3", label: "링크", text: "보기"},
  ]);
  expect(draft(row(html), {"0:0": "짓는", "0:1": "더 자유로운 방법", "0:3": "<b>전체</b>\n보기"}).html)
    .toBe(html.replace("만드는", "짓는").replace("보기 ", "&lt;b&gt;전체&lt;/b&gt; 보기 "));
  expect(textOperation(row(html), {"0:0": " 만드는 "})).toBeNull();
});

test("사이트가 씌운 틀은 벗기고, 손으로 쓴 CSS 는 다시 보내지 않는다", () => {
  const scope = "mublo-block-0123456789ab";
  const made = row(`<div class="${scope}"><p class="t">글</p></div>`, `/* mublo-generated */\n/* mublo-layout-container */\n.${scope} { container-type: inline-size; }\n.${scope} .t { color: red; }`);
  expect(draft(made, {"0:0": "새 글"})).toEqual({request: "글 고치기", html: '<p class="t">새 글</p>', css: ".t { color: red; }"});
  expect(draft(row('<p class="t">글</p>', ".t{color:red}"), {"0:0": "새 글"})).toMatchObject({html: '<p class="t">새 글</p>', css: ""});
});

test("다시 저장하면 지워지는 것이 있는 블록은 막는다", () => {
  expect(canRewrite(row('<p>글<a href="/x">링크</a><img src="/storage/a.png"></p>'), types)).toBe(true);
  for (const html of ["<script>1</script>", '<a href="https://a.example">x</a>', '<a href="//a.example">x</a>', '<p id="a">x</p>', '<p onclick="1">x</p>', '<img src="https://a.example/a.png">', "<button>x</button>"]) {
    expect(canRewrite(row(html), types), html).toBe(false);
  }
  expect(canRewrite(row("<p>글</p>"), [{content_type: "html", editable: true}])).toBe(false);
});

test("외부 링크는 사이트가 남긴다고 알린 것만 고칠 수 있다", () => {
  const link = (url: string, links?: string[]) => canRewrite(row(`<a href="${url}">x</a>`), types.map((type) => ({...type, rules: {...type.rules, links}})));
  expect(link("https://a.example/b?c=1#d", ["/", "https://"])).toBe(true);
  expect(link("https://a.example", ["/"])).toBe(false);
  for (const url of ["http://a.example", "//a.example", "javascript:alert(1)", "https://a.example@b.example"]) {
    expect(link(url, ["/", "https://"]), url).toBe(false);
  }
});

test("새 창 링크는 사이트가 남긴다고 알렸을 때만 고칠 수 있다", () => {
  const link = (target: string, link_targets?: string[]) => canRewrite(row(`<a href="/x" target="${target}" rel="noopener noreferrer">x</a>`), types.map((type) => ({...type, rules: {...type.rules, link_targets}})));
  expect(link("_blank", ["_blank"])).toBe(true);
  expect(link("_top", ["_blank"])).toBe(false);
  expect(link("_blank")).toBe(false);
});
