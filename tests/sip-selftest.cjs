// Auto-test du mode SIP classique dans la vraie app de bureau (Electron), contre tests/sim-pbx.cjs.
// Lance : scripts\test-sip.cmd (ou BZ_SIP_SELFTEST=1 electron .) ; rapport dans release-test\sip-selftest.txt
const fs = require("node:fs");
const path = require("node:path");
const { SimPbx } = require("./sim-pbx.cjs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = function selftest(win, app) {
  const lines = [];
  const log = (s) => lines.push(s);
  const report = path.join(__dirname, "..", "release-test", "sip-selftest.txt");
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const check = (name, ok, detail = "") => log(`${ok ? "OK   " : "ECHEC"} ${name}${detail ? " - " + detail : ""}`);
  const waitFor = async (code, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await js(code).catch(() => false)) return true;
    return false;
  };

  // Electron recent : un seul objet evenement ; anciennes versions : (evenement, niveau, message)
  win.webContents.on("console-message", (e, level, message) => {
    const lv = e?.level ?? level;
    if (lv === "error" || lv === 3) log(`console : ${e?.message ?? message}`);
  });

  win.webContents.once("did-finish-load", async () => {
    const pbx = new SimPbx({ port: 5070 });
    try {
      await pbx.start();
      await js(`localStorage.clear(); localStorage.setItem("pbxphone.settings", JSON.stringify({ displayName: "Auto-test", username: "6004", password: "pw", domain: "127.0.0.1", transport: "udp", sipServer: "127.0.0.1:5070" })); location.reload(); true`);
      await sleep(1500);

      const registered = await waitFor(`document.querySelector(".pill")?.dataset.state === "registered"`, 10000);
      check("enregistrement UDP (digest)", registered, `${pbx.events.registered} REGISTER accepte(s)`);
      check("Contact UDP", /;transport=udp>/.test(pbx.events.lastContact ?? ""), pbx.events.lastContact);

      await js(`(() => { const n = document.querySelector("#number"); n.value = "600"; n.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("#call-btn").click(); return true; })()`);
      await sleep(4000);
      const out = [...pbx.calls.values()][0];
      check("appel sortant etabli", pbx.events.invites === 1 && pbx.events.acks >= 1);
      check("voix envoyee (micro -> RTP G.711)", out?.received > 100, `${out?.received ?? 0} paquets`);
      check("voix renvoyee par le PBX (echo)", out?.sent > 100, `${out?.sent ?? 0} paquets`);
      const playing = await js(`(() => { const a = document.querySelector("#remote-audio"); return !!a && !a.paused && !!a.srcObject; })()`);
      check("lecture de la voix recue", playing);

      await js(`document.querySelector("#btn-keys").click(); [...document.querySelectorAll("#incall-keypad .key")].find((k) => k.querySelector("span")?.textContent === "5")?.click(); true`);
      await sleep(800);
      check("DTMF RFC 4733", pbx.events.dtmf.some((d) => d.digit === "5"), JSON.stringify(pbx.events.dtmf.map((d) => d.digit)));

      await js(`document.querySelector("#btn-hold").click(); true`);
      await sleep(1000);
      await js(`document.querySelector("#btn-hold").click(); true`);
      await sleep(1000);
      check("attente puis reprise", pbx.events.reinvites.join(",") === "sendonly,sendrecv", pbx.events.reinvites.join(","));

      await js(`document.querySelector("#btn-decline").click(); true`);
      await sleep(1000);
      check("raccrocher (BYE)", pbx.events.byes === 1);

      const inId = await pbx.callClient("7001");
      const ringing = await waitFor(`!document.querySelector("#btn-answer")?.hidden`, 6000);
      check("appel entrant recu", ringing);
      await js(`document.querySelector("#btn-answer").click(); true`);
      await sleep(3000);
      const inc = pbx.calls.get(inId);
      check("appel entrant repondu", !!inc?.answered);
      check("micro envoye au correspondant", inc?.received > 80, `${inc?.received ?? 0} paquets`);
      pbx.hangupIncoming(inId);
      const ended = await waitFor(`document.querySelector("#call-screen")?.hidden === true`, 6000);
      check("fin d'appel par le correspondant", ended);
    } catch (e) {
      log(`ERREUR ${e?.stack || e}`);
    } finally {
      pbx.stop();
      const ok = lines.filter((l) => l.startsWith("OK")).length;
      const total = lines.filter((l) => /^(OK|ECHEC)/.test(l)).length;
      lines.push(`${ok}/${total} verifications reussies`, "", "Journal SIP du simulateur :", ...pbx.log.slice(-40));
      fs.mkdirSync(path.dirname(report), { recursive: true });
      fs.writeFileSync(report, lines.join("\r\n"), "utf8");
      app.exit(0);
    }
  });
};
