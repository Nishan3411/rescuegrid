import { Color } from "three";

/** Colours of the 3D view. Night is for a dark control room, Day for a screen in sunlight. */
export interface Palette {
  sky: Color; low: Color; mid: Color; high: Color; line: Color; grid: Color; photo: number;
  shallow: Color; deep: Color; foam: Color; glint: Color; waterAlpha: number;
  roof: Color; wall: Color; tree: Color; road: Color; roadMinor: Color; wade: Color; closed: Color; ahead: Color;
  hemiSky: Color; hemiGround: Color; hemi: number; sun: Color; sunPower: number;
}
const c = (hex: string) => new Color(hex);

export const NIGHT: Palette = {
  sky: c("#0b151c"), low: c("#1b2d35"), mid: c("#26393f"), high: c("#334444"), line: c("#5d7c88"), grid: c("#7fa3b1"), photo: 0.75,
  shallow: c("#2a86ab"), deep: c("#0a3550"), foam: c("#a9def2"), glint: c("#cfeefa"), waterAlpha: 0.93,
  roof: c("#8296a1"), wall: c("#4c606c"), tree: c("#2c4d42"), road: c("#c3d0d6"), roadMinor: c("#70868f"), wade: c("#38bbea"), closed: c("#fa4c53"), ahead: c("#38bbea"),
  hemiSky: c("#b9d6e6"), hemiGround: c("#2b3a40"), hemi: 1.55, sun: c("#ffe9d2"), sunPower: 2.1,
};
export const DAY: Palette = {
  sky: c("#e4ebe6"), low: c("#b7cbbb"), mid: c("#dcdfca"), high: c("#ece2ca"), line: c("#9a7656"), grid: c("#5e7a78"), photo: 0.28,
  shallow: c("#7db4d2"), deep: c("#1c5480"), foam: c("#ffffff"), glint: c("#ffffff"), waterAlpha: 0.9,
  roof: c("#fbfaf5"), wall: c("#c3cac4"), tree: c("#7ea27f"), road: c("#5e5647"), roadMinor: c("#93a099"), wade: c("#0f76a3"), closed: c("#cc2233"), ahead: c("#0f6f9c"),
  hemiSky: c("#ffffff"), hemiGround: c("#a7b5ab"), hemi: 1.75, sun: c("#fff1d8"), sunPower: 1.45,
};
