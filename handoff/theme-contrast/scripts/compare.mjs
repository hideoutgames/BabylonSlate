// Compares two folders of pictures pixel for pixel.
//
//   node compare.mjs <folder> <folder>
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { decodePng } from "./png.mjs";

const [first, second] = process.argv.slice(2);
let unequal = 0;
for (const file of readdirSync(first).filter((name) => name.endsWith(".png")).sort()) {
  const a = decodePng(readFileSync(path.join(first, file)));
  const b = decodePng(readFileSync(path.join(second, file)));
  let different = 0;
  let box = null;
  if (a.width !== b.width || a.height !== b.height) different = -1;
  else {
    for (let y = 0; y < a.height; y += 1) {
      for (let x = 0; x < a.width; x += 1) {
        if (a.at(x, y) === b.at(x, y)) continue;
        different += 1;
        box = box ? { left: Math.min(box.left, x), top: Math.min(box.top, y), right: Math.max(box.right, x), bottom: Math.max(box.bottom, y) } : { left: x, top: y, right: x, bottom: y };
      }
    }
  }
  if (different !== 0) unequal += 1;
  console.log(`${file}: ${different === 0 ? "equal" : different < 0 ? "different sizes" : `${different} of ${a.width * a.height} pixels differ, inside ${box.left},${box.top} to ${box.right},${box.bottom}`}`);
}
console.log(unequal === 0 ? "All pictures are equal pixel for pixel." : `${unequal} pictures differ.`);
process.exitCode = unequal === 0 ? 0 : 1;
