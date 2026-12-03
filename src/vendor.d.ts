// The TikZ package's default declarations describe its Node entry rather than
// the browser Worker entry used by this build.
declare module "isomorphic-tikzjax" {
  export class BrowserResourceLoader {
    constructor(baseUrl: string);
    loadCoredump(): Promise<Uint8Array<ArrayBuffer>>;
    loadBytecode(): Promise<Uint8Array<ArrayBuffer>>;
    loadTexFile(name: string): Promise<Uint8Array>;
  }
  export function tex(source: string, options: { showConsole: boolean }, loader: BrowserResourceLoader): Promise<Uint8Array>;
  export function dvi2svg(dvi: Uint8Array, options: { disableSanitize: boolean; embedFontCss: boolean }): Promise<string>;
}
