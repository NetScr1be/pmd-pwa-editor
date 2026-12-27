/** esbuild's text loader gives a .pmd file's text (see build.mjs). */
declare module '*.pmd' {
  const text: string;
  export default text;
}
