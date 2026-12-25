// Draws a text, such as a link, as a QR code (ISO/IEC 18004), in the browser itself.
// Only what a link needs: bytes, versions 1 to 13 (21 to 69 squares wide, 425 bytes at most), error correction L or M.
// More correction would make the squares smaller, and a screen has no scratches.

// Version 1, 2 ...: number of blocks and check bytes in each block, first for M, then for L
const BLOCKS = [
  [1, 10, 1, 7],
  [1, 16, 1, 10],
  [1, 26, 1, 15],
  [2, 18, 1, 20],
  [2, 24, 1, 26],
  [4, 16, 2, 18],
  [4, 18, 2, 20],
  [4, 22, 2, 24],
  [5, 22, 2, 30],
  [5, 26, 4, 18],
  [5, 30, 4, 20],
  [8, 22, 4, 24],
  [9, 22, 4, 26],
];
const MASKS = [
  (x, y) => (x + y) % 2,
  (x, y) => y % 2,
  (x) => x % 3,
  (x, y) => (x + y) % 3,
  (x, y) => (Math.floor(x / 3) + (y >> 1)) % 2,
  (x, y) => ((x * y) % 2) + ((x * y) % 3),
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2,
];

// Numbers of the field GF(256), in which the check bytes are calculated
const POWER = [];
const LOG = [];
for (let i = 0, v = 1; i < 255; i++, v = (v << 1) ^ (v > 127 ? 285 : 0)) {
  POWER[i] = v;
  LOG[v] = i;
}
const times = (a, b) => (a && b ? POWER[(LOG[a] + LOG[b]) % 255] : 0);

function checkBytes(data, count) {
  let divisor = [1];
  for (let i = 0; i < count; i++) divisor = [...divisor, 0].map((v, k) => v ^ times(divisor[k - 1], POWER[i]));
  const rest = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const first = rest[i];
    divisor.forEach((v, k) => (rest[i + k] ^= times(v, first)));
  }
  return rest.slice(data.length);
}

// The same idea for the few bits that tell the version, the correction and the mask
function withCheckBits(value, divisor, count) {
  let rest = value << count;
  for (let shift; (shift = Math.clz32(divisor) - Math.clz32(rest)) >= 0;) rest ^= divisor << shift;
  return (value << count) | rest;
}

// The fixed parts of a code (1 dark, 0 light), and the free squares in the order in which the data fills them
function blank(version) {
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => Array(size).fill());
  const rings = (cx, cy, colours) => {
    const r = colours.length - 1;
    for (let y = Math.max(0, cy - r); y <= Math.min(size - 1, cy + r); y++)
      for (let x = Math.max(0, cx - r); x <= Math.min(size - 1, cx + r); x++)
        grid[y][x] = colours[Math.max(Math.abs(x - cx), Math.abs(y - cy))];
  };
  for (let i = 0; i < size; i++) grid[6][i] = grid[i][6] = 1 - (i % 2);
  const last = size - 7;
  const corner = [1, 1, 0, 1, 0];
  rings(3, 3, corner);
  rings(last + 3, 3, corner);
  rings(3, last + 3, corner);
  const small = version < 2 ? [] : version < 7 ? [6, last] : [6, (6 + last) / 2, last];
  for (const x of small) for (const y of small) if (grid[y + 1][x - 1] === undefined) rings(x, y, [1, 0, 1]); // not on the corner marks
  drawFormat(grid, 0);
  grid[size - 8][8] = 1;
  if (version > 6)
    for (let i = 0, bits = withCheckBits(version, 0x1f25, 12); i < 18; i++) {
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      grid[a][b] = grid[b][a] = (bits >> i) & 1;
    }

  const free = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--; // the dotted line has this column to itself
    for (let i = 0; i < size; i++)
      for (const x of [right, right - 1]) {
        const y = up ? size - 1 - i : i;
        if (grid[y][x] === undefined) free.push([x, y]);
      }
  }
  return { grid, free };
}

function drawFormat(grid, bits) {
  const size = grid.length;
  for (let i = 0; i < 15; i++) {
    grid[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = (bits >> i) & 1;
    grid[8][i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i] = (bits >> i) & 1;
  }
}

// How hard a pattern is to read, by the standard's four rules: long lines, 2 x 2 blocks, false corner marks, too dark or too light
function badness(rows) {
  const columns = [...rows[0]].map((_, x) => rows.map((row) => row[x]).join(''));
  let sum = 0;
  for (const line of [...rows, ...columns]) {
    for (const run of line.match(/0{5,}|1{5,}/g) || []) sum += run.length - 2;
    sum += 40 * (line.match(/(?=10111010000|00001011101)/g) || []).length;
  }
  for (let y = 1; y < rows.length; y++)
    for (let x = 1; x < rows.length; x++) if (/^(0000|1111)$/.test(rows[y - 1].slice(x - 1, x + 1) + rows[y].slice(x - 1, x + 1))) sum += 3;
  const dark = rows.join('').replace(/0/g, '').length / rows.length ** 2;
  return sum + 10 * Math.floor(Math.abs(dark - 0.5) * 20);
}

// The smallest version that holds so many bytes, with the better correction if that fits too
function layoutFor(length) {
  for (let version = 1; version <= BLOCKS.length; version++) {
    const { grid, free } = blank(version);
    const countBits = version > 9 ? 16 : 8;
    for (const level of [0, 1]) {
      const [blocks, checks] = BLOCKS[version - 1].slice(level * 2);
      const room = (free.length >> 3) - blocks * checks;
      if (length + countBits / 8 < room) return { grid, free, countBits, level, blocks, checks, room };
    }
  }
  throw new RangeError('This text is too long for a QR code.');
}

export function qrCode(text) {
  const bytes = new TextEncoder().encode(text);
  const { grid, free, countBits, level, blocks, checks, room } = layoutFor(bytes.length);

  // Content: "bytes follow" (0100), how many, the bytes, an end mark (0000), then two filling bytes in turn
  const bits = (value, count) => value.toString(2).padStart(count, '0');
  const content = '0100' + bits(bytes.length, countBits) + Array.from(bytes, (b) => bits(b, 8)).join('') + '0000';
  const data = content.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let fill = 236; data.length < room; fill ^= 236 ^ 17) data.push(fill);

  // In blocks (the last ones may be a byte longer), then one byte of each block in turn
  const short = Math.floor(room / blocks);
  const shortBlocks = blocks - (room % blocks);
  const parts = Array.from({ length: blocks }, (_, i) => {
    const from = i * short + Math.max(0, i - shortBlocks);
    return data.slice(from, from + short + (i < shortBlocks ? 0 : 1));
  });
  const inTurn = (lists) => [].concat(...Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => lists.map((l) => l[i])));
  const all = [...inTurn(parts), ...inTurn(parts.map((part) => checkBytes(part, checks)))].filter((b) => b !== undefined);

  // Of the eight standard masks, the one that is easiest to read
  let best;
  MASKS.forEach((mask, number) => {
    drawFormat(grid, withCheckBits((level << 3) | number, 0x537, 10) ^ 0x5412);
    free.forEach(([x, y], i) => (grid[y][x] = ((all[i >> 3] >> (7 - (i % 8))) & 1) ^ !mask(x, y)));
    const rows = grid.map((row) => row.join(''));
    const bad = badness(rows);
    if (!(best && best.bad <= bad)) best = { bad, rows };
  });

  // Always dark on light, also in the dark theme, with the light border of 4 squares: many readers don't find it otherwise
  const wide = best.rows.length + 8;
  const squares = [];
  best.rows.forEach((row, y) => row.replace(/1+/g, (run, x) => squares.push(`M${x} ${y}h${run.length}v1h-${run.length}z`)));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `-4 -4 ${wide} ${wide}`);
  svg.innerHTML = `<path fill="#e8e8e5" d="M-4-4h${wide}v${wide}h-${wide}z"/><path fill="#161615" d="${squares.join('')}"/>`;
  return svg;
}
