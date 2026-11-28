import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const rootDir = process.cwd();
const svgPath = path.join(rootDir, 'public', 'favicon.svg');
const publicDir = path.join(rootDir, 'public');
const electronDir = path.join(rootDir, 'electron-resources');
const electronIconsDir = path.join(electronDir, 'icons');

fs.mkdirSync(publicDir, { recursive: true });
fs.mkdirSync(electronIconsDir, { recursive: true });

if (!fs.existsSync(svgPath)) {
  throw new Error(`Missing source icon SVG at ${svgPath}`);
}

const svgBuffer = fs.readFileSync(svgPath);

/**
 * Create a valid Windows .ico file wrapping multiple PNG-encoded icon frames.
 * Modern Windows (Vista+) and electron-builder natively support PNG payloads inside ICO.
 */
function buildIcoFromPngs(pngBuffers) {
  const count = pngBuffers.length;
  const headerSize = 6;
  const entrySize = 16;
  const dirSize = headerSize + count * entrySize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type: 1 = ICO
  header.writeUInt16LE(count, 4); // Image count

  const entries = [];
  let currentOffset = dirSize;

  for (const { size, buffer } of pngBuffers) {
    const entry = Buffer.alloc(entrySize);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // Width (0 means 256)
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // Height (0 means 256)
    entry.writeUInt8(0, 2); // Color palette
    entry.writeUInt8(0, 3); // Reserved
    entry.writeUInt16LE(1, 4); // Color planes
    entry.writeUInt16LE(32, 6); // Bits per pixel
    entry.writeUInt32LE(buffer.length, 8); // Payload size
    entry.writeUInt32LE(currentOffset, 12); // Offset
    entries.push(entry);
    currentOffset += buffer.length;
  }

  return Buffer.concat([header, ...entries, ...pngBuffers.map((item) => item.buffer)]);
}

async function generateAllIcons() {
  // 1. Standard PWA icons (192x192 & 512x512)
  await sharp(svgBuffer, { density: 300 })
    .resize(192, 192)
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, 'pwa-192x192.png'));

  await sharp(svgBuffer, { density: 300 })
    .resize(512, 512)
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, 'pwa-512x512.png'));

  // 2. Maskable PWA icon (512x512 with full-bleed #0f172a canvas and ~14% safe padding on each side)
  const innerLogo = await sharp(svgBuffer, { density: 300 })
    .resize(368, 368)
    .png()
    .toBuffer();

  await sharp({
    create: {
      width: 512,
      height: 512,
      channels: 4,
      background: { r: 15, g: 23, b: 42, alpha: 1 },
    },
  })
    .composite([{ input: innerLogo, gravity: 'center' }])
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, 'pwa-maskable-512x512.png'));

  // 3. Apple Touch Icon (180x180 opaque PNG)
  await sharp(svgBuffer, { density: 300 })
    .resize(180, 180)
    .flatten({ background: { r: 15, g: 23, b: 42 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, 'apple-touch-icon.png'));

  // 4. Electron PNG icons (512x512)
  const icon512Path = path.join(electronDir, 'icon.png');
  await sharp(svgBuffer, { density: 300 })
    .resize(512, 512)
    .png({ compressionLevel: 9 })
    .toFile(icon512Path);

  fs.copyFileSync(icon512Path, path.join(electronIconsDir, '512x512.png'));

  // 5. Electron Windows multi-resolution ICO
  const icoSizes = [16, 32, 48, 64, 128, 256];
  const pngFrames = [];
  for (const size of icoSizes) {
    const buffer = await sharp(svgBuffer, { density: 300 })
      .resize(size, size)
      .png({ compressionLevel: 9 })
      .toBuffer();
    pngFrames.push({ size, buffer });
  }
  const icoBuffer = buildIcoFromPngs(pngFrames);
  fs.writeFileSync(path.join(electronDir, 'icon.ico'), icoBuffer);

  // 6. Android mipmap launcher icons (if android/ exists)
  const androidResDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');
  if (fs.existsSync(androidResDir)) {
    const densities = [
      { folder: 'mipmap-mdpi', iconSize: 48, fgSize: 108 },
      { folder: 'mipmap-hdpi', iconSize: 72, fgSize: 162 },
      { folder: 'mipmap-xhdpi', iconSize: 96, fgSize: 216 },
      { folder: 'mipmap-xxhdpi', iconSize: 144, fgSize: 324 },
      { folder: 'mipmap-xxxhdpi', iconSize: 192, fgSize: 432 },
    ];

    for (const { folder, iconSize, fgSize } of densities) {
      const targetDir = path.join(androidResDir, folder);
      fs.mkdirSync(targetDir, { recursive: true });

      await sharp(svgBuffer, { density: 300 })
        .resize(iconSize, iconSize)
        .png({ compressionLevel: 9 })
        .toFile(path.join(targetDir, 'ic_launcher.png'));

      const circleMask = Buffer.from(
        `<svg width="${iconSize}" height="${iconSize}"><circle cx="${iconSize / 2}" cy="${iconSize / 2}" r="${iconSize / 2}" fill="#fff"/></svg>`,
      );
      await sharp(svgBuffer, { density: 300 })
        .resize(iconSize, iconSize)
        .composite([{ input: circleMask, blend: 'dest-in' }])
        .png({ compressionLevel: 9 })
        .toFile(path.join(targetDir, 'ic_launcher_round.png'));

      const fgLogoSize = Math.round(fgSize * 0.66);
      const fgLogo = await sharp(svgBuffer, { density: 300 })
        .resize(fgLogoSize, fgLogoSize)
        .png()
        .toBuffer();

      await sharp({
        create: {
          width: fgSize,
          height: fgSize,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      })
        .composite([{ input: fgLogo, gravity: 'center' }])
        .png({ compressionLevel: 9 })
        .toFile(path.join(targetDir, 'ic_launcher_foreground.png'));
    }
  }

  console.log('Generated all PWA, Desktop, and Android icon assets successfully.');
}

generateAllIcons().catch((err) => {
  console.error('Icon generation failed:', err);
  process.exit(1);
});
