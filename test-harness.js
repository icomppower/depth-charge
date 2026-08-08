// Headless autoplay harness for depth-charge.
// Loads index.html?auto=1, polls window.__debug, and asserts sustained
// progress across multiple waves — not a single-snapshot check.
const path = require("path");
const puppeteer = require("puppeteer-core");

const CHROME_PATH = "/Users/johnny/.cache/puppeteer/chrome-headless-shell/mac_arm-150.0.7871.24/chrome-headless-shell-mac-arm64/chrome-headless-shell";
const URL = "file://" + path.join(__dirname, "index.html") + "?auto=1";

const RUN_SECONDS = Number(process.argv[2] || 45);
const POLL_MS = 400;
const STUCK_LIMIT_S = 10; // real seconds with zero score/wave/kill progress => fail
const TARGET_WAVE = Number(process.argv[3] || 4);

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"]
  });
  const page = await browser.newPage();
  page.on("pageerror", e => console.error("PAGE ERROR:", e));
  page.on("console", msg => { if (msg.type() === "error") console.error("CONSOLE ERROR:", msg.text()); });

  await page.goto(URL, { waitUntil: "load" });

  const samples = [];
  let lastProgressWall = Date.now();
  let lastKey = "";
  let failure = null;
  const start = Date.now();

  while (Date.now() - start < RUN_SECONDS * 1000) {
    await new Promise(r => setTimeout(r, POLL_MS));
    const d = await page.evaluate(() => window.__debug || null);
    if (!d) continue;
    samples.push(d);
    const key = d.bestScore + "|" + d.bestWave + "|" + d.subsSunkAllTime;
    if (key !== lastKey) {
      lastKey = key;
      lastProgressWall = Date.now();
    } else if (Date.now() - lastProgressWall > STUCK_LIMIT_S * 1000) {
      failure = `STUCK: no score/wave/kill progress for >${STUCK_LIMIT_S}s (last sample: ${JSON.stringify(d)})`;
      break;
    }
    if (d.bestWave >= TARGET_WAVE) break; // reached target early, no need to keep running
  }

  const first = samples[0], last = samples[samples.length - 1];
  console.log("first sample:", JSON.stringify(first));
  console.log("last sample :", JSON.stringify(last));
  console.log("total samples:", samples.length);

  const checks = [];
  function check(name, ok, detail) { checks.push({ name, ok, detail }); }

  check("harness produced samples", samples.length > 5, `${samples.length} samples`);
  if (failure) check("no stuck state", false, failure);
  else check("no stuck state", true, "");

  if (first && last) {
    check("score increased", last.bestScore > first.bestScore, `${first.bestScore} -> ${last.bestScore}`);
    check(`wave reached >= ${TARGET_WAVE}`, last.bestWave >= TARGET_WAVE, `bestWave=${last.bestWave}`);
    check("subs sunk increased", last.subsSunkAllTime > 0, `subsSunkAllTime=${last.subsSunkAllTime}`);
    check("charges were dropped", last.chargesDropped > 0, `chargesDropped=${last.chargesDropped}`);
    check("no runaway restarts (autopilot mostly survives)", last.restarts <= 3, `restarts=${last.restarts}`);
  } else {
    check("collected any samples", false, "no samples collected at all");
  }

  // difficulty escalation: wave N config should be harder than wave 1
  const wave1 = samples.find(s => s.waveConfig && s.waveConfig.n === 1);
  const laterWave = [...samples].reverse().find(s => s.waveConfig && s.waveConfig.n >= 3);
  if (wave1 && laterWave) {
    check(
      "later wave has higher sub speed than wave 1",
      laterWave.waveConfig.speedMax > wave1.waveConfig.speedMax,
      `wave1 speedMax=${wave1.waveConfig.speedMax}, wave${laterWave.waveConfig.n} speedMax=${laterWave.waveConfig.speedMax}`
    );
    check(
      "later wave has more subs than wave 1",
      laterWave.waveConfig.subCount > wave1.waveConfig.subCount,
      `wave1 subCount=${wave1.waveConfig.subCount}, wave${laterWave.waveConfig.n} subCount=${laterWave.waveConfig.subCount}`
    );
  } else {
    check("observed both wave 1 and a later wave config", false, `wave1=${!!wave1} laterWave=${!!laterWave}`);
  }

  console.log("\n=== RESULTS ===");
  let allOk = true;
  for (const c of checks) {
    console.log((c.ok ? "PASS" : "FAIL") + "  " + c.name + (c.detail ? "  (" + c.detail + ")" : ""));
    if (!c.ok) allOk = false;
  }

  await browser.close();
  process.exit(allOk ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
