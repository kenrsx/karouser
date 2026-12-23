/** Whether freeform code shows an asset, as a picture or as its SVG code pasted inline. */
export const usesAsset = (code: string, id: string) => new RegExp(`(asset:|data-asset=["'])${id}(?!\\d)`).test(code);
