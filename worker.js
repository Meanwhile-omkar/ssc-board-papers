// Runs in front of the PDFs on Cloudflare. Two jobs:
//   1. ?dl=1 makes the browser save the file (Content-Disposition: attachment). The papers site uses this for
//      its Download button, so downloads work the same in every browser, including in-app ones.
//   2. Counts every paper that is opened or downloaded (Workers Analytics Engine, dataset ssc_pdf_downloads),
//      including PDFs opened from links forwarded on WhatsApp, which never touch the website.
// Everything else is served from the static files exactly as before.

const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|curl|wget|python|node|go-http|headless|lighthouse|monitor/i;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const wantsDownload = url.searchParams.has("dl");
    const assetUrl = new URL(url);
    assetUrl.search = ""; // files are looked up by path only
    const res = await env.ASSETS.fetch(new Request(assetUrl, request));

    const isPdf = url.pathname.toLowerCase().endsWith(".pdf");
    if (!isPdf || request.method !== "GET" || (res.status !== 200 && res.status !== 206)) return res;

    // One count per paper fetched: a whole-file response, or a ranged one that starts at the beginning
    // (iPhones probe with bytes=0-1 first, so that probe is skipped).
    const range = request.headers.get("range");
    const fresh = !range || (/^bytes=0-/.test(range) && range !== "bytes=0-1");
    if (fresh) {
      try {
        const h = request.headers;
        const ua = h.get("user-agent") ?? "";
        let ref = "";
        try {
          ref = new URL(h.get("referer") ?? "").hostname;
        } catch {}
        const kind = wantsDownload
          ? "download" // the site's Download button
          : h.get("origin") || h.get("sec-fetch-mode") === "cors"
            ? "zip" // fetched by the site to build a ZIP
            : ref.endsWith("paperkitelabs.com")
              ? "view" // opened from the site
              : ref
                ? "external" // from another website, e.g. a Google result
                : "direct"; // no referrer: a forwarded link (WhatsApp), a bookmark, an app
        const path = decodeURIComponent(url.pathname.slice(1));
        const cf = request.cf ?? {};
        env.DOWNLOADS?.writeDataPoint({
          indexes: [path.split("/").pop().slice(0, 90)],
          blobs: [
            path,
            kind,
            ref,
            cf.country ?? "",
            cf.region ?? "",
            cf.city ?? "",
            /ipad|tablet/i.test(ua) ? "tablet" : /mobi|android|iphone/i.test(ua) ? "phone" : "desktop",
            BOT.test(ua) || !ua ? "bot" : "human",
          ],
          doubles: [1],
        });
      } catch {}
    }

    if (!wantsDownload) return res;
    const out = new Response(res.body, res);
    const name = decodeURIComponent(url.pathname.split("/").pop()).replace(/[\u0000-\u001f"\\]/g, "");
    out.headers.set("Content-Disposition", `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    return out;
  },
};
