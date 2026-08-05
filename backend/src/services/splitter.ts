// 中文分块(设计 4.4):按标题/段落分块,~600 字/块,重叠 80 字,标题优先
export interface ChunkPiece {
  text: string;
  title?: string; // 所在标题(用于元数据)
}

export function splitText(raw: string, opts: { chunkSize?: number; overlap?: number } = {}): ChunkPiece[] {
  const chunkSize = opts.chunkSize ?? 600;
  const overlap = opts.overlap ?? 80;
  if (!raw.trim()) return [];

  // 1. 按标题拆出区块(## / ### / 一级标题行),无标题文本归入 previous section
  const lines = raw.split(/\r?\n/);
  const sections: { title?: string; lines: string[] }[] = [{ lines: [] }];
  let currentTitle: string | undefined;
  let titleSeen = false;

  for (const line of lines) {
    const heading = /^#{1,3}\s+(.+)$/.exec(line.trim());
    if (heading) {
      currentTitle = heading[1]!.trim();
      sections.push({ title: currentTitle, lines: [] });
      titleSeen = true;
      continue;
    }
    const current = sections[sections.length - 1]!;
    current.lines.push(line);
  }

  // 无标题的散落文本,并入第一个有标题的区块之前(或独立成块)
  const pieces: ChunkPiece[] = [];
  for (const sec of sections) {
    const text = sec.lines.join('\n').trim();
    if (!text) continue;
    if (text.length <= chunkSize) {
      pieces.push({ text, title: sec.title });
      continue;
    }
    // 长区块:按段落切,超长段落硬切
    const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    let buf = '';
    for (const para of paragraphs) {
      if (buf.length + para.length + 2 > chunkSize && buf.length > 0) {
        pieces.push({ text: buf, title: sec.title });
        // 重叠:尾部 overlap 字(按字符简单截断,中文友好)
        buf = buf.slice(-overlap) + '\n\n' + para;
      } else {
        buf = buf.length > 0 ? buf + '\n\n' + para : para;
      }
    }
    if (buf.length > 0) pieces.push({ text: buf, title: sec.title });
  }

  // 极端情况:单行超长(无换行),硬切
  const result: ChunkPiece[] = [];
  for (const p of pieces) {
    if (p.text.length <= chunkSize) {
      result.push(p);
      continue;
    }
    for (let i = 0; i < p.text.length; i += chunkSize - overlap) {
      result.push({ text: p.text.slice(i, i + chunkSize), title: p.title });
    }
  }
  return result.filter((p) => p.text.trim().length > 0);
}
