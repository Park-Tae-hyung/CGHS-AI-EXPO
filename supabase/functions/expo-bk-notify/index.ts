// AI 박람회 부스 체험 5분 전 알림 (웹 푸시)
// - action "tick": pg_cron이 매분 부름(x-cron-key 확인) → 5분 안에 시작하는 신청자에게 알림
// - action "test": 학생이 학번·비밀번호로 자기 휴대폰에 테스트 알림 보내기
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const BOOTHS: Record<string, [number, string]> = {"AI26-JUDYX": [1, "AI 신약 후보 스크리닝"], "AI26-DKKVZ": [2, "초소형을 이겨라"], "AI26-ANYYX": [3, "응급실 트리아지 챌린지"], "AI26-LEEDW": [4, "윤서프라이즈"], "AI26-NP3NA": [5, "하얀 마피아의 시대"], "AI26-3XGGP": [6, "스파크 약국"], "AI26-IW9GP": [7, "오염된 병원을 탈출하자!"], "AI26-PC88M": [8, "AI 신약 후보 스크리닝"], "AI26-DZAXZ": [9, "골때리는 AI"], "AI26-TKQWA": [10, "AI: 소수의 규칙을 찾다"], "AI26-EGATQ": [11, "AI 우주비행사 재활센터"], "AI26-6FVIV": [12, "ONDO 위험구역 감지시스템"], "AI26-E6TEH": [13, "햇빛 연구소"], "AI26-FP2XD": [14, "넘어짐 감지 AIoT 밴드"], "AI26-BRG3B": [15, "라이어를 찾아라"], "AI26-VPRMU": [16, "뉴스 프레임 분석실"], "AI26-SA77A": [17, "면접뿌셔뿌셔"], "AI26-3G9X8": [18, "AI 판사 vs 사람 판사"], "AI26-HYOH2": [19, "CCTV 설치 설계소"], "AI26-P5LIO": [20, "AI 골든벨"], "AI26-SYJJR": [21, "교실 속 공정성 설계소"], "AI26-ZEWZW": [22, "예담이네 강정"], "AI26-XEVG4": [23, "광고 A/B 테스트"], "AI26-5E4XF": [24, "게임으로 체험하는 동물 병원"], "AI26-RD9NV": [25, "AI로 만드는 건강놀이터"]};
const SITE = "https://park-tae-hyung.github.io/CGHS-AI-EXPO/booth/";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

let ready = false, cronKey = "";
async function init() {
  if (ready) return;
  const { data } = await db.from("expo_chat_config").select("k,v").like("k", "vapid%");
  const c = Object.fromEntries((data ?? []).map((r: { k: string; v: string }) => [r.k, r.v]));
  webpush.setVapidDetails(c.vapid_subject, c.vapid_public, c.vapid_private);
  const k = await db.rpc("expo_bk__cron_key");
  cronKey = (k.data as string) ?? "";
  ready = true;
}
type Sub = { id: number; endpoint: string; p256dh: string; auth: string };
async function send(s: Sub, payload: unknown, ttl: number) {
  try {
    await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: ttl, urgency: "high" });
    return 1;
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410) await db.from("expo_bk_push").delete().eq("id", s.id);
    console.log("push fail", code, String((e as Error).message ?? e).slice(0, 160));
    return 0;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    await init();
    const body = await req.json().catch(() => ({}));
    if (body.action === "tick") {
      if (!cronKey || req.headers.get("x-cron-key") !== cronKey) return json({ error: "NOT_ALLOWED" }, 403);
      const { data: due, error } = await db.rpc("expo_bk_push_claim");
      if (error) return json({ error: error.message }, 500);
      const list = (due ?? []) as { id: number; sid: string; code: string; sess: number; slot: number; start: string }[];
      if (!list.length) return json({ due: 0, sent: 0 });
      const sids = [...new Set(list.map((d) => d.sid))];
      const { data: subs } = await db.from("expo_bk_push").select("id,sid,endpoint,p256dh,auth").in("sid", sids);
      let sent = 0;
      await Promise.all(list.flatMap((d) => {
        const [no, title] = BOOTHS[d.code] ?? [0, "AI 부스"];
        const nn = String(no).padStart(2, "0");
        const payload = {
          title: `⏰ 5분 뒤 체험 시작! · BOOTH ${nn}`,
          body: `${title} · ${d.start} 시작 (${d.slot + 1}타임)\n지금 부스 앞으로 와 주세요.`,
          tag: `bk-${d.id}`, url: `${SITE}?b=${no}`,
        };
        return (subs ?? []).filter((s) => s.sid === d.sid).map(async (s) => { sent += await send(s as Sub, payload, 360); });
      }));
      return json({ due: list.length, sent });
    }
    if (body.action === "test") {
      const { sid, pin, endpoint } = body;
      if (!sid || !pin || !endpoint) return json({ error: "BAD_REQUEST" }, 400);
      const who = await db.rpc("expo_bk__who", { p_sid: String(sid), p_pin: String(pin) });
      if (!who.data || String(who.data).startsWith("!")) return json({ error: "NOT_FOUND" }, 403);
      const { data: s } = await db.from("expo_bk_push").select("id,endpoint,p256dh,auth,last_test").eq("sid", who.data).eq("endpoint", endpoint).maybeSingle();
      if (!s) return json({ error: "NO_SUB" }, 404);
      if (s.last_test && Date.now() - new Date(s.last_test).getTime() < 20000) return json({ error: "WAIT" }, 429);
      await db.from("expo_bk_push").update({ last_test: new Date().toISOString() }).eq("id", s.id);
      const ok = await send(s as Sub, { title: "🔔 알림이 잘 와요!", body: "체험 시작 5분 전에 이렇게 알려 줄게요.", tag: "bk-test", url: `${SITE}#mine` }, 120);
      return json({ sent: ok });
    }
    return json({ error: "BAD_REQUEST" }, 400);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
