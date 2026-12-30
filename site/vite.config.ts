import {defineConfig} from "vite";
import {buildGuide} from "./guide.ts";
import {releaseInfo} from "./release.ts";

const info: Record<string, string> = releaseInfo();

/** GitHub Pages 소개 페이지. 주소가 /mublo-site-editor/ 아래라 base 를 맞춘다. */
export default defineConfig({
  root: import.meta.dirname,
  base: "/mublo-site-editor/",
  server: {port: 1430, strictPort: true, host: "127.0.0.1", fs: {allow: [".."]}},
  preview: {port: 1431, strictPort: true, host: "127.0.0.1"},
  build: {assetsInlineLimit: 0, rolldownOptions: {input: [`${import.meta.dirname}/index.html`, ...buildGuide()]}},
  plugins: [{name: "release", transformIndexHtml: (html) => html.replace(/\{\{(version|download|dateText|date|mublo)\}\}/g, (_, key: string) => info[key]!)}],
});
