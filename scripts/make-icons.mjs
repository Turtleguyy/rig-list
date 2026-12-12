// Draws the app icons (a fifth wheel on the accent color) into public/icons/
// and app/apple-icon.png. Run once after changing the drawing: node scripts/make-icons.mjs
import sharp from "sharp";

// 512×512 drawing; "safe" keeps the rig inside the maskable-icon safe zone.
const rig = `
  <g fill="#ffffff">
    <path d="M118 196 h236 a26 26 0 0 1 26 26 v18 h34 a14 14 0 0 1 14 14 v20 h-48 v86 a14 14 0 0 1 -14 14 h-248 a14 14 0 0 1 -14 -14 v-138 a26 26 0 0 1 26 -26 z"/>
  </g>
  <g fill="#1e6e8a">
    <rect x="132" y="226" width="62" height="44" rx="8"/>
    <rect x="214" y="226" width="62" height="44" rx="8"/>
    <rect x="296" y="232" width="34" height="88" rx="6"/>
  </g>
  <g fill="#0e161c" stroke="#ffffff" stroke-width="10">
    <circle cx="190" cy="380" r="30"/>
    <circle cx="258" cy="380" r="30"/>
  </g>`;
const svg = (round) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" ${round ? 'rx="112"' : ""} fill="#1e6e8a"/>
  <g transform="translate(256 256) scale(0.82) translate(-256 -290)">${rig}</g>
</svg>`);

await sharp(svg(false)).resize(512).png().toFile("public/icons/icon-512.png");
await sharp(svg(false)).resize(192).png().toFile("public/icons/icon-192.png");
await sharp(svg(false)).resize(180).png().toFile("app/apple-icon.png");
console.log("icons written");
