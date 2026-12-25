import type { Client } from "whatsapp-web.js";
import type { Card } from "./wrapped";

// whatsapp-web.js exposes groupMetadata at runtime, but omits it from the Chat typings.
type Titles = { name?: unknown; formattedTitle?: unknown; groupMetadata?: { subject?: unknown } };
type Source = { from?: string; getChat(): Promise<Titles & { isGroup: boolean }> };
type GroupOptions = { page?: Client["pupPage"]; fallback?: string };
type Theme = "thermal" | "trails" | "prism";

const escapeText = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function cleanTitle(value: unknown) {
  if (typeof value !== "string") return "";
  const name = value.replace(/\s+/gu, " ").trim();
  return /@(g\.us|c\.us|lid)\b/i.test(name) ? "" : name;
}

// Chat.name is derived from formattedTitle, which can be empty even when the subject exists.
async function groupName(source: Source, { page, fallback }: GroupOptions) {
  if (source.from && !source.from.endsWith("@g.us")) return "";
  const chat = await source.getChat().catch(() => undefined);
  if (chat?.isGroup) {
    const name = cleanTitle(chat.name) || cleanTitle(chat.groupMetadata?.subject);
    if (name) return name;
  }

  // A full chat lookup can fail while loading participants. Read only title fields from the same group.
  if (page && source.from) {
    try {
      const titles = await page.evaluate(async id => {
        const { WWebJS } = window as Window & {
          WWebJS?: { getChat(id: string, options: { getAsModel: false }): Promise<Titles | undefined> };
        };
        const raw = await WWebJS?.getChat(id, { getAsModel: false });
        return [raw?.groupMetadata?.subject, raw?.formattedTitle, raw?.name];
      }, source.from);
      const name = titles.map(cleanTitle).find(Boolean);
      if (name) return name;
    } catch {
      // The optional display name still works while WhatsApp Web is unavailable.
    }
  }
  return cleanTitle(fallback);
}

export function cardHtml(c: Card, group = "") {
  const stat = (value: string | number, title: string) =>
    `<section><b>${escapeText(String(value))}</b><small>${title}</small></section>`;
  // Block embedded scripts and external resources. Chrome still needs canvas support for the score.
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
 *{box-sizing:border-box}
 body{margin:0;color:#fff;background:#09090d;font:700 44px Arial,"Liberation Sans",sans-serif;letter-spacing:-.045em}
 canvas{position:absolute;inset:0;z-index:-1}
 main{margin:0 84px}
 header,footer{display:flex;align-items:center;gap:22px}
 header{height:156px;letter-spacing:-1.8px}
 header strong{overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere;font-size:${group.length > 24 ? 34 : 44}px}
 header time{margin-left:auto;white-space:nowrap}
 h1{margin:0;font-size:132px;line-height:.84;letter-spacing:-3px;-webkit-text-stroke:3px;transform:scaleX(1.2);transform-origin:left;width:80%}
 .points{position:absolute;top:1115px;width:100%;text-align:center;letter-spacing:39px;padding-left:39px;font-size:42px}
 article{position:absolute;left:84px;right:84px;top:1250px;text-shadow:0 2px 16px #0005}
 h2{font-size:128px;letter-spacing:-.04em;line-height:1;margin:0;-webkit-text-stroke:.035em;white-space:nowrap}
 h2 span{display:inline-block;-webkit-text-stroke:.025em;letter-spacing:-.04em}
 h3{white-space:nowrap;margin:6px 0 48px;font-size:60px;letter-spacing:-.04em}
 .stats{display:grid;grid-template-columns:1fr 1.15fr 1fr;border-top:3px solid white;padding:34px 0}
 section{min-width:0}section:not(:last-child){padding-right:15px}section+section{border-left:2px solid #fffc;padding-left:38px}
 section:last-child{text-align:right}
 b{display:block;font-size:84px;letter-spacing:-.06em;line-height:1.05;white-space:nowrap}
 small{display:block;margin-top:9px;font-size:30px;letter-spacing:.025em;text-transform:uppercase}
 footer{margin-top:28px;justify-content:space-between;font-size:37px;letter-spacing:-.03em}
 aside{font-size:28px;margin-top:28px;letter-spacing:0;color:#fffd}
 </style>
 <canvas width="1080" height="1920"></canvas>
 <main>
 <header><svg width="62" height="74" style="flex:none" viewBox="0 0 62 74"><path fill="white" d="M31 0L36 30L62 37L36 43L31 74L26 43L0 37L26 30Z"/></svg>
 <strong dir="auto">${escapeText(group)}</strong><time>${escapeText(c.period)}</time></header>
 <h1>Bible<br>Wrapped</h1>
 <article><h2><span dir="auto">${escapeText(c.name)}</span></h2><h3>${escapeText(c.title)}</h3>
 <div class="stats">${stat(c.wins, "Daily wins")}${stat(c.speed, "Fastest win")}${stat(c.rank, "Rank")}</div>
 <footer><span>${escapeText(c.reference)}</span><span>Riddle + Emoji wins · ${c.extraWins}</span></footer>
 <aside>${escapeText(c.note)}</aside></article></main>
 <div class="points">POINTS</div>`;
}

// Runs in a blank Chrome page. Only the score and theme are passed into the drawing code.
function paint(points: number, theme: Theme) {
  const canvas = document.querySelector("canvas")!;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const { width, height } = canvas;
  ctx.fillStyle = "#08080d";
  ctx.fillRect(0, 0, width, height);
  // Fit the real rendered glyphs, including emoji and wide scripts.
  for (const el of document.querySelectorAll<HTMLElement>("h2 span, b, h3")) {
    const parent = el.parentElement!;
    const style = getComputedStyle(parent);
    const limit = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 5;
    if (el.scrollWidth > limit) {
      el.style.fontSize =
        Math.floor((parseFloat(getComputedStyle(el).fontSize) * limit) / el.scrollWidth) + "px";
    }
  }

  const mask = document.createElement("canvas");
  mask.width = width;
  mask.height = 1100;
  const m = mask.getContext("2d")!;
  const score = String(points);
  m.font =
    theme === "thermal"
      ? '600px Arial, "Liberation Sans", sans-serif'
      : 'bold 600px Arial, "Liberation Sans", sans-serif';
  m.letterSpacing = theme === "prism" ? "22px" : "0px";
  const metrics = m.measureText(score);
  const top = theme === "prism" ? 506 : 445;
  const targetHeight = theme === "trails" ? 408 : 520;
  const targetWidth = Math.min(theme === "prism" ? 803 : 758, score.length * 385);
  m.translate(width / 2, top);
  const slant = theme === "prism" ? -0.32 : 0;
  m.translate((-slant * targetHeight) / 2, 0);
  m.transform(1, 0, slant, 1, 0, 0);
  m.scale(
    targetWidth / (metrics.actualBoundingBoxRight + metrics.actualBoundingBoxLeft),
    targetHeight / (metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent)
  );
  const x = (metrics.actualBoundingBoxLeft - metrics.actualBoundingBoxRight) / 2;
  m.lineJoin = "round";
  m.lineWidth = theme === "prism" ? 20 : 12;
  m.fillStyle = m.strokeStyle = "white";
  m.strokeText(score, x, metrics.actualBoundingBoxAscent);
  m.fillText(score, x, metrics.actualBoundingBoxAscent);

  // A fixed seed keeps the same artwork on repeated requests.
  let seed = 87;
  // Object methods keep this Puppeteer callback self-contained under both tsx and tsc.
  const effects = {
    random() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    },
    glow(color: string, blur: number, dx = 0, dy = 0) {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = blur;
      ctx.shadowOffsetX = width * 2 + dx;
      ctx.shadowOffsetY = dy;
      ctx.drawImage(mask, -width * 2, 0);
      ctx.restore();
    },
  };

  if (theme === "prism") {
    // A fan of spectral reflections across the number.
    ctx.save();
    ctx.translate(540, 735);
    ctx.rotate(-0.48);
    const foil = ctx.createLinearGradient(0, -630, 0, 625);
    const colors = [
      "#08080d",
      "#08080d",
      "#0e1e32",
      "#1e7296",
      "#7c4ed4",
      "#fd6888",
      "#161028",
      "#143d71",
      "#9f94fc",
      "#373660",
      "#08080d",
      "#08080d",
    ];
    colors.forEach((color, i) => foil.addColorStop(i / (colors.length - 1), color));
    ctx.fillStyle = foil;
    ctx.fillRect(-1400, -1400, 2800, 2800);
    const flash = ctx.createLinearGradient(-620, 0, 620, 0);
    flash.addColorStop(0, "#f47a20");
    flash.addColorStop(0.34, "#d22996");
    flash.addColorStop(0.65, "#1938a0");
    flash.addColorStop(1, "#68ffc5");
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.87;
    ctx.filter = "blur(62px)";
    ctx.fillStyle = flash;
    ctx.fillRect(-1100, -250, 2200, 200);
    ctx.restore();
    const fade = ctx.createLinearGradient(0, 1000, 0, 1350);
    fade.addColorStop(0, "#08080d00");
    fade.addColorStop(1, "#08080d");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 1000, width, 920);
    effects.glow("#11042cb0", 80, 0, 15);
    ctx.drawImage(mask, 0, 0);
    ctx.save();
    ctx.translate(900, 479);
    ctx.shadowColor = "#260b44";
    ctx.shadowBlur = 30;
    ctx.fillStyle = "white";
    ctx.fill(new Path2D("M0 -112L13 -19L92 -53L23 0L92 53L12 19L0 350L-12 19L-92 53L-23 0L-92 -53L-13 -19Z"));
    ctx.restore();
  } else {
    // Start each streak at the lower edge of the digit directly above it.
    const thermal = theme === "thermal";
    const pixels = m.getImageData(0, 0, width, mask.height).data;
    const beam = document.createElement("canvas");
    beam.width = width;
    beam.height = height;
    const g = beam.getContext("2d")!;
    const colors = thermal
      ? ["#ff1902", "#ff5b00", "#ad1b68", "#ff2b00"]
      : ["#9635ff", "#4200ff", "#fd16a6", "#4264ff", "#3d0bd9", "#5929fa", "#6515ff", "#27dcff"];
    for (let col = 0; col < width; col += 3) {
      let y = mask.height - 1;
      while (y > 0 && !pixels[(y * width + col) * 4 + 3]) y--;
      if (!y) continue;
      const end = thermal ? y + 280 + 95 * Math.sin(col * 0.036) : height + 120;
      const drift = (col - width / 2) * (thermal ? 0.07 : 1.6);
      const color = colors[Math.floor(effects.random() * colors.length)]!;
      const light = g.createLinearGradient(0, y - 55, 0, end);
      light.addColorStop(0, thermal ? "#fffa00" : "#ffffff");
      light.addColorStop(0.09, color);
      light.addColorStop(0.45, thermal ? "#ff3000" : "#4700db");
      light.addColorStop(1, thermal ? "#61005700" : color);
      g.strokeStyle = light;
      g.lineWidth = 6 + effects.random() * 20;
      g.globalAlpha = 0.28 + effects.random() * 0.65;
      g.beginPath();
      g.moveTo(col, y - 55);
      g.bezierCurveTo(col, y + 280, col + drift * 0.15, end - 190, col + drift, end);
      g.stroke();
    }
    for (const blur of thermal ? [40, 22] : [60, 12, 3]) {
      ctx.filter = `blur(${blur}px)`;
      ctx.globalAlpha = blur > 20 ? 0.76 : 0.57;
      ctx.drawImage(beam, 0, 0);
    }
    ctx.filter = "none";
    ctx.globalAlpha = 1;
    if (thermal) {
      effects.glow("#6200bc", 110);
      effects.glow("#6611e2", 86);
      effects.glow("#ff2800", 65);
      effects.glow("#ff2800", 48);
      effects.glow("#ff6800", 30);
      effects.glow("#fff400", 23);
      effects.glow("#fffec0", 18);
    } else {
      effects.glow("#8800ff", 55);
      effects.glow("#ff149e", 16, -7);
      effects.glow("#00c9ff", 12, 6);
      effects.glow("#fff", 9);
      effects.glow("#fff", 5);
      const shade = ctx.createLinearGradient(0, 910, 0, 1900);
      shade.addColorStop(0, "#00000000");
      shade.addColorStop(1, "#0700187a");
      ctx.fillStyle = shade;
      ctx.fillRect(0, 910, width, 1010);
    }
  }

  const frame = ctx.getImageData(0, 0, width, height);
  const data = frame.data;
  for (let i = 0; i < data.length; i += 4) {
    const noise = (effects.random() + effects.random() - 1) * (theme === "prism" ? 23 : 13);
    for (let j = i; j < i + 3; j++) data[j] = data[j]! + noise;
  }
  ctx.putImageData(frame, 0, 0);
}

export async function renderCard(
  browser: NonNullable<Client["pupBrowser"]>,
  card: Card,
  source: Source,
  current = false,
  options: GroupOptions = {}
) {
  const group = await groupName(source, options);
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 1080, height: 1920 });
    await page.setContent(cardHtml(card, group));
    await page.evaluate<[number, Theme], typeof paint>(
      paint,
      card.points,
      /^\d{4}$/.test(card.period) ? "trails" : current ? "prism" : "thermal"
    );
    return await page.screenshot({ type: "png", encoding: "base64" });
  } finally {
    await page.close();
  }
}
