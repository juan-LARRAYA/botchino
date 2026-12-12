// Webhook de WhatsApp en Vercel: https://<dominio>/api/whatsapp
import { verificar, firmaValida, procesar } from "../bot/whatsapp.mjs";

export async function GET(request) {
  const challenge = verificar(new URL(request.url).searchParams);
  return challenge === null ? new Response("no", { status: 403 }) : new Response(challenge, { status: 200 });
}

export async function POST(request) {
  const crudo = Buffer.from(await request.arrayBuffer());
  if (!firmaValida(crudo, request.headers.get("x-hub-signature-256"))) return new Response("firma inválida", { status: 401 });
  let cuerpo;
  try { cuerpo = JSON.parse(crudo.toString("utf8")); } catch { return new Response("ok"); }
  // contestamos antes de devolver el 200: en serverless lo que queda después puede no ejecutarse
  await procesar(cuerpo, ({ dir, estado, error }) => console.log("WhatsApp", dir ?? estado, error ?? "")).catch((e) => console.error("webhook:", e.message));
  return new Response("ok");
}
