import {defineConfig} from "vite";
import {version} from "../package.json";
import {buildGuide} from "./guide.ts";

/** GitHub Pages 소개 페이지. 주소가 /mublo-site-editor/ 아래라 base 를 맞춘다. */
export default defineConfig({
  root: import.meta.dirname,
  base: "/mublo-site-editor/",
  server: {port: 1430, strictPort: true, host: "127.0.0.1", fs: {allow: [".."]}},
  preview: {port: 1431, strictPort: true, host: "127.0.0.1"},
  build: {assetsInlineLimit: 0, rolldownOptions: {input: [`${import.meta.dirname}/index.html`, ...buildGuide()]}},
  plugins: [{name: "version", transformIndexHtml: (html) => html.replaceAll("{{version}}", version)}],
});
