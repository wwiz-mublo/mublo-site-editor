import {mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import path from "node:path";
import {Marked} from "marked";

/** docs/guide 의 마크다운으로 site/guide 의 페이지를 만든다. 차례는 README.md 의 목차를 따른다. */
const source = path.resolve(import.meta.dirname, "../docs/guide");
const output = path.join(import.meta.dirname, "guide");
const htmlOf = (file: string) => file.replace(/^README\.md$/, "index.html").replace(/\.md$/, ".html");
const plain = (html: string) => html.replace(/<[^>]*>/g, "");

const marked = new Marked({
  renderer: {
    heading({tokens, depth}) {
      const html = this.parser.parseInline(tokens);
      // GitHub 와 같은 규칙이라 문서 안의 링크가 두 곳에서 모두 통한다.
      const id = plain(html).trim().toLowerCase().replace(/&\w+;|[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
      return `<h${depth} id="${id}">${html}</h${depth}>\n`;
    },
    link({href, tokens}) {
      const [file = "", hash] = href.split("#");
      const target = /^[\w-]+\.md$/.test(file) ? htmlOf(file) + (hash ? `#${hash}` : "") : href;
      return `<a href="${target}">${this.parser.parseInline(tokens)}</a>`;
    },
    image({href, text}) {
      // 사진은 2배율로 찍는다. PNG 는 16번째 바이트부터 너비가 적혀 있다.
      const width = Math.round(readFileSync(path.join(source, href)).readUInt32BE(16) / 2);
      return `<img src="../../docs/guide/${href}" width="${width}" alt="${text.replaceAll('"', "&quot;")}" loading="lazy" />`;
    },
  },
  hooks: {postprocess: (html) => html.replaceAll("<table>", '<div class="table"><table>').replaceAll("</table>", "</table></div>")},
});

export function buildGuide() {
  const read = (file: string) => readFileSync(path.join(source, file), "utf8");
  const layout = readFileSync(path.join(import.meta.dirname, "guide.template.html"), "utf8");
  const chapters = [...read("README.md").matchAll(/^\d+\. \[(.+?)\]\((.+?\.md)\)/gm)].map(([, title, file]) => ({title: title!, file: file!}));
  const files = readdirSync(source).filter((f) => f.endsWith(".md"));
  const missing = files.filter((f) => f !== "README.md" && !chapters.some((c) => c.file === f));
  if (missing.length > 0) throw new Error(`docs/guide/README.md 의 목차에 없습니다: ${missing.join(", ")}`);

  const pages = [{title: "사용 설명서", file: "README.md"}, ...chapters];
  const link = (page: typeof pages[number], label: string) => `<a href="${htmlOf(page.file)}">${label}</a>`;
  rmSync(output, {recursive: true, force: true});
  mkdirSync(output);
  return pages.map((page, at) => {
    const nav = pages.map((p, i) => `<li><a href="${htmlOf(p.file)}"${p === page ? ' aria-current="page"' : ""}>${i === 0 ? "처음" : `${i}. ${p.title}`}</a></li>`).join("");
    const before = pages[at - 1], after = pages[at + 1];
    const steps = `${before ? link(before, `← ${before.title}`) : "<span></span>"}${after ? link(after, `${after.title} →`) : ""}`;
    const values: Record<string, string> = {title: page.title, nav, steps, body: marked.parse(read(page.file), {async: false}), file: page.file};
    const file = path.join(output, htmlOf(page.file));
    writeFileSync(file, layout.replace(/\{\{(title|nav|steps|body|file)\}\}/g, (_, key: string) => values[key]!));
    return file;
  });
}
