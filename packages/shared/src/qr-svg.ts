/** Punktraster eines QR-Codes, wie es `QRCode.create(…).modules` aus dem Paket `qrcode` liefert */
export interface QrRaster {
  size: number
  get(zeile: number, spalte: number): unknown
}

/** QR-Code als SVG für den Druck; `mm` ist die Kantenlänge ohne den weißen Rand, den die Umgebung lassen muss */
export function qrRasterSvg(raster: QrRaster, mm: number, beschriftung: string): string {
  let pfad = ''
  for (let y = 0; y < raster.size; y++) {
    for (let x = 0; x < raster.size; x++) if (raster.get(y, x)) pfad += `M${x} ${y}h1v1h-1z`
  }
  return `<svg width="${mm}mm" height="${mm}mm" viewBox="0 0 ${raster.size} ${raster.size}" shape-rendering="crispEdges" role="img" aria-label="${beschriftung}"><path d="${pfad}" fill="#000"/></svg>`
}
