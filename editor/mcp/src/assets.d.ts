declare module "*.wasm" {
  const bytes: Uint8Array;
  export default bytes;
}
declare module "*.html" {
  const text: string;
  export default text;
}

declare module "*.robot" {
  const bytes: Uint8Array;
  export default bytes;
}

// what the editor's own files say, which Vite types there
declare module "*.robot?url" {
  const url: string;
  export default url;
}
interface ImportMeta {
  readonly env: { readonly DEV: boolean; readonly BASE_URL: string };
}
