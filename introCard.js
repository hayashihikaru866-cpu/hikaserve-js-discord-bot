import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.join(__dirname, "assets");
const BG_PATH = path.join(ASSETS_DIR, "nocturne-intro-bg.png");
const FONT_REG_PATH = path.join(ASSETS_DIR, "fonts", "DejaVuSans.ttf");
const FONT_BOLD_PATH = path.join(ASSETS_DIR, "fonts", "DejaVuSans-Bold.ttf");

// Registrasi font sekali saat startup (nama kustom agar konsisten di Windows & Wispbyte Linux)
let fontFamily = "sans-serif";
if (fs.existsSync(FONT_REG_PATH) && fs.existsSync(FONT_BOLD_PATH)) {
  GlobalFonts.registerFromPath(FONT_REG_PATH, "NocturneSans");
  GlobalFonts.registerFromPath(FONT_BOLD_PATH, "NocturneSansBold");
  fontFamily = "NocturneSans";
} else {
  console.warn(
    "[IntroCard] Font .ttf tidak ditemukan di assets/fonts/, memakai fallback sistem.",
  );
}

const REG_FONT = (size) => `${size}px ${fontFamily}`;
const BOLD_FONT = (size) =>
  fontFamily === "NocturneSans"
    ? `${size}px NocturneSansBold`
    : `bold ${size}px sans-serif`;

// Helper menggambar sudut rounded rectangle
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// Helper menggambar bintang 4 sudut (✦)
function drawSpark(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - size);
  ctx.quadraticCurveTo(cx, cy, cx + size, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy + size);
  ctx.quadraticCurveTo(cx, cy, cx - size, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy - size);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Helper menggambar bulan sabit minimalis
function drawCrescentMoon(ctx, cx, cy, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalCompositeOperation = "destination-out";
  // Alternatif aman untuk bg gelap: gunakan warna bg jika tidak pakai offscreen layer
  ctx.restore();

  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0.25 * Math.PI, 1.75 * Math.PI, false);
  ctx.quadraticCurveTo(
    cx - r * 0.2,
    cy,
    cx + r * Math.cos(0.25 * Math.PI),
    cy + r * Math.sin(0.25 * Math.PI),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Helper potong teks panjang menjadi beberapa baris + ellipsis
function wrapText(ctx, text, maxWidth, maxLines) {
  const paragraphs = text.replace(/\r/g, "").split("\n");
  const lines = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (lines.length < maxLines) lines.push("");
      continue;
    }

    let current = "";
    for (const word of words) {
      const testLine = current ? `${current} ${word}` : word;
      if (ctx.measureText(testLine).width <= maxWidth) {
        current = testLine;
      } else {
        if (current) lines.push(current);
        current = word;
        if (lines.length >= maxLines) break;
      }
    }
    if (current && lines.length < maxLines) lines.push(current);
    if (lines.length >= maxLines) break;
  }

  // Potong paksa dengan ellipsis jika baris terakhir kepanjangan / terpotong
  if (lines.length === maxLines) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(last + "...").width > maxWidth && last.length > 0) {
      last = last.slice(0, -1);
    }
    if (
      paragraphs.join(" ").trim().length > lines.join(" ").trim().length ||
      last !== lines[maxLines - 1]
    ) {
      lines[maxLines - 1] = last.trimEnd() + "...";
    }
  }

  return lines;
}

export async function generateNocturneIntroCard({
  name,
  username,
  avatarUrl,
  age,
  location,
  about,
}) {
  const WIDTH = 1000;
  const HEIGHT = 460;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.lang = "en";

  // Clip rounded outer card
  roundRectPath(ctx, 0, 0, WIDTH, HEIGHT, 24);
  ctx.clip();

  // 1. Background (pakai desain Figma jika ada, atau fallback dark theme)
  if (fs.existsSync(BG_PATH)) {
    const bg = await loadImage(BG_PATH);
    ctx.drawImage(bg, 0, 0, WIDTH, HEIGHT);
  } else {
    const grad = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    grad.addColorStop(0, "#090b10");
    grad.addColorStop(0.55, "#10141f");
    grad.addColorStop(1, "#181c28");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Subtle moonlight glow kanan atas
    const glow = ctx.createRadialGradient(840, 70, 10, 840, 70, 320);
    glow.addColorStop(0, "rgba(205, 214, 244, 0.14)");
    glow.addColorStop(1, "rgba(205, 214, 244, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Subtle inner hairline frame
    ctx.strokeStyle = "rgba(255, 255, 255, 0.11)";
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, 18, 18, WIDTH - 36, HEIGHT - 36, 16);
    ctx.stroke();

    // Ornamen bulan & bintang vektor
    drawCrescentMoon(ctx, 916, 70, 18, "rgba(232, 236, 247, 0.85)");
    drawSpark(ctx, 944, 52, 6, "rgba(232, 236, 247, 0.75)");
    drawSpark(ctx, 882, 92, 4, "rgba(232, 236, 247, 0.45)");
  }

  // 2. Avatar bundar dengan ring moonlight
  const avX = 148;
  const avY = 205;
  const avR = 88;

  ctx.save();
  ctx.beginPath();
  ctx.arc(avX, avY, avR + 5, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(220, 226, 245, 0.32)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(avX, avY, avR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  try {
    const avatar = await loadImage(avatarUrl);
    ctx.drawImage(avatar, avX - avR, avY - avR, avR * 2, avR * 2);
  } catch {
    ctx.fillStyle = "#1f2433";
    ctx.fillRect(avX - avR, avY - avR, avR * 2, avR * 2);
    ctx.fillStyle = "#c8cfe3";
    ctx.font = BOLD_FONT(56);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((name || "?").charAt(0).toUpperCase(), avX, avY);
  }
  ctx.restore();

  // Username kecil di bawah avatar
  ctx.fillStyle = "rgba(200, 207, 227, 0.65)";
  ctx.font = REG_FONT(17);
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(`@${username}`, avX, avY + avR + 18);

  // Garis pemisah vertikal tipis
  ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(278, 72);
  ctx.lineTo(278, HEIGHT - 72);
  ctx.stroke();

  // 3. Konten teks di sisi kanan
  const textX = 320;
  const maxTextW = WIDTH - textX - 64;
  ctx.textAlign = "left";

  // Label kecil atas
  ctx.fillStyle = "rgba(186, 196, 224, 0.68)";
  ctx.font = BOLD_FONT(13);
  ctx.fillText("NOCTURNE  •  RESIDENT CARD", textX, 68);

  // Nama / Nickname
  ctx.fillStyle = "#f2f4fa";
  ctx.font = BOLD_FONT(40);
  const displayName = name.length > 22 ? name.slice(0, 21) + "..." : name;
  ctx.fillText(displayName, textX, 94);

  // Chip metadata opsional (Age & Location — hanya digambar jika diisi)
  let currentY = 158;
  const metaItems = [];
  if (age) metaItems.push(`AGE  ${age}`);
  if (location) metaItems.push(`FROM  ${location}`);

  if (metaItems.length > 0) {
    let chipX = textX;
    ctx.font = BOLD_FONT(13);

    for (const label of metaItems) {
      const tw = ctx.measureText(label).width;
      const chipW = Math.min(tw + 28, maxTextW - (chipX - textX));
      if (chipW < 50) break;

      ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
      roundRectPath(ctx, chipX, currentY, chipW, 30, 8);
      ctx.fill();

      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = "rgba(229, 233, 245, 0.88)";
      ctx.textBaseline = "middle";
      ctx.fillText(label, chipX + 14, currentY + 15);
      ctx.textBaseline = "top";

      chipX += chipW + 12;
    }
    currentY += 52;
  } else {
    currentY += 12;
  }

  // Heading "ABOUT"
  ctx.fillStyle = "rgba(186, 196, 224, 0.58)";
  ctx.font = BOLD_FONT(12);
  ctx.fillText("ABOUT ME", textX, currentY);
  currentY += 24;

  // Isi "Something about you" (word wrap maks 4 baris)
  ctx.fillStyle = "rgba(232, 236, 247, 0.90)";
  ctx.font = REG_FONT(20);
  const aboutLines = wrapText(ctx, about, maxTextW, 4);
  for (let i = 0; i < aboutLines.length; i++) {
    ctx.fillText(aboutLines[i], textX, currentY + i * 30);
  }

  // Footer kartu
  const dateStr = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date());

  ctx.fillStyle = "rgba(186, 196, 224, 0.45)";
  ctx.font = REG_FONT(14);
  ctx.fillText(`Welcome to Nocturne`, textX, HEIGHT - 60);

  ctx.textAlign = "right";
  ctx.fillText(`Joined ${dateStr}`, WIDTH - 64, HEIGHT - 60);

  return await canvas.encode("png");
}
