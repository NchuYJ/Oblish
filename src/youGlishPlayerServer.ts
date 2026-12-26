import { isYouGlishLanguage } from "./settings";

export function startPlayerServer(): { origin: Promise<string>; close: () => void } {
  const { createServer } = require("node:http") as typeof import("node:http");
  const server = createServer((request, response) => {
    const address = server.address();

    if (!address || typeof address === "string"
      || request.headers.host !== `127.0.0.1:${address.port}` || request.method !== "GET") {
      response.writeHead(404).end();
      return;
    }

    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const query = url.searchParams.get("q");
    const language = url.searchParams.get("lang") ?? "english";
    if (url.pathname !== "/player" || !query || !isYouGlishLanguage(language)) {
      response.writeHead(404).end();
      return;
    }

    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    }).end(PLAYER_PAGE);
  });

  const origin = new Promise<string>((resolve, reject) => {
    server.once("close", () => reject(new Error("YouGlish player server closed.")));
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("YouGlish player has no listening address"));
        return;
      }
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
  return { origin, close: () => { server.close(); } };
}

const PLAYER_PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<body>
  <p id="status" role="status">Loading YouGlish…</p>
  <div id="player"></div>
  <script>
    const status = document.getElementById("status");
    const params = new URLSearchParams(window.location.search);
    const timer = setTimeout(() => {
      status.textContent = "YouGlish response timeout. You can open the website through the link above.";
    }, 15000);

    window.onYouglishAPIReady = () => {
      try {
        const widget = new YG.Widget("player", {
          autoStart: 1,
          events: {
            onFetchDone(event) {
              clearTimeout(timer);
              status.textContent = event.totalResult === 0 ? "No video examples found." : "";
            },
          },
        });
        widget.fetch(params.get("q"), params.get("lang") ?? "english");
      } catch {
        showLoadError();
      }
    };

    function showLoadError() {
      clearTimeout(timer);
      status.textContent = "Could not load YouGlish. You can open the website through the link above.";
    }
  </script>
  <script src="https://youglish.com/public/emb/widget.js"></script>
</body>
</html>`;
