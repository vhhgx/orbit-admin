import { createCanvas } from "@napi-rs/canvas";

const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export interface CaptchaResult {
  answer: string;
  imageBase64: string;
}

export function createCaptcha(type: "math" | "char"): CaptchaResult {
  const answer = type === "math" ? mathCaptcha() : charCaptcha();
  const canvas = createCanvas(160, 60);
  const context = canvas.getContext("2d");
  context.fillStyle = "#f2f6fc";
  context.fillRect(0, 0, 160, 60);

  for (let index = 0; index < 8; index += 1) {
    context.strokeStyle = randomColor(130, 210);
    context.beginPath();
    context.moveTo(Math.random() * 160, Math.random() * 60);
    context.lineTo(Math.random() * 160, Math.random() * 60);
    context.stroke();
  }

  context.font = "bold 30px sans-serif";
  context.textBaseline = "middle";
  context.fillStyle = randomColor(20, 100);
  context.fillText(answer.question, 15, 31);

  for (let index = 0; index < 50; index += 1) {
    context.fillStyle = randomColor(100, 220);
    context.fillRect(Math.random() * 160, Math.random() * 60, 1.5, 1.5);
  }

  return { answer: answer.value.toLowerCase(), imageBase64: canvas.toBuffer("image/jpeg").toString("base64") };
}

function mathCaptcha(): { question: string; value: string } {
  const first = Math.floor(Math.random() * 9) + 1;
  const second = Math.floor(Math.random() * 9) + 1;
  const add = Math.random() >= 0.5;
  const left = add ? first : Math.max(first, second);
  const right = add ? second : Math.min(first, second);
  return { question: `${left}${add ? "+" : "-"}${right}=?`, value: String(add ? left + right : left - right) };
}

function charCaptcha(): { question: string; value: string } {
  const value = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  return { question: value, value };
}

function randomColor(min: number, max: number): string {
  const channel = () => Math.floor(Math.random() * (max - min) + min);
  return `rgb(${channel()}, ${channel()}, ${channel()})`;
}
