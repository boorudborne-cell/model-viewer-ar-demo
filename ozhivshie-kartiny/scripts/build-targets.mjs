import fs from 'fs';
import path from 'path';
import { loadImage } from 'canvas';
import { OfflineCompiler } from 'mind-ar/src/image-target/offline-compiler.js';

const [inputDir, outputFile] = process.argv.slice(2);

if (!inputDir || !outputFile) {
  console.error('Использование: node scripts/build-targets.mjs <папка с изображениями> <файл .mind>');
  process.exit(1);
}

const files = fs.readdirSync(inputDir)
  .filter((f) => /\.(jpe?g|png)$/i.test(f))
  .sort();

if (files.length === 0) {
  console.error('В папке нет изображений JPG/PNG');
  process.exit(1);
}

const images = [];
for (const file of files) {
  const image = await loadImage(path.join(inputDir, file));
  images.push(image);
  console.log('изображение:', file, image.width + 'x' + image.height);
}

const compiler = new OfflineCompiler();
await compiler.compileImageTargets(images, (percent) => {
  process.stdout.write('\rпрогресс: ' + Math.round(percent) + '%');
});
process.stdout.write('\n');

const buffer = Buffer.from(compiler.exportData());
fs.mkdirSync(path.dirname(outputFile), { recursive: true });
fs.writeFileSync(outputFile, buffer);
console.log('готово:', outputFile, buffer.length, 'байт');
console.log('порядок мишеней: ' + files.map((f, i) => i + ' — ' + f).join(', '));