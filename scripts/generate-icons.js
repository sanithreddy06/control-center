import sharp from "sharp";
import {join} from "node:path";
const icons = join(import.meta.dirname, "../public/icons");
for (const size of [192,512]) {
  await sharp(join(icons,"icon.svg")).resize(size,size).png().toFile(join(icons,"icon-"+size+".png"));
}
